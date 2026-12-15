import assert from "node:assert/strict"
import test from "node:test"
import { newPhone, runWidget, texts } from "./scriptable.mjs"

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

test("pace warning replaces the reset note", async () => {
  const data = { claude: provider([60, now + 9000], [80, now + 4 * 86400]) }
  data.claude.week.runsOutAt = now + 2 * 86400
  const shown = await read(data, { family: "small" })
  assert.ok(shown.some((text) => /^Empty .+, resets .+/.test(text)), shown.join())
})

test("reset expiry is shown", async () => {
  const expiresAt = Math.floor(new Date(new Date().getFullYear() + 1, 11, 24, 12) / 1000)
  const one = await read({ claude: provider([1, now + 60], null, { count: 1, expiresAt }) }, { family: "small" })
  const two = await read({ claude: provider([1, now + 60], null, { count: 2, expiresAt }) }, { family: "small" })
  assert.ok(one.includes("1 reset, expires 24 December"))
  assert.ok(two.includes("2 resets, 1 ends 24 December"))
})

test("a low limit alerts once and schedules the refill", async () => {
  const phone = newPhone()
  const data = { claude: provider([91, now + 7200], [10, now + 86400]) }
  await runWidget(data, { phone })
  data.claude.session.usedPercent = 95
  data.claude.session.resetsAt += 1
  await runWidget(data, { phone })
  assert.deepEqual(phone.delivered.map((item) => item.title), ["Claude session: 9% left"])
  assert.deepEqual([...phone.pending.keys()], ["headroom-claude-session-full"])
  assert.deepEqual(phone.log, [])
})

test("using a reset cancels the refill alert", async () => {
  const phone = newPhone()
  await runWidget({ claude: provider([91, now + 7200], null) }, { phone })
  await runWidget({ claude: provider([0, now + 7200], null) }, { phone })
  assert.equal(phone.pending.size, 0)
})

test("expiring resets are announced a day ahead", async () => {
  const phone = newPhone()
  const expiresAt = now + 5 * 86400
  await runWidget({ openai: provider([1, now + 60], null, { count: 1, expiresAt }) }, { phone })
  assert.equal(phone.pending.get("headroom-openai-expiry").date.getTime() / 1000, expiresAt - 86400)
  await runWidget({ openai: provider([1, now + 60], null, { count: 0, expiresAt: null }) }, { phone })
  assert.equal(phone.pending.size, 0)
})

test("the widget renders when notifications are not allowed", async () => {
  const phone = Object.assign(newPhone(), { denied: true })
  const shown = await read({ claude: provider([91, now + 7200], null) }, { phone })
  assert.ok(shown.includes("9% left"))
})
