// A small stand-in for the parts of Scriptable the widget uses. Produces HTML.
import { readFileSync } from "node:fs"

const source = readFileSync(new URL("../widget/Headroom.js", import.meta.url), "utf8")
const SIZES = { small: [158, 158], medium: [338, 158], accessoryRectangular: [160, 72] }

class Color {
  constructor(light, dark = light) { this.light = light; this.dark = dark }
  static dynamic(light, dark) { return new Color(light.light, dark.light) }
}
class Size { constructor(width, height) { this.width = width; this.height = height } }
const font = (weight) => (size) => ({ size, weight })
const Font = {
  systemFont: font(400), mediumSystemFont: font(500),
  semiboldSystemFont: font(600), boldSystemFont: font(700),
}

class Stack {
  children = []; direction = "row"; align = "flex-start"
  addStack() { return this.add(new Stack()) }
  addText(text) { return this.add({ text }) }
  addSpacer(length) { this.add({ spacer: length ?? null }) }
  add(child) { this.children.push(child); return child }
  layoutVertically() { this.direction = "column" }
  centerAlignContent() { this.align = "center" }
  setPadding(...sides) { this.padding = sides }
}
class ListWidget extends Stack { direction = "column" }

function html(node, scheme) {
  const color = (value) => (value ? value[scheme] : "inherit")
  if ("spacer" in node) {
    return node.spacer === null ? '<i style="flex:1 1 0"></i>' : `<i style="flex:0 0 ${node.spacer}px"></i>`
  }
  if ("text" in node) {
    const { size = 16, weight = 400 } = node.font || {}
    const clamp = node.lineLimit === 1 ? "white-space:nowrap" : ""
    return `<span data-scale="${node.minimumScaleFactor || 1}" style="font:${weight} ${size}px/1.2 Inter;color:${color(node.textColor)};${clamp}">${node.text}</span>`
  }
  const style = [`display:flex;box-sizing:border-box;flex-shrink:0;flex-direction:${node.direction};align-items:${node.align}`]
  if (node.size?.width) style.push(`width:${node.size.width}px`)
  if (node.size?.height) style.push(`height:${node.size.height}px`)
  if (node.backgroundColor) style.push(`background:${color(node.backgroundColor)}`)
  if (node.cornerRadius) style.push(`border-radius:${node.cornerRadius}px;overflow:hidden`)
  return `<div style="${style.join(";")}">${node.children.map((child) => html(child, scheme)).join("")}</div>`
}

export function texts(node) {
  if ("text" in node) return [node.text]
  return (node.children || []).flatMap(texts)
}

export function newPhone() {
  return { pending: new Map(), delivered: [], files: {}, log: [] }
}

function notificationClass(phone) {
  return class {
    setTriggerDate(date) { this.date = date }
    async schedule() {
      if (phone.denied) throw new Error("not allowed")
      if (this.date) phone.pending.set(this.identifier, this)
      else phone.delivered.push(this)
    }
    static async allPending() { return [...phone.pending.values()] }
    static async removePending(ids) { ids.forEach((id) => phone.pending.delete(id)) }
  }
}

export async function runWidget(data, { family = "medium", parameter = null, phone = newPhone() } = {}) {
  let widget = null
  const files = {
    joinPath: (a, b) => `${a}/${b}`, documentsDirectory: () => "",
    downloadFileFromiCloud: async () => { if (data === null) throw new Error("missing") },
    readString: () => JSON.stringify(data),
  }
  const scope = {
    Color, Size, Font, ListWidget,
    FileManager: {
      iCloud: () => files,
      local: () => ({
        joinPath: files.joinPath, documentsDirectory: () => "",
        readString: (path) => phone.files[path] ?? null, // Scriptable returns null for a missing file.
        writeString: (path, text) => { phone.files[path] = text },
      }),
    },
    Notification: notificationClass(phone),
    console: { log: (text) => { phone.log.push(text) } },
    Device: { screenSize: () => new Size(393, 852) },
    config: { widgetFamily: family, runsInWidget: true },
    args: { widgetParameter: parameter },
    Script: { setWidget: (value) => { widget = value }, complete() {} },
  }
  const AsyncFunction = (async () => {}).constructor
  await new AsyncFunction(...Object.keys(scope), source)(...Object.values(scope))
  return widget
}

export function toHtml(widget, { family = "medium", scheme = "light" } = {}) {
  const [width, height] = SIZES[family]
  const [top, right, bottom, left] = widget.padding || [10, 10, 10, 10]
  const background = widget.backgroundColor ? widget.backgroundColor[scheme] : "#2b3a55"
  return `<div class="widget" style="width:${width}px;height:${height}px;box-sizing:border-box;` +
    `padding:${top}px ${right}px ${bottom}px ${left}px;background:${background};color:#fff;border-radius:24px;` +
    `display:flex;flex-direction:column;justify-content:center;overflow:hidden">` +
    `${widget.children.map((child) => html(child, scheme)).join("")}</div>`
}
