// node --test ui/app.test.mjs: the "On today" sum.
import test from 'node:test'
import assert from 'node:assert/strict'
import { awakeToday, awakeSpans, busyStacks, combLayout } from './app.js'

const at = (h, m = 0) => {
  const d = new Date()
  d.setHours(h, m, 0, 0)
  return d
}
const H = 3_600_000

test('awake intervals today add up', () => {
  const events = [
    { at: at(10).toISOString(), type: 'woke' },
    { at: at(11).toISOString(), type: 'suspended' },
    { at: at(14).toISOString(), type: 'woke' },
  ]
  assert.equal(awakeToday(events, true, at(14).toISOString(), at(15)), 2 * H)
})

test('awake since before midnight counts from midnight', () => {
  const events = [{ at: at(2).toISOString(), type: 'suspended' }]
  assert.equal(awakeToday(events, false, at(2).toISOString(), at(9)), 2 * H)
})

test('no events today: from since, or nothing if asleep', () => {
  assert.equal(awakeToday([], true, at(8).toISOString(), at(9)), H)
  assert.equal(awakeToday([], false, at(8).toISOString(), at(9)), 0)
})

test('awake spans for a past day end at its midnight', () => {
  const y = (h) => new Date(at(h) - 24 * H)
  const events = [{ at: y(19).toISOString(), type: 'woke' }, { at: y(23).toISOString(), type: 'suspended' }]
  const spans = awakeSpans(events, false, y(23).toISOString(), y(0), at(0))
  assert.deepEqual(spans.map(([a, b]) => (b - a) / H), [4])
})

test('comb rows interlock: no two cells overlap', () => {
  for (let n = 1; n <= 12; n++) {
    const { cells } = combLayout(n)
    assert.equal(cells.length, n)
    for (const a of cells) for (const b of cells) {
      if (a === b) continue
      // Hex centres closer than one step (70 px) would overlap.
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 69.9, `n=${n} overlap`)
    }
  }
})

test('a bee works a stack only while comb is awake and it has Jobs pending', () => {
  const status = { jobs_pending: { unreel: 2, other: 0 } }
  assert.deepEqual(busyStacks(status, true), ['unreel'])
  assert.deepEqual(busyStacks(status, false), [])
  assert.deepEqual(busyStacks({}, true), [])
})
