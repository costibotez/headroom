<h1 align="center">Headroom</h1>

<p align="center">
  <strong>Know how much Claude and OpenAI you have left, before you run out.</strong>
</p>

<p align="center">
  An iPhone widget for people who work with Claude Code and Codex every day.<br />
  It shows what is left in the current session and in the week, when each one resets<br />
  and whether you have a limit reset waiting to be used.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/iOS-15.5%2B-1c1c1e?logo=apple&logoColor=white" alt="iOS 15.5 or later" />
  <img src="https://img.shields.io/badge/Python-3.9%2B-3776ab?logo=python&logoColor=white" alt="Python 3.9 or later" />
  <img src="https://img.shields.io/badge/Version-1.1.0-d97706" alt="Version 1.1.0" />
  <img src="https://img.shields.io/badge/License-GPL--2.0--or--later-0f766e" alt="License GPL-2.0-or-later" />
</p>

<p align="center">
  <a href="#-quick-start">Quick start</a> ·
  <a href="#what-it-shows">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#good-to-know">Good to know</a> ·
  <a href="#development">Development</a>
</p>

<p align="center">
  Author: <a href="https://www.nomad-developer.co.uk/">Costin Botez</a> (<a href="https://www.instagram.com/costinbotez/">@costinbotez</a>) ·
  <a href="https://www.nomad-developer.co.uk/">Portfolio</a> ·
  <a href="https://www.instagram.com/costinbotez/">Instagram</a> ·
  <a href="https://github.com/costibotez">GitHub</a>
</p>

<p align="center">
  <img src="docs/preview.png" width="760" alt="Headroom in the medium, small and Lock Screen sizes, in light and dark mode" />
</p>

<p align="center"><em>Rendered from the widget code with sample numbers.</em></p>

---

## Why Headroom exists

Both services limit usage twice: once for the current session and once for the week. The numbers live on two different settings pages, so you usually find out about a limit by hitting it. Headroom puts all of them on your Home Screen.

## What it shows

### 📊 What is left
- The percentage left in the **current session** and in the **week**, for Claude and for OpenAI
- A bar that turns amber below 50% and red below 20%
- The time of the last reading, so you always know how fresh a number is

### 🏃 Whether it will last
- When your average pace uses up a window before it resets, the widget says so: *Empty Thursday, resets Friday*
- The pace is measured from the start of the window, or from the moment you used a reset. An estimate needs at least 5% used, after 30 minutes of a session or 12 hours of a week

### ⏰ When it resets
- The exact reset time in your own time zone, such as *today at 23:40* or *Friday at 09:00*
- Once a reset time has passed, the window shows as full until a newer reading arrives

### 🎟️ Resets available
- **OpenAI:** the number of saved resets, read automatically
- **Claude:** the number you record yourself, because Claude only shows it on its [usage page](https://claude.ai/settings/usage)
- The date the first one expires, when it is known

### 🔔 Alerts on your iPhone
- A session or weekly limit drops **below 20%**
- A limit that was below 20% is **full again**
- A saved reset **expires within a day**

### 🔒 Private by design
- **No server and no account.** Your Mac writes one small file to your own iCloud Drive
- **No credentials.** Headroom never reads or stores passwords, cookies or tokens
- The file holds percentages, times and reset counts, plus an error message when a reading fails

## ⚡ Quick start

You need a Mac, an iPhone on the same iCloud account, [Claude Code](https://code.claude.com/docs/en/overview) on a Pro, Max or Ultra plan and [Codex](https://developers.openai.com/codex) signed in with ChatGPT.

1. Install [Scriptable](https://apps.apple.com/app/id1405459188) on your iPhone and open it once. It is free.
2. On your Mac, run this in the project folder:

   ```bash
   python3 collector/headroom.py install
   ```

3. Open Claude Code in a terminal and send any message. This delivers the first Claude numbers.
4. On your iPhone, hold the Home Screen, choose **Edit**, then **Add Widget**, then **Scriptable** and pick the medium size.
5. Hold the new widget, choose **Edit Widget** and set **Script** to **Headroom**.
6. Open **Headroom** once inside Scriptable. Allow notifications if iOS asks.

The small size shows one service. Set **Parameter** to `claude` or `openai`. A rectangular Lock Screen size is available too.

### Recording a Claude reset

```bash
python3 collector/headroom.py claude-resets 1 --expires 2026-12-31
```

Use `claude-resets 0` after you have used it.

## How it works

```
Claude Code ── status line ──┐
                             ├── headroom.py ── headroom.json in iCloud Drive ── iPhone widget
Codex ── app server ─────────┘
```

| Service | Source | Updated |
|---|---|---|
| Claude | The [status line data](https://code.claude.com/docs/en/statusline#rate-limit-usage) that Claude Code gives to local scripts | After each response in Claude Code |
| OpenAI | The `account/rateLimits/read` request of the Codex app server | Every 5 minutes while the Mac is awake |

The installer keeps your existing Claude Code status line. Headroom reads the numbers, then runs your original command and shows its output.

## Good to know

- **Percentages, not tokens.** Neither service reports a remaining token count for subscriptions, so Headroom does not invent one.
- **Claude needs a terminal session.** Usage from the Claude apps counts towards the same limits, but Headroom only sees it after the next response in Claude Code in a terminal.
- **OpenAI means Codex.** The numbers are the Codex limits of your ChatGPT plan, not regular ChatGPT message limits.
- **iOS decides when widgets refresh.** Headroom asks for a refresh every 10 minutes, but iOS can take longer. Low limit alerts are sent during a refresh, so they can be late too.
- **The Mac can sleep.** The widget keeps the last reading. Refill and expiry alerts already scheduled on the iPhone still arrive.
- **Pace is an average.** It does not know that you stop working at night or at the weekend.

## Commands

| Command | Purpose |
|---|---|
| `install` | Set everything up. Run it again after updating Headroom |
| `show` | Print the latest numbers |
| `poll` | Read the OpenAI limits now |
| `claude-resets <count> [--expires YYYY-MM-DD]` | Record available Claude resets |
| `uninstall` | Remove everything and restore your status line |

Run each one with `python3 collector/headroom.py <command>`. Background problems are written to `~/Library/Logs/Headroom.log`.

## Development

Python standard library on the Mac and plain JavaScript on the iPhone. No packages and no build step.

```
collector/headroom.py    Collector, installer and commands
widget/Headroom.js       The Scriptable widget
tests/                   Collector tests, widget tests and a small Scriptable stand-in
docs/preview.png         The image above
```

```bash
python3 -m unittest discover tests
node --test tests/*.test.mjs
node tests/preview.mjs   # writes docs/preview.html
```

## License

GPL-2.0-or-later. See [LICENSE](LICENSE) for the full text.

---

<p align="center">
  Built by <a href="https://www.nomad-developer.co.uk/">Costin Botez</a>. Not affiliated with Anthropic or OpenAI.
</p>
