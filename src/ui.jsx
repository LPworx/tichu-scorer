import { useState, useEffect, useRef } from "react";
import {
  clampCard, snapCard,
} from "./logic.js";

// ---- Icons (inline SVG, no dependencies) ----------------------------------------------------

const Svg = ({ size = 20, children }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>
);
export const KebabIcon = () => (
  <Svg><circle cx="12" cy="5" r="1.5" fill="currentColor" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /><circle cx="12" cy="19" r="1.5" fill="currentColor" /></Svg>
);
export const PlusIcon = ({ size }) => <Svg size={size}><path d="M12 5v14M5 12h14" /></Svg>;
export const MinusIcon = () => <Svg><path d="M5 12h14" /></Svg>;
export const CheckIcon = ({ size }) => <Svg size={size}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>;
export const CrossIcon = ({ size }) => <Svg size={size}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
export const ChevronIcon = () => <Svg size={18}><path d="M9 6l6 6-6 6" /></Svg>;
export const ShareIcon = () => <Svg><path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v14" /></Svg>;
export const ResetIcon = () => <Svg><path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8M3 3v5h5" /></Svg>;
export const TrashIcon = () => <Svg><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></Svg>;

// ---- Inputs ---------------------------------------------------------------------------------

const selectOnFocus = (e) => {
  const el = e.target;
  setTimeout(() => el.select(), 0);
};
const blurOnEnter = (e) => {
  if (e.key === "Enter") e.target.blur();
};

/** The big card-points number. It is the input itself: tap it and type. */
export function ScoreInput({ value, onChange, readOnly, label, onFocusChange }) {
  const [text, setText] = useState(null); // null = showing the real value
  // While typing, show the real value if it was changed from outside (for example the sign button).
  const stale = text !== null && /\d/.test(text) && parseInt(text, 10) !== value;
  const shown = text === null || stale ? String(value) : text;
  return (
    <input
      className="pts-input"
      type="text"
      inputMode={readOnly ? "none" : "numeric"}
      pattern="-?[0-9]*"
      autoComplete="off"
      aria-label={label}
      readOnly={readOnly}
      tabIndex={readOnly ? -1 : 0}
      value={shown}
      onFocus={(e) => {
        if (readOnly) return;
        setText(String(value));
        if (onFocusChange) onFocusChange(true);
        selectOnFocus(e);
      }}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9-]/g, "").replace(/(?!^)-/g, "");
        setText(raw);
        if (raw === "" || raw === "-") return;
        const n = parseInt(raw, 10);
        if (Number.isNaN(n)) return;
        const c = clampCard(n);
        if (c !== n) setText(String(c));
        onChange(c); // live sync: the other team's points follow immediately
      }}
      onBlur={() => {
        if (text !== null) {
          const n = parseInt(shown, 10);
          if (!Number.isNaN(n)) onChange(snapCard(n));
          setText(null);
        }
        if (onFocusChange) onFocusChange(false);
      }}
      onKeyDown={blurOnEnter}
    />
  );
}

export function TeamNameInput({ value, onChange, label }) {
  return (
    <input className="team-name" type="text" value={value} maxLength={20} aria-label={label} autoComplete="off"
      enterKeyHint="done" onChange={(e) => onChange(e.target.value)} onFocus={selectOnFocus} onKeyDown={blurOnEnter} />
  );
}

export function TargetInput({ value, onCommit }) {
  const [text, setText] = useState(null);
  return (
    <input
      className="target-input" type="text" inputMode="numeric" aria-label="Target score" autoComplete="off"
      value={text ?? Number(value).toLocaleString("en-US")}
      onFocus={(e) => {
        setText(String(value));
        selectOnFocus(e);
      }}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
      onBlur={() => {
        const n = parseInt(text, 10);
        if (n > 0) onCommit(n);
        setText(null);
      }}
      onKeyDown={blurOnEnter}
    />
  );
}

// ---- Dialogs --------------------------------------------------------------------------------

function useEscape(onClose) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
}

export function ConfirmModal({ title, text, confirmLabel, danger, onConfirm, onClose }) {
  useEscape(onClose);
  const cancelRef = useRef(null);
  useEffect(() => cancelRef.current?.focus(), []);
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="m-title" aria-describedby="m-text" onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title" id="m-title">{title}</h2>
        <p className="modal-text" id="m-text">{text}</p>
        <div className="modal-btns">
          <button className="btn btn-outline" ref={cancelRef} onClick={onClose}>Cancel</button>
          <button className={"btn " + (danger ? "btn-danger" : "btn-accent")} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/** Only for very old rounds that were saved without per-round details. */
export function ManualTotals({ names, index, round, onSave, onClose }) {
  const [t1, setT1] = useState(String(round.d1));
  const [t2, setT2] = useState(String(round.d2));
  useEscape(onClose);
  const n1 = parseInt(t1, 10);
  const n2 = parseInt(t2, 10);
  const valid = !Number.isNaN(n1) && !Number.isNaN(n2);
  const clean = (s) => s.replace(/[^0-9-]/g, "").replace(/(?!^)-/g, "");
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mt-title" onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title" id="mt-title">Edit Round {index + 1}</h2>
        <p className="modal-text">This round was saved without details, so edit its totals directly.</p>
        <label className="field t1">{names[0]}
          <input type="text" inputMode="text" autoComplete="off" value={t1} onChange={(e) => setT1(clean(e.target.value))} onFocus={selectOnFocus} />
        </label>
        <label className="field t2">{names[1]}
          <input type="text" inputMode="text" autoComplete="off" value={t2} onChange={(e) => setT2(clean(e.target.value))} onFocus={selectOnFocus} />
        </label>
        <div className="modal-btns">
          <button className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button className="btn btn-accent" disabled={!valid} onClick={() => onSave(n1, n2)}>Save Changes</button>
        </div>
      </div>
    </div>
  );
}

// ---- Rules tab ------------------------------------------------------------------------------

const Rule = ({ title, children }) => (
  <section className="rule"><h3>{title}</h3>{children}</section>
);
const Special = ({ name, desc }) => <div className="sp"><b>{name}</b><span>{desc}</span></div>;
const Combo = ({ name, desc }) => <div className="cb"><b>{name}</b><span>{desc}</span></div>;

export function Rules() {
  return (
    <div>
      <Rule title="Overview">
        <p>Tichu is a partnership trick-taking game for 4 players in 2 teams of 2, sitting across from each other. First team to the target score wins.</p>
      </Rule>
      <Rule title="Setup">
        <ul>
          <li>56 cards: a standard 52 plus 4 special cards</li>
          <li>Deal 8 cards first; Grand Tichu may be called</li>
          <li>Deal the remaining 6 (14 total per player)</li>
          <li>Each player passes 1 card to each other player</li>
          <li>The Mah Jong holder leads the first trick</li>
        </ul>
      </Rule>
      <Rule title="Special Cards">
        <Special name="Mah Jong (1)" desc="Lowest card. Leads the first trick. Wish for a rank when played." />
        <Special name="Dog" desc="No points. When led, passes the lead to your partner." />
        <Special name="Phoenix" desc="Wild card worth −25 points. Stands in for any rank except in bombs. As a single, it beats the last card by ½." />
        <Special name="Dragon" desc="Highest single, worth +25 points. The trick it wins must be given to an opponent." />
      </Rule>
      <Rule title="Combinations">
        <Combo name="Single" desc="Any one card" />
        <Combo name="Pair" desc="Two of the same rank" />
        <Combo name="Consecutive Pairs" desc="2+ pairs, consecutive" />
        <Combo name="Triple" desc="Three of the same rank" />
        <Combo name="Full House" desc="Triple + pair" />
        <Combo name="Straight" desc="5+ consecutive singles" />
        <Combo name="Bomb" desc="Four of a kind or straight flush, playable anytime" />
      </Rule>
      <Rule title="Scoring">
        <ul>
          <li>5s = 5 points · 10s and Kings = 10 points</li>
          <li>Dragon = +25 · Phoenix = −25</li>
          <li>Card points always total 100 per hand</li>
          <li>Tichu: ±100 · Grand Tichu: ±200</li>
          <li>Each player may make one call. Only the first player out makes theirs; every other call fails</li>
          <li>1–2 finish = 200 points, no card counting</li>
          <li>Last out gives their hand to the opponents and their tricks to the first player out</li>
        </ul>
      </Rule>
    </div>
  );
}
