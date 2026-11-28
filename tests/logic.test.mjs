import test from "node:test";
import assert from "node:assert/strict";
import {
  clampCard, snapCard, newEntry, setCardPoints, normalizeEntry, validateEntry, withCall,
  computeRound, roundNotes, buildRound, fmtDelta, runningTotals, gameStatus, progressFraction,
  saveRound, deleteRound, setRoundTotals, makeGameRecord, loadGame,
} from "../src/logic.js";

const N = ["Men", "Girls"];
const call = (team, type, result) => ({ team, type, result });
const entry = (o = {}) => ({ ...newEntry(), ...o });
const score = (o) => {
  const r = computeRound(entry(o));
  return [r.d1, r.d2];
};

// ---- Normal scoring ----
test("normal scoring uses card points as entered", () => {
  assert.deepEqual(score({ pts1: 65, pts2: 35 }), [65, 35]);
  assert.deepEqual(score({ pts1: 50, pts2: 50 }), [50, 50]);
  assert.deepEqual(score({ pts1: 100, pts2: 0 }), [100, 0]);
});

test("card points stay in sync and total 100", () => {
  for (const v of [-25, -5, 0, 35, 50, 100, 125]) {
    const a = setCardPoints(newEntry(), 1, v);
    assert.equal(a.pts1 + a.pts2, 100);
    const b = setCardPoints(newEntry(), 2, v);
    assert.equal(b.pts1 + b.pts2, 100);
    assert.equal(b.pts2, v);
  }
});

test("card points clamp to -25..125 and snap to multiples of 5", () => {
  assert.equal(clampCard(200), 125);
  assert.equal(clampCard(-80), -25);
  assert.equal(setCardPoints(newEntry(), 1, 999).pts2, -25);
  assert.equal(snapCard(67), 65);
  assert.equal(snapCard(68), 70);
  assert.equal(snapCard(-13), -15);
  assert.ok(Object.is(snapCard(-2), 0), "no negative zero");
});

// ---- Negative card points ----
test("negative card points score correctly", () => {
  assert.deepEqual(score({ pts1: 125, pts2: -25 }), [125, -25]);
  assert.deepEqual(score({ pts1: -25, pts2: 125 }), [-25, 125]);
  assert.deepEqual(score({ pts1: -5, pts2: 105 }), [-5, 105]);
});

// ---- 1-2 finish ----
test("1-2 finish scores 200 to that team and 0 to the other, ignoring card points", () => {
  assert.deepEqual(score({ pts1: 65, pts2: 35, dbl: 1 }), [200, 0]);
  assert.deepEqual(score({ pts1: 10, pts2: 90, dbl: 2 }), [0, 200]);
});

test("1-2 finish with calls", () => {
  assert.deepEqual(score({ dbl: 1, calls: [call(1, "t", "made")] }), [300, 0]);
  assert.deepEqual(score({ dbl: 1, calls: [call(1, "g", "made")] }), [400, 0]);
  assert.deepEqual(score({ dbl: 1, calls: [call(2, "g", "failed")] }), [200, -200]);
  assert.deepEqual(score({ dbl: 2, calls: [call(2, "t", "made"), call(2, "g", "failed")] }), [0, 100]);
});

test("restoring normal scoring brings card points back", () => {
  const e = entry({ pts1: 65, pts2: 35, dbl: 1 });
  assert.deepEqual(score({ ...e, dbl: 0 }), [65, 35]);
});

// ---- Calls ----
test("successful and failed Tichu / Grand Tichu values", () => {
  assert.deepEqual(score({ pts1: 65, pts2: 35, calls: [call(1, "t", "made")] }), [165, 35]);
  assert.deepEqual(score({ pts1: 65, pts2: 35, calls: [call(1, "t", "failed")] }), [-35, 35]);
  assert.deepEqual(score({ pts1: 65, pts2: 35, calls: [call(2, "g", "made")] }), [65, 235]);
  assert.deepEqual(score({ pts1: 65, pts2: 35, calls: [call(2, "g", "failed")] }), [65, -165]);
});

test("mockup example: Men Tichu made, Girls Grand failed on 65/35 => +165 / -165", () => {
  assert.deepEqual(score({ pts1: 65, pts2: 35, calls: [call(1, "t", "made"), call(2, "g", "failed")] }), [165, -165]);
});

test("multiple calls: partners both call, one made one failed, nets to card points", () => {
  assert.deepEqual(score({ calls: [call(1, "t", "made"), call(1, "t", "failed")] }), [50, 50]);
  assert.deepEqual(score({ calls: [call(1, "g", "made"), call(1, "t", "failed")] }), [150, 50]);
});

test("multiple failed calls (up to three) all subtract", () => {
  const calls = [call(1, "t", "failed"), call(2, "t", "failed"), call(2, "g", "failed")];
  assert.deepEqual(score({ calls }), [-50, -250]);
  assert.equal(validateEntry(entry({ calls }), N).ok, true);
});

test("four calls: one made, three failed is valid", () => {
  const calls = [call(1, "t", "made"), call(1, "g", "failed"), call(2, "t", "failed"), call(2, "g", "failed")];
  assert.equal(validateEntry(entry({ calls }), N).ok, true);
  assert.deepEqual(score({ calls }), [50 + 100 - 200, 50 - 100 - 200]);
});

// ---- Validation against real rules ----
test("only one call can be made per round", () => {
  const v = validateEntry(entry({ calls: [call(1, "t", "made"), call(2, "t", "made")] }), N);
  assert.equal(v.ok, false);
  assert.match(v.message, /Only one call can be made/);
  assert.equal(validateEntry(entry({ calls: [call(1, "t", "made"), call(1, "g", "made")] }), N).ok, false);
});

test("a team cannot have more than two calls", () => {
  const v = validateEntry(entry({ calls: [call(1, "t", "failed"), call(1, "g", "failed"), call(1, "t", "failed")] }), N);
  assert.equal(v.ok, false);
  assert.match(v.message, /Men can have at most two calls/);
});

test("1-2 finish rules", () => {
  // opponents cannot have made a call
  assert.equal(validateEntry(entry({ dbl: 1, calls: [call(2, "t", "made")] }), N).ok, false);
  // opponents' failed calls are fine
  assert.equal(validateEntry(entry({ dbl: 1, calls: [call(2, "t", "failed"), call(2, "g", "failed")] }), N).ok, true);
  // two calls on the 1-2 team need exactly one made
  assert.equal(validateEntry(entry({ dbl: 1, calls: [call(1, "t", "failed"), call(1, "g", "failed")] }), N).ok, false);
  assert.equal(validateEntry(entry({ dbl: 1, calls: [call(1, "t", "made"), call(1, "g", "failed")] }), N).ok, true);
  // a single failed call on the 1-2 team is the second player out
  assert.equal(validateEntry(entry({ dbl: 1, calls: [call(1, "t", "failed")] }), N).ok, true);
});

test("empty entry is valid", () => {
  assert.equal(validateEntry(newEntry(), N).ok, true);
});

// ---- Notes / formatting ----
test("round notes and delta formatting", () => {
  assert.equal(roundNotes(entry({ dbl: 1, calls: [call(1, "t", "made"), call(2, "g", "failed")] }), N), "Men 1–2 · Men Tichu ✓ · Girls Grand ✗");
  assert.equal(roundNotes(newEntry(), N), "");
  assert.equal(fmtDelta(65), "+65");
  assert.equal(fmtDelta(-165), "−165");
  assert.equal(fmtDelta(0), "0");
});

// ---- Running totals / game status ----
const sample = () => {
  let rounds = [];
  rounds = saveRound(rounds, null, entry({ pts1: 65, pts2: 35 }), N).rounds;
  rounds = saveRound(rounds, null, entry({ dbl: 1 }), N).rounds;
  rounds = saveRound(rounds, null, entry({ pts1: 20, pts2: 80, calls: [call(2, "g", "failed")] }), N).rounds;
  return rounds;
};

test("running totals and game status", () => {
  const rows = runningTotals(sample());
  assert.deepEqual(rows.map((r) => [r.d1, r.d2, r.run1, r.run2]), [
    [65, 35, 65, 35],
    [200, 0, 265, 35],
    [20, -120, 285, -85],
  ]);
  assert.deepEqual(gameStatus(sample(), 1000), { total1: 285, total2: -85, over: false, winner: 0 });
  assert.equal(gameStatus(sample(), 250).winner, 1);
  assert.equal(gameStatus(sample(), 250).over, true);
});

test("a tie at or above the target keeps the game going", () => {
  const rounds = [{ d1: 1000, d2: 1000 }];
  assert.equal(gameStatus(rounds, 1000).over, false);
  assert.equal(gameStatus([{ d1: 1000, d2: 1005 }], 1000).winner, 2);
});

test("progress fraction clamps between 0 and 1", () => {
  assert.equal(progressFraction(-50, 1000), 0);
  assert.equal(progressFraction(500, 1000), 0.5);
  assert.equal(progressFraction(1400, 1000), 1);
});

// ---- Saving and editing ----
test("saving a new round appends", () => {
  const r = saveRound(sample(), null, entry({ pts1: 40, pts2: 60 }), N);
  assert.equal(r.mode, "add");
  assert.equal(r.rounds.length, 4);
  assert.equal(r.index, 3);
});

test("saving an edit updates the existing round in place and never duplicates", () => {
  const before = sample();
  const r = saveRound(before, 1, entry({ pts1: 30, pts2: 70, calls: [call(1, "t", "made")] }), N);
  assert.equal(r.mode, "edit");
  assert.equal(r.rounds.length, before.length);
  assert.equal(r.index, 1);
  assert.deepEqual([r.rounds[1].d1, r.rounds[1].d2], [130, 70]);
  assert.equal(r.rounds[0], before[0]);
  assert.equal(r.rounds[2], before[2]);
  assert.equal(before[1].d1, 200, "original array untouched");
});

test("editing a round recalculates running totals and the game result", () => {
  const rounds = saveRound(sample(), 1, entry({ dbl: 2 }), N).rounds; // round 2 flips to Girls 1-2
  const rows = runningTotals(rounds);
  assert.deepEqual([rows[2].run1, rows[2].run2], [85, 115]);
  assert.equal(gameStatus(rounds, 100).winner, 2);
  assert.equal(gameStatus(sample(), 100).winner, 1, "result changes with the edit");
});

test("editing an old round and reopening restores the same entry", () => {
  const rounds = saveRound([], null, entry({ pts1: 65, pts2: 35, dbl: 0, calls: [call(1, "t", "made"), call(2, "g", "failed")] }), N).rounds;
  assert.deepEqual(normalizeEntry(rounds[0].e).calls, [call(1, "t", "made"), call(2, "g", "failed")]);
  assert.equal(normalizeEntry(rounds[0].e).pts1, 65);
});

test("deleting rounds keeps the editing index pointing at the same round", () => {
  const rounds = sample();
  assert.equal(deleteRound(rounds, 2, 0).editing, 1);
  assert.equal(deleteRound(rounds, 1, 2).editing, 1);
  assert.equal(deleteRound(rounds, 1, 1).editing, null);
  assert.equal(deleteRound(rounds, null, 1).editing, null);
  assert.equal(deleteRound(rounds, null, 1).rounds.length, 2);
});

test("setRoundTotals only touches the chosen round", () => {
  const next = setRoundTotals(sample(), 0, 5, 95);
  assert.deepEqual([next[0].d1, next[0].d2, next[1].d1], [5, 95, 200]);
});

test("game record snapshot", () => {
  const rec = makeGameRecord({ team1: "Men", team2: "Girls", target: 250, rounds: sample() }, new Date("2026-03-05T12:00:00Z"));
  assert.equal(rec.score1, 285);
  assert.equal(rec.score2, -85);
  assert.equal(rec.winner, "Men");
  assert.equal(rec.rounds, 3);
  assert.equal(rec.log.length, 3);
});

// ---- Saved data compatibility ----
test("legacy entry format (tichu1 / grand2 / lost) is migrated to calls", () => {
  const e = normalizeEntry({ pts1: 65, pts2: 35, tichu1: "made", tichu2: null, grand1: null, grand2: "lost", dbl: 0 });
  assert.deepEqual(e.calls, [call(1, "t", "made"), call(2, "g", "failed")]);
  assert.deepEqual(score(e), [165, -165]);
});

test("legacy rounds keep their stored totals and become editable", () => {
  const legacy = {
    team1: "Men", team2: "Girls", target: 1000,
    rounds: [
      { d1: 165, d2: -165, notes: "Men Tichu ✓ · Girls Grand ✗", e: { pts1: 65, pts2: 35, tichu1: "made", tichu2: null, grand1: null, grand2: "lost", dbl: 0 } },
      { d1: 40, d2: 60, notes: "" },
    ],
    entry: { pts1: 50, pts2: 50, tichu1: null, tichu2: null, grand1: null, grand2: null, dbl: 0 },
  };
  const g = loadGame(legacy);
  assert.equal(g.rounds.length, 2);
  assert.deepEqual([g.rounds[0].d1, g.rounds[0].d2], [165, -165]);
  assert.deepEqual(g.rounds[0].e.calls, [call(1, "t", "made"), call(2, "g", "failed")]);
  assert.equal(g.rounds[1].e, undefined, "rounds saved without details stay detail-free");
  assert.equal(g.editing, null);
  assert.deepEqual(g.entry, newEntry());
  assert.deepEqual(score(g.rounds[0].e), [165, -165], "recomputed values match the stored ones");
});

test("loadGame handles empty and corrupt data", () => {
  for (const raw of [null, undefined, "x", 5, {}, { rounds: "nope", target: -3, editing: 9 }]) {
    const g = loadGame(raw);
    assert.equal(g.team1, "Team 1");
    assert.equal(g.target, 1000);
    assert.deepEqual(g.rounds, []);
    assert.equal(g.editing, null);
  }
});

test("loadGame restores an in-progress edit with its draft", () => {
  const raw = { rounds: [{ d1: 1, d2: 2 }], editing: 0, entry: { pts1: 30, pts2: 70 }, draft: { pts1: 80, pts2: 20 } };
  const g = loadGame(raw);
  assert.equal(g.editing, 0);
  assert.equal(g.draft.pts1, 80);
  assert.equal(g.entry.pts1, 30);
});

test("buildRound stores a normalised entry for later editing", () => {
  const r = buildRound(entry({ pts1: 70, pts2: 30, calls: [call(1, "g", "made")] }), N);
  assert.equal(r.d1, 270);
  assert.equal(r.notes, "Men Grand ✓");
  assert.deepEqual(r.e.calls, [call(1, "g", "made")]);
  assert.equal(withCall(newEntry(), call(1, "t", "made")).calls.length, 1);
});
