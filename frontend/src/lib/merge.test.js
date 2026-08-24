import { describe, it, expect } from 'vitest'
import { mergeStates, unionBy } from './merge.js'

const wk = (id, d, extra = {}) => ({ id, d, start: new Date(d).getTime(), end: new Date(d).getTime() + 3.6e6, entries: [], ...extra })
const bw = (d, w, t) => ({ d, w, t: t ?? new Date(d).getTime() })

describe('unionBy', () => {
  it('unions by key, keeping the b-side on a clash by default', () => {
    const a = [{ id: 1, v: 'a' }, { id: 2, v: 'a' }]
    const b = [{ id: 2, v: 'b' }, { id: 3, v: 'b' }]
    const out = unionBy(a, b, r => r.id)
    expect(out.map(r => r.id).sort()).toEqual([1, 2, 3])
    expect(out.find(r => r.id === 2).v).toBe('b')
  })

  it('applies the pick function on a clash', () => {
    const out = unionBy([{ id: 1, n: 5 }], [{ id: 1, n: 2 }], r => r.id, (x, y) => (y.n > x.n ? y : x))
    expect(out).toEqual([{ id: 1, n: 5 }])
  })

  it('treats keyless records as always-unique instead of collapsing them', () => {
    const out = unionBy([{ v: 'a' }, { v: 'b' }], [{ v: 'c' }], r => r.id)
    expect(out).toHaveLength(3)
  })

  it('tolerates undefined inputs', () => {
    expect(unionBy(undefined, undefined, r => r.id)).toEqual([])
  })
})

describe('mergeStates — the data-loss cases', () => {
  it('keeps a workout each side has that the other lacks', () => {
    // Laptop bumped _ts editing a routine; phone logged a workout offline. Neither must lose.
    const laptop = { _ts: 200, workouts: [wk('w1', '2026-01-01')], bodyweight: [] }
    const phone = { _ts: 100, workouts: [wk('w1', '2026-01-01'), wk('w2', '2026-01-02')], bodyweight: [] }
    const m = mergeStates(laptop, phone)
    expect(m.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
  })

  it('does not duplicate a workout both sides already share', () => {
    const a = { _ts: 1, workouts: [wk('w1', '2026-01-01')], bodyweight: [] }
    const b = { _ts: 2, workouts: [wk('w1', '2026-01-01')], bodyweight: [] }
    expect(mergeStates(a, b).workouts).toHaveLength(1)
  })

  it('unions weigh-ins by day and keeps the more recently entered value for a shared day', () => {
    const a = { _ts: 1, workouts: [], bodyweight: [bw('2026-01-01', 80, 1000)] }
    const b = { _ts: 2, workouts: [], bodyweight: [bw('2026-01-01', 81, 2000), bw('2026-01-02', 82, 3000)] }
    const m = mergeStates(a, b)
    expect(m.bodyweight).toHaveLength(2)
    expect(m.bodyweight.find(e => e.d === '2026-01-01').w).toBe(81) // t=2000 wins
  })

  it('sorts merged workouts chronologically and weigh-ins by date', () => {
    const a = { _ts: 1, workouts: [wk('w2', '2026-03-01')], bodyweight: [bw('2026-03-01', 80)] }
    const b = { _ts: 1, workouts: [wk('w1', '2026-01-01')], bodyweight: [bw('2026-01-01', 79)] }
    const m = mergeStates(a, b)
    expect(m.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    expect(m.bodyweight.map(e => e.d)).toEqual(['2026-01-01', '2026-03-01'])
  })
})

describe('mergeStates — single-writer fields follow the newer document', () => {
  it('takes routines and settings from whichever _ts is newer', () => {
    const older = { _ts: 100, theme: 'dark', routines: [{ id: 'r1' }], workouts: [], bodyweight: [] }
    const newer = { _ts: 200, theme: 'light', routines: [{ id: 'r1' }, { id: 'r2' }], workouts: [], bodyweight: [] }
    const m = mergeStates(older, newer)
    expect(m.theme).toBe('light')
    expect(m.routines.map(r => r.id)).toEqual(['r1', 'r2'])
  })

  it('is order-independent for the log union', () => {
    const a = { _ts: 5, theme: 'dark', workouts: [wk('w1', '2026-01-01')], bodyweight: [] }
    const b = { _ts: 9, theme: 'light', workouts: [wk('w2', '2026-01-02')], bodyweight: [] }
    const ids = m => m.workouts.map(w => w.id)
    expect(ids(mergeStates(a, b))).toEqual(ids(mergeStates(b, a)))
    expect(mergeStates(a, b).theme).toBe('light')
    expect(mergeStates(b, a).theme).toBe('light')
  })

  it('carries _ts forward as the max of both sides', () => {
    expect(mergeStates({ _ts: 3, workouts: [], bodyweight: [] }, { _ts: 7, workouts: [], bodyweight: [] })._ts).toBe(7)
  })

  it('returns a clone of the other side when one is missing', () => {
    const s = { _ts: 1, workouts: [wk('w1', '2026-01-01')], bodyweight: [] }
    expect(mergeStates(null, s)).toEqual(s)
    expect(mergeStates(s, null)).toEqual(s)
    expect(mergeStates(s, null)).not.toBe(s)
  })
})
