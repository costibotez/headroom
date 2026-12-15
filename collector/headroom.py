#!/usr/bin/env python3
"""Headroom collector.

Reads Claude and Codex usage limits from their documented local interfaces and
writes one small JSON file into the Scriptable folder in iCloud Drive, where
the iPhone widget picks it up. Standard library only. Never reads or stores
passwords, cookies or tokens.
"""
import argparse
import contextlib
import datetime
import fcntl
import glob
import json
import os
import plistlib
import queue
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

VERSION = "1.1.1"
LABEL = "uk.co.nomad-developer.headroom"
POLL_SECONDS = 300
CODEX_TIMEOUT = 30
SESSION_MAX_MINUTES = 24 * 60
WINDOW_MINUTES = {"session": 5 * 60, "week": 7 * 24 * 60}
PACE_MIN_SECONDS = {"session": 30 * 60, "week": 12 * 3600}
PACE_MIN_PERCENT = 5

HOME = Path.home()
DATA = Path(os.environ.get("HEADROOM_HOME", HOME / "Library/Application Support/Headroom"))
SCRIPTABLE = Path(os.environ.get(
    "HEADROOM_SCRIPTABLE",
    HOME / "Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents"))
CLAUDE_SETTINGS = Path(os.environ.get("HEADROOM_CLAUDE_SETTINGS", HOME / ".claude/settings.json"))
AGENT = HOME / "Library/LaunchAgents" / (LABEL + ".plist")
LOG = HOME / "Library/Logs/Headroom.log"


# Storage ---------------------------------------------------------------

def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except FileNotFoundError:
        return default


def write_json(path, value):
    """Write atomically, so a reader never sees half a file."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=str(path.parent), prefix=".headroom-")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            json.dump(value, stream, indent=2)
            stream.write("\n")
        os.replace(temporary, path)
    except BaseException:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(temporary)
        raise


@contextlib.contextmanager
def locked_state():
    """Several Claude Code sessions and the poller can run at the same time."""
    DATA.mkdir(parents=True, exist_ok=True)
    with open(DATA / "lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            state = read_json(DATA / "state.json", {})
        except ValueError:
            state = {}
        yield state
        write_json(DATA / "state.json", state)


def publish(state):
    """Copy the public part of the state to iCloud Drive."""
    if not SCRIPTABLE.is_dir():
        return False
    write_json(SCRIPTABLE / "headroom.json", {
        "version": 1,
        "claude": state.get("claude"),
        "openai": state.get("openai"),
    })
    return True


# Pace ------------------------------------------------------------------

def with_pace(state, provider, name, window, now, minutes=None):
    """Return the window with the time it runs out, when that is before its reset.

    The pace is the average since the window started, or since usage last dropped
    because a limit reset was used. Too little time or usage gives no estimate.
    """
    stored = state.setdefault("pace", {}).setdefault(provider, {})
    reset, used = window.get("resetsAt"), window["usedPercent"]
    if not reset or reset <= now:
        stored.pop(name, None)
        return dict(window, runsOutAt=None)

    base = stored.get(name)
    if not base or abs(base["resetsAt"] - reset) > 3600:
        start = reset - (minutes or WINDOW_MINUTES[name]) * 60
        base = {"at": start, "used": 0}
    elif used < base["last"] - 1:
        base = {"at": now, "used": used}
    stored[name] = dict(base, resetsAt=reset, last=used)

    elapsed, spent = now - base["at"], used - base["used"]
    runs_out = None
    if elapsed >= PACE_MIN_SECONDS[name] and spent >= PACE_MIN_PERCENT and used < 100:
        estimate = int(now + (100 - used) * elapsed / spent)
        runs_out = estimate if estimate < reset else None
    return dict(window, runsOutAt=runs_out)


# Claude ----------------------------------------------------------------

def claude_window(raw):
    if not isinstance(raw, dict) or raw.get("used_percentage") is None:
        return None
    return {"usedPercent": raw["used_percentage"], "resetsAt": raw.get("resets_at")}


def apply_claude(state, payload, now):
    """Merge one status line payload. Returns True when something changed.

    An idle session keeps repeating the numbers from its last response, so a
    reading only counts when it differs from that session's previous one.
    """
    limits = payload.get("rate_limits") or {}
    fresh = {
        "session": claude_window(limits.get("five_hour")),
        "week": claude_window(limits.get("seven_day")),
    }
    fresh = {name: window for name, window in fresh.items() if window}
    if not fresh:
        return False

    seen = state.setdefault("claudeSessions", {})
    session = str(payload.get("session_id", "unknown"))
    previous = seen.get(session, {}).get("windows", {})
    changed = {name: window for name, window in fresh.items() if previous.get(name) != window}
    if not changed:
        return False

    seen[session] = {"windows": fresh, "at": now}
    for old in sorted(seen, key=lambda key: seen[key]["at"])[:-20]:
        del seen[old]

    claude = state.get("claude") or {}
    for name, window in changed.items():
        claude[name] = with_pace(state, "claude", name, window, now)
    claude["updatedAt"] = now
    state["claude"] = claude
    return True


def describe(provider):
    parts = []
    for name in ("session", "week"):
        window = (provider or {}).get(name)
        if window:
            parts.append("%s %d%% left" % (name, round(max(0, 100 - window["usedPercent"]))))
    return ", ".join(parts)


def command_statusline(_args):
    raw = sys.stdin.read()
    line = ""
    try:
        payload = json.loads(raw)
        with locked_state() as state:
            now = int(time.time())
            state["statusLine"] = {"at": now, "hadLimits": bool(payload.get("rate_limits"))}
            if apply_claude(state, payload, now):
                publish(state)
            line = describe(state.get("claude"))
    except Exception as error:  # The status line must never break Claude Code.
        print("headroom: %s" % error, file=sys.stderr)

    original = (read_json(DATA / "config.json", {}).get("originalStatusLine") or {}).get("command")
    if original:
        return subprocess.run(original, shell=True, input=raw, text=True).returncode
    print(line or "Headroom: waiting for the first response")
    return 0


def command_claude_resets(args):
    expires = None
    if args.expires:
        day = datetime.datetime.strptime(args.expires, "%Y-%m-%d")
        expires = int(day.replace(hour=23, minute=59).timestamp())
    with locked_state() as state:
        claude = state.get("claude") or {}
        claude["resets"] = {"count": args.count, "expiresAt": expires}
        state["claude"] = claude
        publish(state)
    print("Saved: %d Claude reset(s) available." % args.count)
    return 0


# OpenAI ----------------------------------------------------------------

def find_codex():
    found = shutil.which("codex")
    if found:
        return found
    candidates = [
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
        str(HOME / ".local/bin/codex"),
    ] + [
        str(folder / app / "Contents/Resources" / inside)
        for folder in (Path("/Applications"), HOME / "Applications")
        for app in ("ChatGPT.app", "Codex.app")
        for inside in ("codex-cli/bin/codex", "codex")
    ] + sorted(glob.glob(str(HOME / ".nvm/versions/node/*/bin/codex")), reverse=True)
    return next((path for path in candidates if os.access(path, os.X_OK)), None)


def read_codex_limits(binary, timeout=CODEX_TIMEOUT):
    """Ask the official Codex app server for the account limits."""
    environment = dict(os.environ)
    environment["PATH"] = os.pathsep.join(
        [str(Path(binary).parent), environment.get("PATH", ""), "/usr/bin:/bin"])
    process = subprocess.Popen(
        [binary, "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, text=True, env=environment)
    lines = queue.Queue()

    def pump():
        for line in process.stdout:
            lines.put(line)
        lines.put(None)

    threading.Thread(target=pump, daemon=True).start()
    deadline = time.monotonic() + timeout

    def send(message):
        process.stdin.write(json.dumps(message) + "\n")
        process.stdin.flush()

    def wait_for(identifier):
        while True:
            try:
                line = lines.get(timeout=max(0.01, deadline - time.monotonic()))
            except queue.Empty:
                raise RuntimeError("Codex did not answer in time")
            if line is None:
                raise RuntimeError("Codex closed before answering")
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if message.get("id") != identifier or "method" in message:
                continue
            if "error" in message:
                raise RuntimeError(message["error"].get("message", "Codex returned an error"))
            return message["result"]

    try:
        send({"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "headroom", "title": "Headroom", "version": VERSION}}})
        wait_for(1)
        send({"method": "initialized"})
        send({"id": 2, "method": "account/rateLimits/read"})
        return wait_for(2)
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()


def parse_codex(result, now, state=None):
    """Windows are recognised by length, because some plans have only one."""
    by_id = result.get("rateLimitsByLimitId") or {}
    snapshot = by_id.get("codex") or result.get("rateLimits") or {}
    openai = {"session": None, "week": None, "resets": None, "updatedAt": now, "error": None}
    for position, fallback in (("primary", "session"), ("secondary", "week")):
        window = snapshot.get(position)
        if not window:
            continue
        minutes = window.get("windowDurationMins")
        name = fallback if minutes is None else (
            "session" if minutes <= SESSION_MAX_MINUTES else "week")
        reset = window.get("resetsAt")
        # An unused window has not started: its reset time moves along with the clock.
        if reset and minutes and window["usedPercent"] == 0 and reset >= now + minutes * 60 - 120:
            reset = None
        openai[name] = with_pace(
            {} if state is None else state, "openai", name,
            {"usedPercent": window["usedPercent"], "resetsAt": reset}, now, minutes)

    summary = result.get("rateLimitResetCredits")
    if summary:
        expiries = [credit["expiresAt"] for credit in summary.get("credits") or []
                    if credit.get("status") == "available" and credit.get("expiresAt")]
        openai["resets"] = {
            "count": int(summary["availableCount"]),
            "expiresAt": min(expiries) if expiries else None,
        }
    return openai


def command_poll(_args):
    now = int(time.time())
    error = None
    try:
        binary = read_json(DATA / "config.json", {}).get("codex")
        if not binary or not os.access(binary, os.X_OK):
            binary = find_codex()
        if not binary:
            raise RuntimeError("Codex is not installed")
        limits = read_codex_limits(binary)
    except Exception as problem:
        error = str(problem)
    with locked_state() as state:
        if error:  # Keep the last good numbers together with their age.
            state["openai"] = dict(state.get("openai") or {}, error=error)
        else:
            state["openai"] = parse_codex(limits, now, state)
        published = publish(state)
    if error:
        print("%s OpenAI: %s" % (time.strftime("%Y-%m-%d %H:%M"), error), file=sys.stderr)
    if not published:
        print("Scriptable folder not found in iCloud Drive", file=sys.stderr)
    return 1 if error or not published else 0


# Setup -----------------------------------------------------------------

def python_path():
    return "/usr/bin/python3" if os.access("/usr/bin/python3", os.X_OK) else sys.executable


def install_status_line(config, script):
    settings = read_json(CLAUDE_SETTINGS, {})  # Invalid JSON raises and nothing is touched.
    current = settings.get("statusLine")
    command = "%s %s statusline" % (shlex.quote(python_path()), shlex.quote(str(script)))
    if not current or current.get("command") != command:
        config["originalStatusLine"] = current
    if CLAUDE_SETTINGS.exists():
        shutil.copy2(CLAUDE_SETTINGS, DATA / "claude-settings-backup.json")
    settings["statusLine"] = dict(current or {"type": "command"}, command=command)
    write_json(CLAUDE_SETTINGS.resolve(), settings)


def command_install(_args):
    if not SCRIPTABLE.is_dir():
        print("The Scriptable folder is not in iCloud Drive yet.\n"
              "Install Scriptable on your iPhone, open it once, then run this again.",
              file=sys.stderr)
        return 1
    source = Path(__file__).resolve()
    script = DATA / "headroom.py"
    DATA.mkdir(parents=True, exist_ok=True)
    if source != script:
        shutil.copy2(source, script)
        shutil.copy2(source.parent.parent / "widget/Headroom.js", SCRIPTABLE / "Headroom.js")

    config = read_json(DATA / "config.json", {})
    config["codex"] = find_codex()
    install_status_line(config, script)
    write_json(DATA / "config.json", config)

    AGENT.parent.mkdir(parents=True, exist_ok=True)
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with open(AGENT, "wb") as handle:
        plistlib.dump({
            "Label": LABEL,
            "ProgramArguments": [python_path(), str(script), "poll"],
            "StartInterval": POLL_SECONDS,
            "RunAtLoad": True,
            "ProcessType": "Background",
            "StandardOutPath": str(LOG),
            "StandardErrorPath": str(LOG),
        }, handle)
    domain = "gui/%d" % os.getuid()
    subprocess.run(["launchctl", "bootout", "%s/%s" % (domain, LABEL)],
                   stderr=subprocess.DEVNULL)
    subprocess.run(["launchctl", "bootstrap", domain, str(AGENT)], check=True)

    print("Installed. Checking OpenAI now...")
    command_poll(None)
    command_show(None)
    print("\nClaude numbers arrive after the next response in Claude Code in a terminal.")
    return 0


def command_uninstall(_args):
    subprocess.run(["launchctl", "bootout", "gui/%d/%s" % (os.getuid(), LABEL)],
                   stderr=subprocess.DEVNULL)
    with contextlib.suppress(FileNotFoundError):
        AGENT.unlink()
    settings = read_json(CLAUDE_SETTINGS, {})
    command = (settings.get("statusLine") or {}).get("command", "")
    if "headroom.py" in command:
        original = read_json(DATA / "config.json", {}).get("originalStatusLine")
        if original:
            settings["statusLine"] = original
        else:
            del settings["statusLine"]
        write_json(CLAUDE_SETTINGS.resolve(), settings)
    for path in (SCRIPTABLE / "Headroom.js", SCRIPTABLE / "headroom.json"):
        with contextlib.suppress(FileNotFoundError):
            path.unlink()
    shutil.rmtree(DATA, ignore_errors=True)
    print("Headroom removed and your previous status line restored.")
    return 0


def claude_hint(state):
    """Explain why there are no Claude numbers."""
    call = state.get("statusLine")
    if not call:
        return "Claude Code has not contacted Headroom yet. Run claude in a terminal"
    when = time.strftime("%H:%M", time.localtime(call["at"]))
    if not call["hadLimits"]:
        return "Claude Code contacted Headroom at %s without limits. Send it a message" % when
    return None


def command_show(_args):
    state = read_json(DATA / "state.json", {})
    for key, name in (("claude", "Claude"), ("openai", "OpenAI")):
        provider = state.get(key) or {}
        print("%s: %s" % (name, describe(provider) or "no numbers yet"))
        for window in ("session", "week"):
            reset = (provider.get(window) or {}).get("resetsAt")
            if reset:
                print("  %s resets %s" % (window, time.strftime("%A %d %B at %H:%M",
                                                                 time.localtime(reset))))
            runs_out = (provider.get(window) or {}).get("runsOutAt")
            if runs_out:
                print("  %s runs out around %s at this pace" % (
                    window, time.strftime("%A at %H:%M", time.localtime(runs_out))))
        if provider.get("resets"):
            print("  resets available: %d" % provider["resets"]["count"])
        if provider.get("error"):
            print("  last problem: %s" % provider["error"])
        if key == "claude" and not describe(provider) and claude_hint(state):
            print("  " + claude_hint(state))
    return 0


def main():
    parser = argparse.ArgumentParser(prog="headroom", description=__doc__.split("\n\n")[0])
    parser.add_argument("--version", action="version", version=VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, action, text in (
            ("install", command_install, "set everything up on this Mac"),
            ("uninstall", command_uninstall, "remove everything and restore your status line"),
            ("poll", command_poll, "read the OpenAI limits now"),
            ("show", command_show, "print the latest numbers"),
            ("statusline", command_statusline, "used by Claude Code")):
        commands.add_parser(name, help=text).set_defaults(action=action)
    resets = commands.add_parser("claude-resets", help="record available Claude resets")
    resets.add_argument("count", type=int, choices=range(0, 100), metavar="count")
    resets.add_argument("--expires", metavar="YYYY-MM-DD")
    resets.set_defaults(action=command_claude_resets)
    args = parser.parse_args()
    return args.action(args)


if __name__ == "__main__":
    sys.exit(main())
