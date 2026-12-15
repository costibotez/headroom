// Headroom: how much Claude and OpenAI usage you have left.
// Runs in Scriptable on iPhone. Reads headroom.json, written by the collector on your Mac.
// Widget parameter for the small size: "claude" (default) or "openai".

const DATA_FILE = "headroom.json"
const SENT_FILE = "headroom-sent.json"
const LOW = 20
const DAY = 86400
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December"]

const PROVIDERS = {
  claude: {
    name: "Claude", accent: new Color("#d97757"),
    url: "https://claude.ai/settings/usage", unknownResets: "Check resets in Claude",
  },
  openai: {
    name: "OpenAI", accent: new Color("#10a37f"),
    url: "https://chatgpt.com/codex/settings/usage", unknownResets: "Resets unknown",
  },
}

const COLORS = {
  background: Color.dynamic(new Color("#ffffff"), new Color("#1c1c1e")),
  text: Color.dynamic(new Color("#1c1c1e"), new Color("#f5f5f7")),
  muted: Color.dynamic(new Color("#6b6b70"), new Color("#a1a1a6")),
  track: Color.dynamic(new Color("#e9e9ec"), new Color("#3a3a3c")),
  good: Color.dynamic(new Color("#2f9e5b"), new Color("#3ecf7a")),
  low: Color.dynamic(new Color("#d98a00"), new Color("#ffb340")),
  critical: Color.dynamic(new Color("#d63b30"), new Color("#ff6259")),
}

const now = new Date()

async function loadData() {
  const files = FileManager.iCloud()
  const path = files.joinPath(files.documentsDirectory(), DATA_FILE)
  try {
    await files.downloadFileFromiCloud(path)
    return JSON.parse(files.readString(path))
  } catch (error) {
    return null
  }
}

const twoDigits = (value) => String(value).padStart(2, "0")
const clock = (date) => `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
const midnight = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
const daysAway = (date) => Math.round((midnight(date) - midnight(now)) / 86400000)

function moment(seconds) {
  const date = new Date(seconds * 1000)
  const days = daysAway(date)
  if (days === 0) return `today at ${clock(date)}`
  if (days === 1) return `tomorrow at ${clock(date)}`
  if (days > 1 && days < 7) return `${DAYS[date.getDay()]} at ${clock(date)}`
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`
}

function age(seconds) {
  const date = new Date(seconds * 1000)
  return daysAway(date) === 0 ? clock(date) : `${date.getDate()} ${MONTHS[date.getMonth()]}`
}

function runsOut(window) {
  const out = new Date(window.runsOutAt * 1000)
  const reset = new Date(window.resetsAt * 1000)
  const name = (date) => ["today", "tomorrow"][daysAway(date)] || DAYS[date.getDay()]
  if (daysAway(out) !== daysAway(reset)) return `Empty ${name(out)}, resets ${name(reset)}`
  const day = daysAway(out) === 0 ? "" : `${name(out)} `
  return `Empty ${day}${clock(out)}, resets ${clock(reset)}`
}

// A window whose reset time has passed is full again, until a newer reading arrives.
function readWindow(window) {
  if (!window) return null
  if (window.resetsAt && window.resetsAt * 1000 <= now.getTime()) {
    return { left: 100, note: "Reset since last update" }
  }
  const left = Math.round(Math.min(100, Math.max(0, 100 - window.usedPercent)))
  if (window.resetsAt && window.runsOutAt && window.runsOutAt * 1000 > now.getTime()) {
    return { left, note: runsOut(window), warning: true }
  }
  return {
    left,
    note: window.resetsAt ? `Resets ${moment(window.resetsAt)}` : "Not started",
  }
}

function resetsText(provider, resets) {
  if (!resets) return provider.unknownResets
  if (resets.expiresAt && resets.expiresAt * 1000 <= now.getTime()) return provider.unknownResets
  if (resets.count === 0) return "No resets available"
  const several = resets.count > 1
  if (!resets.expiresAt) return `${resets.count} ${several ? "resets" : "reset"} available`
  const expiry = new Date(resets.expiresAt * 1000)
  const date = `${expiry.getDate()} ${MONTHS[expiry.getMonth()]}`
  return several ? `${resets.count} resets, 1 ends ${date}` : `1 reset, expires ${date}`
}

function levelColor(left) {
  if (left < LOW) return COLORS.critical
  return left < 50 ? COLORS.low : COLORS.good
}

function label(parent, text, font, color) {
  const item = parent.addText(text)
  item.font = font
  item.textColor = color
  item.lineLimit = 1
  item.minimumScaleFactor = 0.7
  return item
}

function addMeter(parent, title, window, width) {
  const reading = readWindow(window)
  const row = parent.addStack()
  row.size = new Size(width, 0)
  row.centerAlignContent()
  label(row, title, Font.systemFont(12), COLORS.muted)
  row.addSpacer()
  label(row, reading ? `${reading.left}% left` : "No limit shown",
    Font.semiboldSystemFont(14), reading ? COLORS.text : COLORS.muted)
  parent.addSpacer(3)

  const track = parent.addStack()
  track.size = new Size(width, 6)
  track.backgroundColor = COLORS.track
  track.cornerRadius = 3
  const filled = reading && reading.left > 0 ? Math.max(6, (width * reading.left) / 100) : 0
  if (filled > 0) {
    const fill = track.addStack()
    fill.size = new Size(filled, 6)
    fill.backgroundColor = levelColor(reading.left)
    fill.cornerRadius = 3
  }
  // An exact length, because a flexible spacer keeps a gap at the end of a full bar.
  if (filled < width) track.addSpacer(width - filled)
  parent.addSpacer(3)
  label(parent, reading ? reading.note : " ", Font.systemFont(10),
    reading && reading.warning ? COLORS.low : COLORS.muted)
}

function addProvider(parent, key, data, width) {
  const provider = PROVIDERS[key]
  const column = parent.addStack()
  column.layoutVertically()
  column.size = new Size(width, 0)
  column.url = provider.url

  const header = column.addStack()
  header.size = new Size(width, 0)
  header.centerAlignContent()
  const dot = header.addStack()
  dot.size = new Size(8, 8)
  dot.cornerRadius = 4
  dot.backgroundColor = provider.accent
  header.addSpacer(5)
  label(header, provider.name, Font.boldSystemFont(13), COLORS.text)
  header.addSpacer()
  if (data && data.updatedAt) {
    label(header, `at ${age(data.updatedAt)}`, Font.systemFont(10), COLORS.muted)
  }
  column.addSpacer(6)

  if (!data || !data.updatedAt) {
    const message = column.addText(data && data.error ? data.error : "Waiting for the first numbers")
    message.font = Font.systemFont(12)
    message.textColor = COLORS.muted
    message.lineLimit = 4
    column.addSpacer()
    return
  }

  addMeter(column, "Session", data.session, width)
  column.addSpacer(6)
  addMeter(column, "Week", data.week, width)
  column.addSpacer(6)
  const available = data.resets && data.resets.count > 0
  label(column, resetsText(provider, data.resets), Font.mediumSystemFont(11),
    available ? COLORS.good : COLORS.muted)
}

function addLockScreen(widget, data) {
  for (const key of ["claude", "openai"]) {
    const provider = data[key]
    const session = provider && readWindow(provider.session || provider.week)
    const text = widget.addText(session
      ? `${PROVIDERS[key].name} ${session.left}% left`
      : `${PROVIDERS[key].name}: no numbers`)
    text.font = Font.semiboldSystemFont(13)
    text.lineLimit = 1
    text.minimumScaleFactor = 0.7
    if (session) {
      const note = widget.addText(session.note)
      note.font = Font.systemFont(10)
      note.lineLimit = 1
      note.minimumScaleFactor = 0.7
    }
  }
}

// Alerts with a date are scheduled in advance, so iOS delivers them even when the Mac is off.
// Alerts without one are sent once and remembered in a file on this iPhone.
function planAlerts(data) {
  const alerts = []
  for (const [key, provider] of Object.entries(PROVIDERS)) {
    const current = data[key]
    if (!current) continue
    for (const [name, label] of [["session", "session"], ["week", "weekly limit"]]) {
      const window = current[name]
      const reading = readWindow(window)
      if (!reading || !window.resetsAt || reading.left >= LOW) continue
      const id = `headroom-${key}-${name}`
      alerts.push({
        id: `${id}-low`, once: window.resetsAt, url: provider.url,
        title: `${provider.name} ${label}: ${reading.left}% left`, body: reading.note,
      })
      alerts.push({
        id: `${id}-full`, date: window.resetsAt, url: provider.url,
        title: `${provider.name} ${label} is full again`, body: "You have 100% left.",
      })
    }
    const resets = current.resets
    if (resets && resets.count > 0 && resets.expiresAt * 1000 > now.getTime()) {
      const id = `headroom-${key}-expiry`
      const alert = {
        id, url: provider.url, title: `A ${provider.name} reset is about to expire`,
        body: `It expires ${moment(resets.expiresAt)}.`,
      }
      const reminder = resets.expiresAt - DAY
      if (reminder * 1000 > now.getTime()) {
        const expiry = new Date(resets.expiresAt * 1000)
        alerts.push({ ...alert, date: reminder, body: `It expires tomorrow at ${clock(expiry)}.` })
      } else {
        alerts.push({ ...alert, once: resets.expiresAt })
      }
    }
  }
  return alerts
}

async function updateAlerts(data) {
  const files = FileManager.local()
  const path = files.joinPath(files.documentsDirectory(), SENT_FILE)
  let sent = null
  try {
    sent = JSON.parse(files.readString(path))
  } catch (error) {
    sent = null
  }
  if (!Array.isArray(sent)) sent = [] // The file does not exist on the first run.

  const alerts = planAlerts(data)
  const dated = alerts.filter((alert) => alert.date).map((alert) => alert.id)
  const pending = await Notification.allPending()
  const outdated = pending.map((item) => item.identifier)
    .filter((id) => id.startsWith("headroom-") && !dated.includes(id))
  if (outdated.length > 0) await Notification.removePending(outdated)

  for (const alert of alerts) {
    // The same window can report a reset time that differs by a few seconds.
    const known = (entry) => entry.id === alert.id && Math.abs(entry.at - alert.once) < 3600
    if (alert.once && sent.some(known)) continue
    const notification = new Notification()
    notification.identifier = alert.id
    notification.title = alert.title
    notification.body = alert.body
    notification.openURL = alert.url
    if (alert.date) notification.setTriggerDate(new Date(alert.date * 1000))
    await notification.schedule()
    if (alert.once) sent.push({ id: alert.id, at: alert.once })
  }
  files.writeString(path, JSON.stringify(sent.slice(-50)))
}

function nextRefresh(data) {
  const usual = now.getTime() + 10 * 60000
  const resets = ["claude", "openai"]
    .flatMap((key) => [data?.[key]?.session, data?.[key]?.week])
    .map((window) => (window?.resetsAt || 0) * 1000 + 1000)
    .filter((time) => time > now.getTime())
  return new Date(Math.min(usual, ...resets))
}

function buildWidget(data, family, parameter) {
  const widget = new ListWidget()
  widget.refreshAfterDate = nextRefresh(data)

  if (!data) {
    widget.backgroundColor = COLORS.background
    label(widget, "Headroom", Font.boldSystemFont(14), COLORS.text)
    widget.addSpacer(4)
    const message = widget.addText("No numbers yet. Run the installer on your Mac.")
    message.font = Font.systemFont(12)
    message.textColor = COLORS.muted
    return widget
  }
  if (family === "accessoryRectangular") {
    addLockScreen(widget, data)
    return widget
  }

  widget.backgroundColor = COLORS.background
  widget.setPadding(12, 14, 12, 14)
  const screen = Math.min(Device.screenSize().width, Device.screenSize().height)
  if (family === "small") {
    const key = String(parameter || "").trim().toLowerCase() === "openai" ? "openai" : "claude"
    addProvider(widget, key, data[key], Math.floor(screen * 0.39) - 28)
    return widget
  }
  const width = Math.floor((screen * 0.84 - 28 - 22) / 2)
  const columns = widget.addStack()
  addProvider(columns, "claude", data.claude, width)
  columns.addSpacer(22)
  addProvider(columns, "openai", data.openai, width)
  return widget
}

const data = await loadData()
if (data) {
  try {
    await updateAlerts(data)
  } catch (error) {
    console.log(`Headroom alerts: ${error}`) // The widget matters more than its alerts.
  }
}
const widget = buildWidget(data, config.widgetFamily || "medium", args.widgetParameter)
if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(widget)
} else {
  await widget.presentMedium()
}
Script.complete()
