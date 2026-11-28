import { useState, useEffect, useLayoutEffect, useRef } from "react";
import {
  CARD_MIN, CARD_MAX, CARD_STEP, CALL_NAME, FINISH_POINTS,
  newEntry, setCardPoints, snapCard, normalizeEntry, validateEntry, withCall, callValue,
  computeRound, fmtDelta, runningTotals, gameStatus, progressFraction, saveRound, deleteRound,
  setRoundTotals, makeGameRecord, loadGame,
} from "./logic.js";
import {
  KebabIcon, PlusIcon, MinusIcon, CheckIcon, CrossIcon, ChevronIcon, ShareIcon, ResetIcon, TrashIcon,
  ScoreInput, TeamNameInput, TargetInput, SplitSlider, ConfirmModal, ManualTotals, CallSheet, Rules,
} from "./ui.jsx";
import { APP_VERSION } from "./version.js";

const DATA_KEY = "tichu-scorer-data";
const HISTORY_KEY = "tichu-game-history";

function readJSON(key) {
  try {
    const t = localStorage.getItem(key);
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}
function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error("Save failed:", err);
  }
}

// ---- Scrolling helpers (sticky header aware) -----------------------------------------------

function stickyOffset() {
  const h = document.querySelector(".tsr .hdr");
  if (!h) return 0;
  return getComputedStyle(h).position === "sticky" ? h.getBoundingClientRect().height : 0;
}
function scrollToEl(el, smooth = true) {
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const top = el.getBoundingClientRect().top + window.scrollY - stickyOffset() - 8;
  window.scrollTo({ top: Math.max(0, top), behavior: smooth && !reduce ? "smooth" : "auto" });
}
/** After a smooth scroll ends, re-check the position: mobile toolbars and late layout can shift it. */
function settleScroll(el) {
  let last = -1;
  let still = 0;
  let ticks = 0;
  const id = setInterval(() => {
    ticks += 1;
    const y = window.scrollY;
    still = Math.abs(y - last) < 1 ? still + 1 : 0;
    last = y;
    if (still >= 2 || ticks > 15) {
      clearInterval(id);
      const want = stickyOffset() + 8;
      const top = el.getBoundingClientRect().top;
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      if (Math.abs(top - want) > 12 && (top < want || window.scrollY < maxY - 2)) scrollToEl(el, false);
    }
  }, 100);
  return id;
}

const isDefault = (e) => JSON.stringify(e) === JSON.stringify(newEntry());

export default function App() {
  const [game, setGame] = useState(() => loadGame(readJSON(DATA_KEY)));
  const [past, setPast] = useState(() => {
    const h = readJSON(HISTORY_KEY);
    return Array.isArray(h) ? h : [];
  });
  const [tab, setTab] = useState("score");
  const [histView, setHistView] = useState("game");
  const [openRound, setOpenRound] = useState(null);
  const [flashRound, setFlashRound] = useState(null);
  const [openGame, setOpenGame] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [manual, setManual] = useState(null);
  const [toast, setToast] = useState(null);
  const [saving, setSaving] = useState(false);
  const [typing, setTyping] = useState(0); // team whose score field is focused, 0 = none

  const editorRef = useRef(null);
  const pending = useRef(null); // scroll job to run after the next tab switch renders
  const lock = useRef(false); // blocks duplicate Save taps
  const lastCall = useRef({ team: 1, type: "t" });
  const toastTimer = useRef(0);

  const { entry, editing, rounds, target } = game;
  const isEditing = editing !== null;
  const names = [game.team1.trim() || "Team 1", game.team2.trim() || "Team 2"];
  const rows = runningTotals(rounds);
  const status = gameStatus(rounds, target);
  const result = computeRound(entry);
  const validity = validateEntry(entry, names);
  const dbl = entry.dbl;
  const prior = isEditing ? rounds[editing] : null;
  const before1 = status.total1 - (prior ? prior.d1 : 0);
  const before2 = status.total2 - (prior ? prior.d2 : 0);
  const canAddCall = [1, 2].some((t) =>
    ["t", "g"].some((ty) => ["made", "failed"].some((r) => validateEntry(withCall(entry, { team: t, type: ty, result: r }), names).ok)));

  // Persist everything on change (same two localStorage keys as before).
  useEffect(() => writeJSON(DATA_KEY, game), [game]);
  useEffect(() => writeJSON(HISTORY_KEY, past), [past]);

  // After a tab switch: plain switches go to the top; edit flows scroll to the editor / the round.
  useLayoutEffect(() => {
    const job = pending.current;
    pending.current = null;
    if (!job) {
      window.scrollTo(0, 0);
      return undefined;
    }
    let raf1 = 0;
    let raf2 = 0;
    let poll = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const el = job.kind === "editor" ? editorRef.current : document.querySelector(`[data-round="${job.index}"]`);
        if (!el) return;
        scrollToEl(el);
        poll = settleScroll(el);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearInterval(poll);
    };
  }, [tab]);

  useEffect(() => {
    if (flashRound === null) return undefined;
    const t = setTimeout(() => setFlashRound(null), 1600);
    return () => clearTimeout(t);
  }, [flashRound]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => {
      if (!e.target.closest || !e.target.closest(".menu-wrap")) setMenuOpen(false);
    };
    const esc = (e) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menuOpen]);

  function showToast(text, tone = "ok") {
    clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, tone });
    toastTimer.current = setTimeout(() => setToast(null), 2000);
  }

  const setEntry = (fn) => setGame((g) => ({ ...g, entry: fn(g.entry) }));
  const patch = (p) => setGame((g) => ({ ...g, ...p }));

  // ---- Round entry ----
  const setPoints = (team, v) => setEntry((e) => setCardPoints(e, team, v));
  function toggleFinish(team) {
    const next = dbl === team ? 0 : team;
    const check = validateEntry({ ...entry, dbl: next }, names);
    if (!check.ok) {
      showToast(check.message, "warn");
      return;
    }
    setEntry((e) => ({ ...e, dbl: next }));
  }
  function addCall(call) {
    lastCall.current = { team: call.team, type: call.type };
    setEntry((e) => ({ ...e, calls: [...e.calls, call] }));
    setSheetOpen(false);
  }
  const removeCall = (i) => setEntry((e) => ({ ...e, calls: e.calls.filter((_, k) => k !== i) }));

  // ---- Saving, editing, cancelling ----
  function backToHistory(index) {
    if (tab !== "history") pending.current = { kind: "round", index };
    setHistView("game");
    setOpenRound(index);
    setFlashRound(index);
    setTab("history");
  }

  function saveCurrent() {
    if (lock.current || !validity.ok) return;
    lock.current = true;
    setSaving(true);
    setTimeout(() => {
      lock.current = false;
      setSaving(false);
    }, 700);
    const res = saveRound(rounds, editing, entry, names);
    setGame((g) => ({
      ...g,
      rounds: res.rounds,
      entry: res.mode === "edit" ? g.draft || newEntry() : newEntry(),
      editing: null,
      draft: null,
    }));
    if (res.mode === "edit") {
      showToast(`Round ${res.index + 1} updated`);
      backToHistory(res.index);
    } else {
      showToast(`Round ${res.index + 1} saved`);
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }

  function startEdit(i) {
    const r = rounds[i];
    if (!r.e) {
      setManual({ index: i });
      return;
    }
    if (tab !== "score") pending.current = { kind: "editor" };
    setGame((g) => ({ ...g, editing: i, entry: normalizeEntry(r.e), draft: g.editing === null ? g.entry : g.draft }));
    setSheetOpen(false);
    setTab("score");
  }

  function cancelEdit() {
    const idx = editing;
    setGame((g) => ({ ...g, editing: null, entry: g.draft || newEntry(), draft: null }));
    backToHistory(idx);
  }

  function saveManual(index, d1, d2) {
    patch({ rounds: setRoundTotals(rounds, index, d1, d2) });
    setManual(null);
    showToast(`Round ${index + 1} updated`);
    backToHistory(index);
  }

  function removeRound(index) {
    setGame((g) => {
      const r = deleteRound(g.rounds, g.editing, index);
      const cancelled = g.editing === index;
      return { ...g, rounds: r.rounds, editing: r.editing, entry: cancelled ? g.draft || newEntry() : g.entry, draft: cancelled ? null : g.draft };
    });
    setOpenRound(null);
    setConfirm(null);
  }

  // ---- Game level ----
  function resetGame() {
    setGame((g) => ({ ...g, rounds: [], entry: newEntry(), editing: null, draft: null }));
    setOpenRound(null);
    setConfirm(null);
    showToast("Game reset");
  }
  function finishGame() {
    setPast((p) => [makeGameRecord(game), ...p]);
    setGame((g) => ({ ...g, rounds: [], entry: newEntry(), editing: null, draft: null }));
    setOpenRound(null);
    setConfirm(null);
    showToast("Game saved to History");
  }

  async function shareApp() {
    setMenuOpen(false);
    let url = window.location.origin + window.location.pathname;
    if (url.endsWith("index.html")) url = url.slice(0, -10);
    const data = { title: "Tichu Scorer", text: "Keep score for Tichu with this free app:", url };
    try {
      if (navigator.share) await navigator.share(data);
      else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        showToast("Link copied");
      } else window.prompt("Copy this link:", url);
    } catch {
      /* share sheet dismissed */
    }
  }

  // ---- Render helpers ----
  const confirmCopy = () => {
    const c = confirm;
    if (c.kind === "reset") return { title: "Reset this game?", text: "All scores and rounds will be cleared. This game won’t be saved to History.", label: "Reset Game", danger: true, run: resetGame };
    if (c.kind === "finish") {
      const w = status.winner === 1 ? names[0] : names[1];
      return { title: "Finish game?", text: `Save ${w}’s win (${status.total1}–${status.total2}) to History and start a new game?`, label: "Save & New Game", danger: false, run: finishGame };
    }
    if (c.kind === "clearPast") return { title: "Clear past games?", text: "All saved game records will be permanently deleted.", label: "Clear All", danger: true, run: () => { setPast([]); setConfirm(null); } };
    if (c.kind === "delPast") return { title: "Delete game record?", text: "This game record will be permanently removed.", label: "Delete", danger: true, run: () => { setPast((p) => p.filter((x) => x.id !== c.id)); setConfirm(null); } };
    return { title: `Delete Round ${c.index + 1}?`, text: "This round will be removed and the totals recalculated.", label: "Delete", danger: true, run: () => removeRound(c.index) };
  };

  const chips = (r) => {
    if (!r.e) return [<span className="chip dash" key="n">{r.notes ? "Totals only" : "–"}</span>];
    const out = [];
    if (r.e.dbl) out.push(<span className={`chip t${r.e.dbl}`} key="f"><i /><span className="sr">{names[r.e.dbl - 1]} </span>1{"–"}2</span>);
    r.e.calls.forEach((c, k) => out.push(
      <span className={`chip t${c.team}`} key={k}><i /><span className="sr">{names[c.team - 1]} </span>{c.type === "g" ? "Grand" : "Tichu"} {c.result === "made" ? "✓" : "✗"}</span>,
    ));
    if (!out.length) out.push(<span className="chip dash" key="n">{"–"}</span>);
    return out;
  };

  const renderRound = (r, i) => {
    const open = openRound === i;
    const e = r.e;
    const other = e && e.dbl ? (e.dbl === 1 ? 2 : 1) : 0;
    return (
      <div key={i} data-round={i} className={"r-item" + (open ? " open" : "") + (flashRound === i ? " flash" : "") + (editing === i ? " editing" : "")}>
        <div className="r-row" role="button" tabIndex={0} aria-expanded={open}
          onClick={() => setOpenRound(open ? null : i)}
          onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); setOpenRound(open ? null : i); } }}>
          <span className="r-num">{i + 1}</span>
          <span className="r-delta"><b className={r.d1 < 0 ? "neg" : ""}>{fmtDelta(r.d1)}</b><small>{r.run1}</small></span>
          <span className="r-delta"><b className={r.d2 < 0 ? "neg" : ""}>{fmtDelta(r.d2)}</b><small>{r.run2}</small></span>
          <span className="r-detail">{editing === i && <span className="chip tag">Editing</span>}{chips(r)}</span>
          <span className="chev"><ChevronIcon /></span>
        </div>
        {open && (
          <div className="r-more">
            {e ? (
              <>
                <div className="r-line">
                  {e.dbl
                    ? <><b className={`t${e.dbl}`}>{names[e.dbl - 1]}</b> 1{"–"}2 finish: {FINISH_POINTS} · {names[other - 1]} 0</>
                    : <>Card points: <b className="t1">{names[0]}</b> {e.pts1} · <b className="t2">{names[1]}</b> {e.pts2}</>}
                </div>
                {e.calls.map((c, k) => (
                  <div className={`r-line t${c.team}`} key={k}>
                    <b>{names[c.team - 1]}</b> {CALL_NAME[c.type]} {c.result === "made" ? "made" : "failed"}{" "}
                    <span className={c.result === "made" ? "" : "neg"}>{fmtDelta(callValue(c))}</span>
                  </div>
                ))}
              </>
            ) : (
              <div className="r-line">{r.notes || "Saved without round details. Edit to change the totals."}</div>
            )}
            <div className="r-actions">
              <button className="btn btn-accent" onClick={() => startEdit(i)}>Edit round</button>
              <button className="btn btn-danger" onClick={() => setConfirm({ kind: "delRound", index: i })}>Delete</button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderCell = (team) => {
    const mine = team === 1 ? entry.pts1 : entry.pts2;
    const selected = dbl === team;
    const locked = dbl !== 0;
    const shown = locked ? (selected ? FINISH_POINTS : 0) : mine;
    const name = names[team - 1];
    return (
      <div key={team} className={`pts-cell t${team}${selected ? " sel" : ""}${locked && !selected ? " dim" : ""}`}>
        <div className="pts-name">{name}</div>
        <ScoreInput value={shown} readOnly={locked} label={`${name} card points`} onChange={(v) => setPoints(team, v)} onFocusChange={(f) => setTyping(f ? team : 0)} />
        <div className="stepper">
          {typing === team && !locked ? (
            <button className="step sign" aria-label={`Flip sign of ${name} card points`} onMouseDown={(e) => e.preventDefault()} onClick={() => setPoints(team, -mine)}>{"\u00b1"} Sign</button>
          ) : (
            <>
              <button className="step" aria-label={`Decrease ${name} card points by ${CARD_STEP}`} disabled={locked || mine <= CARD_MIN} onClick={() => setPoints(team, snapCard(mine - CARD_STEP))}><MinusIcon /></button>
              <button className="step" aria-label={`Increase ${name} card points by ${CARD_STEP}`} disabled={locked || mine >= CARD_MAX} onClick={() => setPoints(team, snapCard(mine + CARD_STEP))}><PlusIcon /></button>
            </>
          )}
        </div>
        <button className={"finish-btn" + (selected ? " on" : "")} aria-pressed={selected} onClick={() => toggleFinish(team)}>
          {selected && <CheckIcon size={18} />}1{"–"}2 Finish
        </button>
      </div>
    );
  };

  const winnerName = status.winner === 1 ? names[0] : names[1];

  const board = (
    <div className="board">
      {[1, 2].map((t) => {
        const score = t === 1 ? status.total1 : status.total2;
        return (
          <div key={t} className={`score-card t${t}${status.winner === t ? " won" : ""}`}>
            <TeamNameInput value={t === 1 ? game.team1 : game.team2} label={`Team ${t} name`} onChange={(v) => patch(t === 1 ? { team1: v } : { team2: v })} />
            <div className="score">{score}</div>
            <div className="meter" role="progressbar" aria-label={`${names[t - 1]} progress to ${target}`} aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.max(0, score)}>
              <i style={{ width: `${progressFraction(score, target) * 100}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );


  return (
    <div className="tsr">
      <header className="hdr">
        <div className="bar">
          <div className="brand">
            <img className="brand-logo" src="./logo.png" alt="LP" />
            <span className="brand-title">Tichu Scorer</span>
          </div>
          <div className="menu-wrap">
            <button className="icon-btn" aria-label="More options" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}><KebabIcon /></button>
            {menuOpen && (
              <div className="menu" role="menu">
                <button className="menu-item" role="menuitem" onClick={shareApp}><ShareIcon /> Share app</button>
                <button className="menu-item danger" role="menuitem" onClick={() => { setMenuOpen(false); setConfirm({ kind: "reset" }); }}><ResetIcon /> Reset game</button>
                <button className="menu-item danger" role="menuitem" disabled={past.length === 0} onClick={() => { setMenuOpen(false); setConfirm({ kind: "clearPast" }); }}><TrashIcon /> Clear past games</button>
              </div>
            )}
          </div>
        </div>
        <nav className="tabs" role="tablist" aria-label="Sections">
          {[["score", "Score"], ["history", "History"], ["rules", "Rules"]].map(([id, label]) => (
            <button key={id} className="tab" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>
      </header>

      <main className="main">
        {tab === "score" && (
          <>
            {board}
            <div className="target"><span>First to</span><TargetInput value={target} onCommit={(n) => patch({ target: n })} /><span>points</span></div>

            {status.over && (
              <div className={`finish t${status.winner}`}>
                <div className="finish-text">{winnerName} wins!</div>
                <button className="btn btn-accent btn-sm" onClick={() => setConfirm({ kind: "finish" })}>Save &amp; new game</button>
              </div>
            )}

            <section className={"card editor" + (isEditing ? " editing" : "")} ref={editorRef} aria-label={isEditing ? `Editing round ${editing + 1}` : `Round ${rounds.length + 1}`}>
              <div className="ed-head">
                {isEditing ? (
                  <div>
                    <h2 className="ed-title">Editing Round {editing + 1}</h2>
                    <p className="ed-sub">Changes update the game totals.</p>
                  </div>
                ) : (
                  <h2 className="ed-title">Round {rounds.length + 1}</h2>
                )}
                {isEditing && <button className="btn btn-outline btn-sm" onClick={cancelEdit}>Cancel</button>}
                {!isEditing && (isDefault(entry)
                  ? <span className="ed-meta">Card points (100 total)</span>
                  : <button className="btn btn-ghost btn-sm" onClick={() => patch({ entry: newEntry() })}>Clear</button>)}
              </div>

              <div className="pts-grid">{renderCell(1)}{renderCell(2)}</div>
              {!dbl && entry.pts1 + entry.pts2 !== 100 && <p className="warn" style={{ marginTop: 8 }}>Card points total {entry.pts1 + entry.pts2}, should be 100</p>}

              <SplitSlider value={entry.pts1} disabled={dbl !== 0} label="Card points split"
                valueText={`${names[0]} ${entry.pts1}, ${names[1]} ${entry.pts2}`} onChange={(v) => setPoints(1, v)} />

              <div className="sec-head">
                <div>
                  <h3 className="sec-title">Tichu Calls</h3>
                  {entry.calls.length === 0 && <p className="sec-sub">No calls this round</p>}
                </div>
                <button className="btn btn-accent btn-sm" disabled={!canAddCall} onClick={() => setSheetOpen(true)}><PlusIcon size={18} /> Add Call</button>
              </div>
              {entry.calls.length > 0 && (
                <ul className="calls">
                  {entry.calls.map((c, i) => (
                    <li key={i} className={`call ${c.result} t${c.team}`}>
                      <span className="call-ico">{c.result === "made" ? <CheckIcon size={15} /> : <CrossIcon size={15} />}</span>
                      <span className="call-label"><b>{names[c.team - 1]}</b> {"—"} {CALL_NAME[c.type]}<span className="sr">, {c.result}</span></span>
                      <span className={"call-val" + (c.result === "failed" ? " neg" : "")}>{fmtDelta(callValue(c))}</span>
                      <button className="call-x" aria-label={`Remove ${names[c.team - 1]} ${CALL_NAME[c.type]} call`} onClick={() => removeCall(i)}><CrossIcon size={18} /></button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="result" role="group" aria-label="Round result">
                <div className="result-label">Round<br />result</div>
                {[1, 2].map((t) => {
                  const d = t === 1 ? result.d1 : result.d2;
                  const base = t === 1 ? before1 : before2;
                  return (
                    <div key={t} className={`res t${t}`}>
                      <div className="res-name">{names[t - 1]}</div>
                      <div className={"res-val" + (d < 0 ? " neg" : "")}>{fmtDelta(d)}</div>
                      <div className="res-total">{"→"} {base + d}</div>
                    </div>
                  );
                })}
              </div>

              <div className="save-bar">
                {!validity.ok && <p className="warn" role="alert">{validity.message}</p>}
                <button className="btn btn-primary" disabled={!validity.ok || saving} aria-busy={saving} onClick={saveCurrent}>
                  {isEditing ? "Save Changes" : "Save Round"}
                </button>
              </div>
            </section>
          </>
        )}

        {tab === "history" && (
          <div className="hist">
            {board}
            <div className="seg" role="tablist" aria-label="History view">
              <button role="tab" aria-selected={histView === "game"} onClick={() => setHistView("game")}>This game<span className="count">{rounds.length}</span></button>
              <button role="tab" aria-selected={histView === "past"} onClick={() => setHistView("past")}>Past games<span className="count">{past.length}</span></button>
            </div>

            {histView === "game" && (
              rounds.length === 0 ? (
                <div className="rounds"><div className="empty"><b>No rounds yet</b>Saved rounds appear here, and you can edit any of them.</div></div>
              ) : (
                <div className="rounds">
                  <div className="r-head" aria-hidden="true">
                    <span>Rnd</span><span className="c c1">{names[0]}</span><span className="c c2">{names[1]}</span><span>Details</span><span />
                  </div>
                  {rows.map(renderRound).reverse()}
                </div>
              )
            )}
            {histView === "game" && (
              <div className="hist-actions">
                <button className="btn btn-outline btn-block" onClick={() => setTab("score")}><PlusIcon size={18} /> Add Round</button>
              </div>
            )}

            {histView === "past" && (
              past.length === 0 ? (
                <div className="rounds"><div className="empty"><b>No games yet</b>Completed games will appear here.</div></div>
              ) : (
                past.map((g) => {
                  const open = openGame === g.id;
                  const side = (t) => {
                    const name = t === 1 ? g.team1 : g.team2;
                    const win = g.winner === name;
                    return (
                      <span className={`pg-team t${t}${win ? " win" : ""}`}>
                        <span className="pg-name">{name}</span>
                        <span className="pg-score">{t === 1 ? g.score1 : g.score2}</span>
                        {win && <span className="pg-win">Winner</span>}
                      </span>
                    );
                  };
                  return (
                    <div className="pg" key={g.id}>
                      <div className="pg-top">
                        <span className="pg-date">{g.date}</span>
                        <span className="pg-meta">{g.rounds} rounds · to {Number(g.target).toLocaleString("en-US")}</span>
                        <button className="icon-btn" aria-label="Delete game record" onClick={() => setConfirm({ kind: "delPast", id: g.id })}><CrossIcon size={18} /></button>
                      </div>
                      <button className="pg-main" aria-expanded={open} onClick={() => setOpenGame(open ? null : g.id)}>
                        {side(1)}<span className="pg-vs">vs</span>{side(2)}
                      </button>
                      {open && (
                        <div className="pg-log">
                          {g.log ? g.log.map((r, ix) => (
                            <div className="pg-row" key={ix}>
                              <span className="rn">R{ix + 1}</span>
                              <span className="c"><span className={r.d1 < 0 ? "neg" : ""}>{fmtDelta(r.d1)}</span> <small>({r.run1})</small></span>
                              <span className="c"><span className={r.d2 < 0 ? "neg" : ""}>{fmtDelta(r.d2)}</span> <small>({r.run2})</small></span>
                              {r.notes && <span className="pg-note">{r.notes}</span>}
                            </div>
                          )) : <div className="pg-note">Round-by-round details weren{"’"}t recorded for this game.</div>}
                        </div>
                      )}
                    </div>
                  );
                })
              )
            )}
          </div>
        )}

        {tab === "rules" && <Rules />}

        <footer className="foot">
          <img src="./logo.png" alt="" />
          <span>Tichu Scorer {"·"} v{APP_VERSION}</span>
        </footer>
      </main>

      {sheetOpen && <CallSheet names={names} entry={entry} last={lastCall.current} onAdd={addCall} onClose={() => setSheetOpen(false)} />}
      {confirm && (() => {
        const c = confirmCopy();
        return <ConfirmModal title={c.title} text={c.text} confirmLabel={c.label} danger={c.danger} onConfirm={c.run} onClose={() => setConfirm(null)} />;
      })()}
      {manual && <ManualTotals names={names} index={manual.index} round={rounds[manual.index]} onSave={(a, b) => saveManual(manual.index, a, b)} onClose={() => setManual(null)} />}

      <div className="toast-wrap" role="status" aria-live="polite">
        {toast && (
          <div className={"toast" + (toast.tone === "warn" ? " warn" : "")} key={toast.id}>
            {toast.tone === "warn" ? <CrossIcon size={16} /> : <CheckIcon size={16} />}
            <span>{toast.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}
