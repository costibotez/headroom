// Headroom: how much Claude and OpenAI usage you have left.
// Runs in Scriptable on iPhone. Reads headroom.json, written by the collector on your Mac.
// Widget parameter for the small size: "claude" (default) or "openai".

const DATA_FILE = "headroom.json"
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

// A window whose reset time has passed is full again, until a newer reading arrives.
function readWindow(window) {
  if (!window) return null
  if (window.resetsAt && window.resetsAt * 1000 <= now.getTime()) {
    return { left: 100, note: "Reset since last update" }
  }
  return {
    left: Math.round(Math.min(100, Math.max(0, 100 - window.usedPercent))),
    note: window.resetsAt ? `Resets ${moment(window.resetsAt)}` : "Not started",
  }
}

function resetsText(provider, resets) {
  if (!resets) return provider.unknownResets
  if (resets.expiresAt && resets.expiresAt * 1000 <= now.getTime()) return provider.unknownResets
  if (resets.count === 0) return "No resets available"
  return `${resets.count} ${resets.count === 1 ? "reset" : "resets"} available`
}

function levelColor(left) {
  if (left < 20) return COLORS.critical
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
  label(parent, reading ? reading.note : " ", Font.systemFont(10), COLORS.muted)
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
const widget = buildWidget(data, config.widgetFamily || "medium", args.widgetParameter)
if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(widget)
} else {
  await widget.presentMedium()
}
Script.complete()
