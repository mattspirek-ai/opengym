/* Merging two copies of a profile's state without losing append-only history.
   openGym syncs the whole state document per device; the previous rule compared a single
   `_ts` on that document and let the loser's copy be discarded wholesale. That is fine for
   settings, but it means a workout logged on your phone can vanish the moment your laptop —
   holding a "newer" document because you tweaked a routine there — syncs. This module keeps
   the log-shaped collections and resolves only the genuinely single-writer fields by _ts. */

const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)))

// Union two arrays of records by a natural key. When both sides hold the same key, `pick`
// chooses the survivor (default: the record from `b`). Records whose key is null/undefined are
// treated as always-unique, so a malformed keyless entry is preserved rather than collapsed.
export function unionBy(a = [], b = [], keyOf, pick = (x, y) => y) {
  const map = new Map()
  const add = r => {
    let k = keyOf(r)
    if (k == null) k = { _uniq: Symbol('keyless') }
    map.set(k, map.has(k) ? pick(map.get(k), r) : r)
  }
  ;(a || []).forEach(add)
  ;(b || []).forEach(add)
  return [...map.values()]
}

const byDate = (x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0)

// Merge profile states `a` and `b`. The append-only logs — `workouts` (keyed by id) and
// `bodyweight` (one weigh-in per day, keyed by date) — are unioned so no record on either side
// is dropped. Every other field (routines, the weekly plan, exWeights, settings) comes from
// whichever document was saved last, because those are edited deliberately on one device at a
// time and last-write-wins is the intended behaviour there.
//
// This is deliberately not a CRDT. With no tombstones, a workout deleted on one device can
// reappear if another device still holds it, and a routine edited on two devices at once still
// resolves to one side. Both are rare and recoverable by the user; a silently dropped workout —
// the behaviour this replaces — was neither.
export function mergeStates(a, b) {
  if (!a) return clone(b)
  if (!b) return clone(a)
  const newer = (b._ts || 0) >= (a._ts || 0) ? b : a
  const out = clone(newer) // newer document wins for every scalar / single-writer field

  out.workouts = unionBy(
    a.workouts, b.workouts, w => w.id,
    // Same id on both sides: keep the copy that finished later (an edited/re-logged session).
    (x, y) => ((y.end || 0) >= (x.end || 0) ? y : x)
  ).sort((x, y) => (x.start || 0) - (y.start || 0) || byDate(x, y))

  out.bodyweight = unionBy(
    a.bodyweight, b.bodyweight, e => e.d,
    // Same day on both sides: keep the more recently entered weight.
    (x, y) => ((y.t || 0) >= (x.t || 0) ? y : x)
  ).sort(byDate)

  out._ts = Math.max(a._ts || 0, b._ts || 0)
  return out
}
