// Pure scoring and game-state logic for Tichu Scorer.
// No React and no DOM access, so everything here is unit-tested in tests/logic.test.mjs.
//
// Tichu scoring rules this file implements
//  - Each hand has 100 card points. A team's share ranges from -25 (Phoenix) to 125.
//  - Tichu call: +100 if that player goes out first, otherwise -100.
//  - Grand Tichu call: +200 if that player goes out first, otherwise -200.
//  - Each player makes at most one call (Tichu or Grand), so a team has at most 2 calls.
//  - Only one player goes out first, so at most ONE call per hand can be made.
//  - 1-2 finish: that team scores 200 and no card points are counted for either team.
//    Calls still resolve. The opposing team cannot have a made call, and if the 1-2 team has
//    two calls, exactly one of them (the first player out) must be made.

export const CARD_TOTAL = 100;
export const CARD_MIN = -25;
export const CARD_MAX = 125;
export const CARD_STEP = 5;
export const FINISH_POINTS = 200;
export const CALL_POINTS = { t: 100, g: 200 };
export const CALL_NAME = { t: "Tichu", g: "Grand Tichu" };
export const MAX_CALLS_PER_TEAM = 2;
export const DEFAULT_TARGET = 1000;

const toInt = (v, fallback) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};
const noNegZero = (n) => (n === 0 ? 0 : n);

export const clampCard = (n) => noNegZero(Math.min(CARD_MAX, Math.max(CARD_MIN, Math.round(n))));
export const snapCard = (n) => clampCard(Math.round(n / CARD_STEP) * CARD_STEP);

export const newEntry = () => ({ pts1: 50, pts2: 50, dbl: 0, calls: [] });

/** Set one team's card points; the other team's points are kept in sync (total 100). */
export function setCardPoints(entry, team, value) {
  const p = clampCard(value);
  const other = CARD_TOTAL - p;
  return team === 1 ? { ...entry, pts1: p, pts2: other } : { ...entry, pts2: p, pts1: other };
}

// ---- Entry normalisation (also migrates the pre-2.0 saved format) ---------------------------

const LEGACY_SLOTS = [
  ["tichu1", 1, "t"],
  ["tichu2", 2, "t"],
  ["grand1", 1, "g"],
  ["grand2", 2, "g"],
];

function normalizeCall(c) {
  if (!c || typeof c !== "object") return null;
  const team = c.team === 1 || c.team === 2 ? c.team : null;
  const type = c.type === "t" || c.type === "g" ? c.type : null;
  const result = c.result === "made" ? "made" : c.result === "failed" || c.result === "lost" ? "failed" : null;
  return team && type && result ? { team, type, result } : null;
}

function legacyCalls(e) {
  const out = [];
  for (const [key, team, type] of LEGACY_SLOTS) {
    if (e[key] === "made") out.push({ team, type, result: "made" });
    else if (e[key] === "lost") out.push({ team, type, result: "failed" });
  }
  return out;
}

/** Accepts the current shape ({pts1, pts2, dbl, calls}) or the pre-2.0 shape (tichu1, grand2...). */
export function normalizeEntry(raw) {
  const e = raw && typeof raw === "object" ? raw : {};
  const pts1 = toInt(e.pts1, 50);
  const pts2 = toInt(e.pts2, CARD_TOTAL - pts1);
  const dbl = e.dbl === 1 || e.dbl === 2 ? e.dbl : 0;
  const calls = Array.isArray(e.calls) ? e.calls.map(normalizeCall).filter(Boolean) : legacyCalls(e);
  return { pts1, pts2, dbl, calls };
}

// ---- Calls ----------------------------------------------------------------------------------

export const callValue = (c) => CALL_POINTS[c.type] * (c.result === "made" ? 1 : -1);
export const callsFor = (entry, team) => entry.calls.filter((c) => c.team === team);
export const withCall = (entry, call) => ({ ...entry, calls: [...entry.calls, call] });

const ok = { ok: true, message: "" };
const bad = (message) => ({ ok: false, message });

/** Checks an entry against real Tichu rules. Returns {ok, message}. */
export function validateEntry(entry, names = ["Team 1", "Team 2"]) {
  const e = normalizeEntry(entry);
  const nm = (t) => names[t - 1] || `Team ${t}`;
  for (const t of [1, 2]) {
    if (callsFor(e, t).length > MAX_CALLS_PER_TEAM) {
      return bad(`${nm(t)} can have at most two calls, one per player.`);
    }
  }
  const made = e.calls.filter((c) => c.result === "made");
  if (made.length > 1) return bad("Only one call can be made per round, since only one player goes out first.");
  if (e.dbl) {
    const other = e.dbl === 1 ? 2 : 1;
    if (made.some((c) => c.team === other)) {
      return bad(`${nm(other)} can't make a call when ${nm(e.dbl)} finishes 1–2.`);
    }
    const mine = callsFor(e, e.dbl);
    if (mine.length === 2 && !mine.some((c) => c.result === "made")) {
      return bad(`In a ${nm(e.dbl)} 1–2 finish, one of their two calls must be made.`);
    }
  }
  return ok;
}

// ---- Round scoring --------------------------------------------------------------------------

/** Points each team scores for the round described by `entry`. */
export function computeRound(entry) {
  const e = normalizeEntry(entry);
  let d1;
  let d2;
  if (e.dbl === 1) {
    d1 = FINISH_POINTS;
    d2 = 0;
  } else if (e.dbl === 2) {
    d1 = 0;
    d2 = FINISH_POINTS;
  } else {
    d1 = e.pts1;
    d2 = e.pts2;
  }
  const base1 = d1;
  const base2 = d2;
  for (const c of e.calls) {
    if (c.team === 1) d1 += callValue(c);
    else d2 += callValue(c);
  }
  return { d1, d2, base1, base2, calls1: d1 - base1, calls2: d2 - base2 };
}

/** Short text summary stored with each round, e.g. "Men 1–2 · Men Tichu ✓". */
export function roundNotes(entry, names) {
  const e = normalizeEntry(entry);
  const parts = [];
  if (e.dbl) parts.push(`${names[e.dbl - 1]} 1–2`);
  for (const c of e.calls) {
    parts.push(`${names[c.team - 1]} ${c.type === "g" ? "Grand" : "Tichu"} ${c.result === "made" ? "✓" : "✗"}`);
  }
  return parts.join(" · ");
}

/** The object stored in the rounds array. `e` keeps the entry so the round can be edited later. */
export function buildRound(entry, names) {
  const e = normalizeEntry(entry);
  const { d1, d2 } = computeRound(e);
  return { d1, d2, notes: roundNotes(e, names), e };
}

export function fmtDelta(n) {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "0";
}

// ---- Game state -----------------------------------------------------------------------------

export function runningTotals(rounds) {
  let t1 = 0;
  let t2 = 0;
  return rounds.map((r) => {
    t1 += r.d1;
    t2 += r.d2;
    return { ...r, run1: t1, run2: t2 };
  });
}

export function gameStatus(rounds, target) {
  const total1 = rounds.reduce((s, r) => s + r.d1, 0);
  const total2 = rounds.reduce((s, r) => s + r.d2, 0);
  const over = Math.max(total1, total2) >= target && total1 !== total2;
  return { total1, total2, over, winner: over ? (total1 > total2 ? 1 : 2) : 0 };
}

export const progressFraction = (score, target) => (target > 0 ? Math.max(0, Math.min(1, score / target)) : 0);

/** Save the entry as a new round, or replace round `editing` in place. Never duplicates. */
export function saveRound(rounds, editing, entry, names) {
  const round = buildRound(entry, names);
  if (Number.isInteger(editing) && editing >= 0 && editing < rounds.length) {
    const next = rounds.slice();
    next[editing] = round;
    return { rounds: next, index: editing, mode: "edit" };
  }
  return { rounds: [...rounds, round], index: rounds.length, mode: "add" };
}

/** Delete a round and keep the `editing` index pointing at the same round. */
export function deleteRound(rounds, editing, index) {
  const next = rounds.filter((_, i) => i !== index);
  let nextEditing = editing;
  if (editing === index) nextEditing = null;
  else if (Number.isInteger(editing) && editing > index) nextEditing = editing - 1;
  return { rounds: next, editing: nextEditing };
}

/** Direct total override, used only for very old rounds that were saved without details. */
export function setRoundTotals(rounds, index, d1, d2) {
  return rounds.map((r, i) => (i === index ? { ...r, d1, d2 } : r));
}

export function makeGameRecord({ team1, team2, target, rounds }, now = new Date()) {
  const log = runningTotals(rounds);
  const s = gameStatus(rounds, target);
  return {
    id: now.getTime(),
    date: now.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    team1,
    team2,
    score1: s.total1,
    score2: s.total2,
    rounds: rounds.length,
    log,
    target,
    winner: s.winner === 1 ? team1 : team2,
  };
}

// ---- Loading saved data ---------------------------------------------------------------------

function sanitizeRound(x) {
  const out = { d1: toInt(x.d1, 0), d2: toInt(x.d2, 0), notes: typeof x.notes === "string" ? x.notes : "" };
  if (x.e && typeof x.e === "object") out.e = normalizeEntry(x.e);
  return out;
}

/** Turns whatever is in localStorage (current or pre-2.0 format) into valid game state. */
export function loadGame(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const rounds = Array.isArray(r.rounds) ? r.rounds.filter((x) => x && typeof x === "object").map(sanitizeRound) : [];
  const editing = Number.isInteger(r.editing) && r.editing >= 0 && r.editing < rounds.length ? r.editing : null;
  const target = toInt(r.target, DEFAULT_TARGET);
  return {
    team1: typeof r.team1 === "string" && r.team1 ? r.team1 : "Team 1",
    team2: typeof r.team2 === "string" && r.team2 ? r.team2 : "Team 2",
    target: target > 0 ? target : DEFAULT_TARGET,
    rounds,
    entry: r.entry ? normalizeEntry(r.entry) : newEntry(),
    editing,
    draft: editing !== null && r.draft ? normalizeEntry(r.draft) : null,
  };
}
