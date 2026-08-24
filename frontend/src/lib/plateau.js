// Plateau detection (proactive) — the exercises whose progression has stalled, surfaced across
// the whole plan so a stall is visible before you open that one lift's next workout.
//
// This adds no new judgement of its own: it reuses the exact honest session-reading the
// progression engine already drives its targets from (sessionsFor / stallCount /
// nextPrescription). So what the plateau card flags and what the workout screen does next can
// never disagree — one is the engine speaking ahead of time, the other the engine in the moment.
//
// An exercise is flagged when, on an active (non-'off') policy, it has missed its target for at
// least `minStall` sessions running:
//   · 'deload'   — the stall has reached the policy's deload threshold, so the engine will force
//                  a reset next session. The strongest signal: the program itself is backing off.
//   · 'stalling' — repeated misses, not yet at that threshold. A heads-up, not yet a cut.
// A clean session clears the streak (stallCount counts back from the most recent), so an
// exercise that is progressing never appears, and a bodyweight lift that has merely outgrown its
// rep ceiling — a success the engine reports as 'hold' — has no miss streak to trip minStall and
// is likewise never mistaken for a plateau.

import { modeOf } from './history.js'
import { sessionsFor, stallCount, nextPrescription, policyFor } from './progression.js'

const SEV_RANK = { deload: 2, stalling: 1 }

/**
 * Scan the plan's exercises and return the stalled ones, most urgent first.
 * Each entry: { exId, policy, mode, stalls, severity, since, kind, why }.
 * `since` is the date of the session that began the current miss streak; `why` is the engine's
 * own translatable recommendation ([key, ...args]), so the card can render it with t(...why).
 */
export function plateaus(S, { minStall = 2 } = {}) {
  const best = new Map() // an exercise can sit in several routines — keep its worst reading
  for (const routine of S.routines || []) {
    for (const ex of routine.ex || []) {
      const cfg = { ...ex }
      const mode = modeOf(cfg)
      if (policyFor(cfg, routine, mode) === 'off') continue
      const sessions = sessionsFor(S, cfg.id, cfg).filter(s => s.mode === mode)
      const stalls = stallCount(sessions)
      if (stalls < minStall) continue
      const p = nextPrescription(S, cfg, routine)
      const severity = p.kind === 'deload' ? 'deload' : p.kind === 'hold' ? 'stalling' : null
      if (!severity) continue
      const since = sessions[sessions.length - stalls] ? sessions[sessions.length - stalls].d : null
      const rec = { exId: cfg.id, policy: p.policy, mode, stalls, severity, since, kind: p.kind, why: p.why }
      const prev = best.get(cfg.id)
      if (!prev || SEV_RANK[severity] > SEV_RANK[prev.severity]
        || (severity === prev.severity && stalls > prev.stalls)) best.set(cfg.id, rec)
    }
  }
  return [...best.values()].sort((a, b) =>
    SEV_RANK[b.severity] - SEV_RANK[a.severity] || b.stalls - a.stalls)
}
