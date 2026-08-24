import { describe, it, expect } from 'vitest'
import { plateaus } from './plateau.js'
import { DELOAD_AFTER } from './progression.js'
import { EXDB } from './exercises.js'

const LIFT = EXDB.find(e => e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp)).id
const LIFT2 = EXDB.find(e => e.id !== LIFT && e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp)).id

// A state with one routine (default linear progression) and a history for `id` given as
// [weight, ...repsPerSet] rows. null reps = a set that was never checked off (a miss).
const state = (id, rows, { prog = 'linear', cfg = {}, target } = {}) => ({
  unit: 'kg',
  routines: [{ id: 'r1', name: 'A', prog, ex: [{ id, sets: 3, reps: 5, ...cfg }] }],
  workouts: rows.map((row, i) => ({
    d: '2026-01-' + String(i + 1).padStart(2, '0'),
    entries: [{
      id,
      target: target || { sets: 3, reps: 5, weight: row[0] },
      sets: row.slice(1).map(r => (r === null ? { w: row[0], r: 0, done: false } : { w: row[0], r, done: true }))
    }]
  }))
})

const hit = w => [w, 5, 5, 5]
const miss = w => [w, 5, 5, 3]

describe('plateaus', () => {
  it('does not flag an exercise that keeps hitting its target', () => {
    expect(plateaus(state(LIFT, [hit(60), hit(62.5), hit(65)]))).toEqual([])
  })

  it('does not flag a single off session (below minStall)', () => {
    expect(plateaus(state(LIFT, [hit(60), hit(62.5), miss(65)]))).toEqual([])
  })

  it('flags a stalling exercise once misses reach minStall but before a deload', () => {
    // linear deloads after 3 misses; two misses is a heads-up, not yet a cut.
    const out = plateaus(state(LIFT, [hit(60), miss(62.5), miss(62.5)]))
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ exId: LIFT, severity: 'stalling', stalls: 2, kind: 'hold' })
    expect(out[0].why[0]).toBeTypeOf('string')
  })

  it('escalates to deload once misses reach the policy threshold', () => {
    const rows = [hit(60)]
    for (let i = 0; i < DELOAD_AFTER.linear; i++) rows.push(miss(62.5))
    const out = plateaus(state(LIFT, rows))
    expect(out[0]).toMatchObject({ exId: LIFT, severity: 'deload', kind: 'deload' })
    expect(out[0].stalls).toBe(DELOAD_AFTER.linear)
  })

  it('reports the date the current miss streak began as `since`', () => {
    const out = plateaus(state(LIFT, [hit(60), miss(62.5), miss(62.5)]))
    expect(out[0].since).toBe('2026-01-02') // first of the two misses, not the last hit
  })

  it('clears the flag as soon as a clean session lands', () => {
    expect(plateaus(state(LIFT, [miss(60), miss(60), hit(60)]))).toEqual([])
  })

  it('ignores exercises whose policy is off', () => {
    expect(plateaus(state(LIFT, [hit(60), miss(62.5), miss(62.5)], { prog: 'off' }))).toEqual([])
  })

  it('does not flag a bodyweight lift that outgrew its rep ceiling (a success, not a stall)', () => {
    // Bodyweight (w=0), hitting the top of the range every set: the engine holds to add a set,
    // but there is no miss streak, so it is not a plateau.
    const rows = [[0, 12, 12, 12], [0, 12, 12, 12], [0, 12, 12, 12]]
    const bw = state(LIFT, rows, { cfg: { reps: 12, repsMax: 12 }, target: { sets: 3, reps: 12, weight: 0 } })
    expect(plateaus(bw)).toEqual([])
  })

  it('sorts deload ahead of stalling, then by stall length', () => {
    const s = state(LIFT, [hit(60), miss(62.5), miss(62.5)]) // stalling
    // Add a second exercise deep in a deload stall to the same routine + history.
    const drows = [hit(40)]
    for (let i = 0; i < DELOAD_AFTER.linear; i++) drows.push(miss(45))
    s.routines[0].ex.push({ id: LIFT2, sets: 3, reps: 5 })
    drows.forEach((row, i) => s.workouts.push({
      d: '2026-02-' + String(i + 1).padStart(2, '0'),
      entries: [{ id: LIFT2, target: { sets: 3, reps: 5, weight: row[0] }, sets: row.slice(1).map(r => (r === null ? { w: row[0], r: 0, done: false } : { w: row[0], r, done: true })) }]
    }))
    const out = plateaus(s)
    expect(out.map(p => p.exId)).toEqual([LIFT2, LIFT]) // deload (LIFT2) before stalling (LIFT)
  })

  it('keeps the worst reading when an exercise sits in more than one routine', () => {
    const s = state(LIFT, [hit(60), miss(62.5), miss(62.5)])
    s.routines.push({ id: 'r2', name: 'B', prog: 'linear', ex: [{ id: LIFT, sets: 3, reps: 5 }] })
    const out = plateaus(s)
    expect(out).toHaveLength(1) // deduped, not doubled
    expect(out[0].exId).toBe(LIFT)
  })

  it('returns nothing for an empty state', () => {
    expect(plateaus({})).toEqual([])
    expect(plateaus({ routines: [], workouts: [] })).toEqual([])
  })
})
