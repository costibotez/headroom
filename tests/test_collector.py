import importlib.util
import json
import os
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "collector/headroom.py"
spec = importlib.util.spec_from_file_location("headroom", SCRIPT)
headroom = importlib.util.module_from_spec(spec)
spec.loader.exec_module(headroom)

FAKE_CODEX = """\
#!%s
import json, sys
for line in sys.stdin:
    message = json.loads(line)
    if message["method"] == "initialize":
        print(json.dumps({"method": "noise", "params": {}}), flush=True)
        print(json.dumps({"id": 1, "result": {}}), flush=True)
    elif message["method"] == "account/rateLimits/read":
        print(json.dumps({"id": 2, %s}), flush=True)
"""


def claude(session, week, identifier="a", reset=1000):
    return {"session_id": identifier, "rate_limits": {
        "five_hour": {"used_percentage": session, "resets_at": reset},
        "seven_day": {"used_percentage": week, "resets_at": 9000}}}


def window(used, minutes):
    return {"usedPercent": used, "windowDurationMins": minutes, "resetsAt": 5000}


class ClaudeTests(unittest.TestCase):
    def test_idle_session_does_not_overwrite_newer_numbers(self):
        state = {}
        self.assertTrue(headroom.apply_claude(state, claude(10, 5, "idle"), 1))
        self.assertTrue(headroom.apply_claude(state, claude(40, 9, "busy"), 2))
        self.assertFalse(headroom.apply_claude(state, claude(10, 5, "idle"), 3))
        self.assertEqual(state["claude"]["session"]["usedPercent"], 40)
        self.assertEqual(state["claude"]["updatedAt"], 2)

    def test_used_reset_can_lower_the_numbers(self):
        state = {}
        headroom.apply_claude(state, claude(90, 80), 1)
        headroom.apply_claude(state, claude(1, 0), 2)
        self.assertEqual(state["claude"]["week"]["usedPercent"], 0)

    def test_missing_limits_keep_the_last_numbers(self):
        state = {}
        headroom.apply_claude(state, claude(40, 9), 1)
        self.assertFalse(headroom.apply_claude(state, {"session_id": "a"}, 2))
        self.assertEqual(state["claude"]["session"]["usedPercent"], 40)


class CodexTests(unittest.TestCase):
    def test_both_windows_and_resets(self):
        result = headroom.parse_codex({
            "rateLimits": {"primary": window(99, 300)},
            "rateLimitsByLimitId": {"codex": {
                "primary": window(17, 300), "secondary": window(62, 10080)}},
            "rateLimitResetCredits": {"availableCount": 2, "credits": [
                {"status": "available", "expiresAt": 900},
                {"status": "available", "expiresAt": 800},
                {"status": "redeemed", "expiresAt": 100}]},
        }, 7)
        self.assertEqual(result["session"]["usedPercent"], 17)
        self.assertEqual(result["week"]["usedPercent"], 62)
        self.assertEqual(result["resets"], {"count": 2, "expiresAt": 800})

    def test_unused_window_has_no_reset_time(self):
        unused = {"usedPercent": 0, "windowDurationMins": 300, "resetsAt": 100000 + 300 * 60}
        fixed = {"usedPercent": 0, "windowDurationMins": 10080, "resetsAt": 200000}
        result = headroom.parse_codex(
            {"rateLimits": {"primary": unused, "secondary": fixed}}, 100000)
        self.assertIsNone(result["session"]["resetsAt"])
        self.assertEqual(result["week"]["resetsAt"], 200000)

    def test_weekly_only_plan(self):
        result = headroom.parse_codex({"rateLimits": {"primary": window(30, 10080)}}, 7)
        self.assertIsNone(result["session"])
        self.assertEqual(result["week"]["usedPercent"], 30)
        self.assertIsNone(result["resets"])


class PaceTests(unittest.TestCase):
    DAY = 86400

    def pace(self, state, used, now, reset=7 * 86400):
        window = {"usedPercent": used, "resetsAt": reset}
        return headroom.with_pace(state, "claude", "week", window, now)["runsOutAt"]

    def test_fast_pace_runs_out_before_the_reset(self):
        self.assertEqual(self.pace({}, 50, 2 * self.DAY), 4 * self.DAY)

    def test_slow_pace_lasts(self):
        self.assertIsNone(self.pace({}, 20, 2 * self.DAY))

    def test_no_estimate_from_too_little_time_or_usage(self):
        self.assertIsNone(self.pace({}, 30, 3600))
        self.assertIsNone(self.pace({}, 4, self.DAY))
        self.assertIsNone(self.pace({}, 100, self.DAY))

    def test_used_reset_starts_a_new_measurement(self):
        state = {}
        self.pace(state, 90, 2 * self.DAY)
        self.assertIsNone(self.pace(state, 0, 2 * self.DAY + 60))
        self.assertIsNone(self.pace(state, 10, 4 * self.DAY))
        self.assertIsNotNone(self.pace(state, 70, 5 * self.DAY))

    def test_new_window_forgets_the_old_one(self):
        state = {}
        self.pace(state, 90, 6 * self.DAY)
        self.assertIsNone(self.pace(state, 10, 8 * self.DAY, reset=14 * self.DAY))

    def test_repeated_claude_reading_is_still_recognised(self):
        state = {}
        headroom.apply_claude(state, claude(40, 9, reset=20000), 10000)
        self.assertFalse(headroom.apply_claude(state, claude(40, 9, reset=20000), 10060))
        self.assertIn("runsOutAt", state["claude"]["session"])


class CommandTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        (self.root / "icloud").mkdir()
        self.environment = dict(
            os.environ, HEADROOM_HOME=str(self.root / "data"),
            HEADROOM_SCRIPTABLE=str(self.root / "icloud"),
            HEADROOM_CLAUDE_SETTINGS=str(self.root / "settings.json"))

    def run_command(self, *arguments, text=""):
        return subprocess.run([sys.executable, str(SCRIPT)] + list(arguments), input=text,
                              capture_output=True, text=True, env=self.environment)

    def published(self):
        return json.loads((self.root / "icloud/headroom.json").read_text())

    def fake_codex(self, answer):
        path = self.root / "codex"
        path.write_text(FAKE_CODEX % (sys.executable, answer))
        path.chmod(path.stat().st_mode | stat.S_IXUSR)
        (self.root / "data").mkdir(exist_ok=True)
        (self.root / "data/config.json").write_text(json.dumps({"codex": str(path)}))

    def test_status_line_publishes_and_keeps_the_original(self):
        (self.root / "data").mkdir()
        (self.root / "data/config.json").write_text(json.dumps(
            {"originalStatusLine": {"type": "command", "command": "cat | wc -c | tr -d ' '"}}))
        text = json.dumps(claude(42, 29))
        result = self.run_command("statusline", text=text)
        self.assertEqual(result.stdout.strip(), str(len(text)))
        self.assertEqual(self.published()["claude"]["session"]["usedPercent"], 42)

    def test_status_line_survives_bad_input(self):
        result = self.run_command("statusline", text="not json")
        self.assertEqual(result.returncode, 0)

    def test_show_explains_missing_claude_numbers(self):
        self.assertIn("has not contacted Headroom", self.run_command("show").stdout)
        self.run_command("statusline", text='{"session_id": "a"}')
        self.assertIn("without limits", self.run_command("show").stdout)
        self.run_command("statusline", text=json.dumps(claude(42, 29)))
        self.assertIn("session 58% left", self.run_command("show").stdout)

    def test_codex_is_found_inside_the_chatgpt_app(self):
        binary = self.root / "Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"
        binary.parent.mkdir(parents=True)
        binary.write_text("")
        binary.chmod(0o755)
        with mock.patch.object(headroom, "HOME", self.root), \
                mock.patch.object(headroom.shutil, "which", return_value=None):
            self.assertEqual(headroom.find_codex(), str(binary))

    def test_published_file_has_no_session_identifiers(self):
        self.run_command("statusline", text=json.dumps(claude(42, 29, "private-session")))
        self.assertNotIn("private-session", (self.root / "icloud/headroom.json").read_text())

    def test_poll_success_then_failure_keeps_numbers(self):
        self.fake_codex('"result": {"rateLimits": {"primary": '
                        '{"usedPercent": 17, "windowDurationMins": 300, "resetsAt": 5000}}}')
        self.assertEqual(self.run_command("poll").returncode, 0)
        self.fake_codex('"error": {"message": "sign in again"}')
        self.assertEqual(self.run_command("poll").returncode, 1)
        openai = self.published()["openai"]
        self.assertEqual(openai["session"]["usedPercent"], 17)
        self.assertEqual(openai["error"], "sign in again")

    def test_claude_resets(self):
        self.run_command("statusline", text=json.dumps(claude(42, 29)))
        self.run_command("claude-resets", "1", "--expires", "2030-01-31")
        self.assertEqual(self.published()["claude"]["resets"]["count"], 1)


if __name__ == "__main__":
    unittest.main()
