import assert from "node:assert/strict"
import test from "node:test"
import { runWidget, texts } from "./scriptable.mjs"

const now = Math.floor(Date.now() / 1000)
const provider = (session, week, resets = null) => ({
  session: session && { usedPercent: session[0], resetsAt: session[1] },
  week: week && { usedPercent: week[0], resetsAt: week[1] },
  resets, updatedAt: now - 60,
})
const read = async (data, options) => texts(await runWidget(data, options))

test("shows what is left for both providers", async () => {
  const shown = await read({
    claude: provider([42, now + 3600], [29, now + 4 * 86400]),
    openai: provider([17, now + 7200], [62, now + 86400 * 2], { count: 2, expiresAt: null }),
  })
  for (const text of ["58% left", "71% left", "83% left", "38% left", "2 resets available",
    "Check resets in Claude"]) assert.ok(shown.includes(text), text)
})

test("a passed reset time means a full window", async () => {
  const shown = await read({ claude: provider([95, now - 60], [29, now + 9999]) }, { family: "small" })
  assert.ok(shown.includes("100% left"))
  assert.ok(shown.includes("Reset since last update"))
})

test("expired resets are not advertised", async () => {
  const data = { openai: provider([5, now + 60], null, { count: 1, expiresAt: now - 5 }) }
  const shown = await read(data, { family: "small", parameter: "OpenAI" })
  assert.ok(shown.includes("Resets unknown"))
  assert.ok(shown.includes("No limit shown"))
})

test("missing file, missing provider and error states still render", async () => {
  assert.ok((await read(null)).join(" ").includes("Run the installer"))
  const shown = await read({ claude: null, openai: { error: "Codex is not installed" } })
  assert.ok(shown.includes("Waiting for the first numbers"))
  assert.ok(shown.includes("Codex is not installed"))
})

test("Lock Screen size renders", async () => {
  const shown = await read({ claude: provider([42, now + 3600], null), openai: null },
    { family: "accessoryRectangular" })
  assert.ok(shown.includes("Claude 58% left"))
  assert.ok(shown.includes("OpenAI: no numbers"))
})
