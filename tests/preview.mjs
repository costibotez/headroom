// Writes docs/preview.html from the real widget code, with sample numbers.
import { writeFileSync } from "node:fs"
import { runWidget, toHtml } from "./scriptable.mjs"

const at = (days, hour, minute = 0) => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(hour, minute, 0, 0)
  return Math.floor(date / 1000)
}
const updatedAt = Math.floor(Date.now() / 1000)
const data = {
  claude: {
    session: { usedPercent: 42, resetsAt: at(0, 23, 40) }, week: { usedPercent: 71, resetsAt: at(3, 9), runsOutAt: at(2, 14) },
    resets: { count: 1, expiresAt: at(20, 9) }, updatedAt,
  },
  openai: {
    session: { usedPercent: 17, resetsAt: at(1, 0, 15) }, week: { usedPercent: 88, resetsAt: at(5, 18, 30) },
    resets: { count: 2, expiresAt: at(9, 9) }, updatedAt,
  },
}
const cells = []
for (const [scheme, family, parameter] of [["light", "medium"], ["dark", "medium"],
  ["light", "small", "claude"], ["dark", "small", "openai"], ["dark", "accessoryRectangular"]]) {
  cells.push(toHtml(await runWidget(data, { family, parameter }), { family, scheme }))
}
writeFileSync(new URL("../docs/preview.html", import.meta.url),
  `<!doctype html><meta charset="utf-8"><body style="margin:0;width:760px;padding:28px;box-sizing:border-box;` +
  `display:flex;flex-wrap:wrap;gap:24px;justify-content:center;align-items:center;` +
  `background:linear-gradient(135deg,#f0c7a8,#8fb9ad 60%,#4d6a86)">${cells.join("")}</body>` +
  // iOS shrinks a line that is too wide, down to its minimum scale factor.
  `<script>for (const line of document.querySelectorAll("span")) {
    const scale = line.parentElement.clientWidth / line.offsetWidth
    if (scale < 1) line.style.fontSize = parseFloat(line.style.fontSize) * Math.max(scale, line.dataset.scale) + "px"
  }</script>`)
