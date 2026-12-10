import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Pencil, Undo2, RotateCcw, UserPlus, X, Play, Crown, Skull, Users, Hand, ChevronRight, Trophy, Beer } from 'lucide-react';
import PageLayout from '../components/PageLayout';
import BottleCap from '../components/BottleCap';
import SEO from '../components/SEO';
import Bubbles from '../components/Bubbles';
import { haptics } from '../utils/haptic';
import { usePresence } from '../lib/usePresence';
import { stagger } from '../lib/stagger';

/*
 * Toepen scoreboard.
 * Everyone starts at 0. Points are written down as tally marks on a beer coaster.
 * 14 points → "P" next to your name. 15 points → out.
 * Two ways to play: last one standing wins, or the game stops as soon as one player is out (that one lost).
 * Each round starts with a stake of 1; every "toep" raises it. Writing a point down adds the current stake.
 */

const MAX_POINTS = 15;
const P_POINTS = 14;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
const MAX_STAKE = MAX_POINTS;
const STORAGE_KEY = 'toepen:game:v1';
const NAMES_KEY = 'toepen:names:v1';
const MODE_KEY = 'toepen:mode:v1';
const NIGHT_KEY = 'toepen:night:v1';
const UNDO_LIMIT = 60;

type GameMode = 'winner' | 'loser';

const MODES: { id: GameMode; label: string; hint: string; icon: typeof Crown }[] = [
  { id: 'winner', label: 'Tot 1 winnaar', hint: 'Doorspelen tot er nog maar één over is.', icon: Crown },
  { id: 'loser', label: 'Tot 1 verliezer', hint: 'Klaar zodra de eerste op 15 staat.', icon: Skull },
];

interface Player {
  id: string;
  name: string;
  score: number;
}

interface Snapshot {
  players: Player[];
  stake: number;
  round: number;
  dealer: number;
}

interface GameState extends Snapshot {
  phase: 'setup' | 'playing';
  mode: GameMode;
  /** Seat that dealt the first round, so a rematch can move the deal one seat on */
  firstDealer: number;
  history: Snapshot[];
}

interface NightEntry {
  name: string;
  wins: number;
  losses: number;
}

const EMPTY: GameState = { phase: 'setup', mode: 'winner', players: [], stake: 1, round: 1, dealer: 0, firstDealer: 0, history: [] };

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable — the game still works for this session
  }
}

/** Older saved games have no mode/dealer yet */
function loadGame(): GameState {
  const saved = readStorage<Partial<GameState>>(STORAGE_KEY, EMPTY);
  return {
    ...EMPTY,
    ...saved,
    mode: saved.mode === 'loser' ? 'loser' : 'winner',
    dealer: saved.dealer ?? 0,
    firstDealer: saved.firstDealer ?? 0,
    stake: saved.stake ?? 1,
    round: saved.round ?? 1,
    history: (saved.history ?? []).map((h) => ({ ...h, dealer: h.dealer ?? 0 })),
  };
}

const newId = () => Math.random().toString(36).slice(2, 10);
const isOut = (p: Player) => p.score >= MAX_POINTS;
const hasP = (p: Player) => p.score === P_POINTS;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Next seat after `from` that is still in the game */
function nextDealer(players: Player[], from: number): number {
  for (let step = 1; step <= players.length; step++) {
    const i = (from + step) % players.length;
    if (!isOut(players[i])) return i;
  }
  return from;
}

/* ------------------------------------------------------------------ */

function ConfirmSheet({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  const { mounted, state } = usePresence(open, 250);
  if (!mounted) return null;

  return (
    <div data-state={state} className="fade fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-3">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onCancel} />
      <div
        data-state={state}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="lift relative w-full max-w-sm surface p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6"
      >
        <h2 id="confirm-title" className="font-display italic font-extrabold text-2xl mb-2">{title}</h2>
        <p className="text-muted mb-6">{body}</p>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className="btn-secondary" onClick={onCancel} autoFocus>
            Annuleer
          </button>
          <button type="button" className="btn bg-ember text-white" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const INK = '#1f2a4d';
const INK_RED = '#b22222';
const HAND = { fontFamily: "'Caveat','Segoe Print','Bradley Hand','Comic Sans MS',cursive" } as const;

/** One group of up to five strokes: four uprights and a diagonal strike-through */
function TallyGroup({ count, seed, red }: { count: number; seed: number; red: boolean }) {
  const color = red ? INK_RED : INK;
  // Slightly wobbly, hand-drawn looking strokes (deterministic so they don't jump on re-render)
  const wob = (i: number) => (((seed * 7 + i * 13) % 5) - 2) * 0.7;
  const strokes = [
    ...Array.from({ length: Math.min(count, 4) }, (_, i) => ({
      d: `M${7 + i * 10 + wob(i)} ${6 + wob(i + 3) / 2} L${8 + i * 10 + wob(i + 1)} ${42 + wob(i + 2) / 2}`,
    })),
    ...(count === 5 ? [{ d: `M1 ${38 + wob(9)} L45 ${9 + wob(8)}` }] : []),
  ];

  return (
    <svg viewBox="0 0 46 48" className="w-[38px] h-10 shrink-0" fill="none" aria-hidden>
      {strokes.map((st, i) => (
        <path
          key={i}
          d={st.d}
          stroke={color}
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeOpacity={0.92}
          pathLength={1}
          className="draw-stroke"
        />
      ))}
    </svg>
  );
}

function Tally({ score, red }: { score: number; red: boolean }) {
  const groups = Array.from({ length: Math.ceil(score / 5) }, (_, g) => Math.min(5, score - g * 5));
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-1 min-h-10 items-center" aria-hidden>
      {groups.length === 0 ? (
        <span className="text-lg opacity-40" style={HAND}>
          nog niks…
        </span>
      ) : (
        groups.map((count, g) => <TallyGroup key={g} count={count} seed={g + 1} red={red} />)
      )}
    </div>
  );
}

function PlayerRow({
  player,
  stake,
  dealer,
  onAdd,
  onSubtract,
}: {
  player: Player;
  stake: number;
  dealer: boolean;
  onAdd: () => void;
  onSubtract: () => void;
}) {
  const out = isOut(player);
  const p = hasP(player);
  const gain = Math.min(stake, MAX_POINTS - player.score);
  const danger = !out && player.score + stake >= MAX_POINTS;

  return (
    <li
      className={`enter-up py-3 border-b-2 border-dashed last:border-b-0 ${out ? 'shake-once' : ''}`}
      style={{ borderColor: `${INK}33` }}
    >
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              className={`text-3xl leading-[1.35] py-0.5 pr-1 break-words [overflow-wrap:anywhere] ${out ? 'line-through decoration-2 opacity-60' : ''}`}
              style={{ ...HAND, fontWeight: 700 }}
            >
              {player.name}
            </span>
            {dealer && !out && (
              <span
                className="enter-pop shrink-0 inline-flex items-center h-7 px-2.5 rounded-full border-2 text-xl leading-none -rotate-3"
                style={{ ...HAND, fontWeight: 700, color: INK, borderColor: INK }}
                title="Deze speler deelt deze ronde"
              >
                deelt
              </span>
            )}
            {p && (
              <span
                className="enter-pop shrink-0 grid place-items-center w-7 h-7 rounded-full border-2 text-lg leading-none"
                style={{ ...HAND, fontWeight: 700, color: INK_RED, borderColor: INK_RED }}
                aria-label="P: nog één punt"
                title="P — nog één punt en je ligt eruit"
              >
                P
              </span>
            )}
            {out && (
              <span
                className="enter-pop shrink-0 inline-flex items-center gap-1 text-xl leading-none"
                style={{ ...HAND, fontWeight: 700, color: INK_RED }}
              >
                <Skull className="w-4 h-4" aria-hidden />
                eruit!
              </span>
            )}
          </div>
        </div>
        <span
          className="text-4xl leading-none tabular pr-1"
          style={{ ...HAND, fontWeight: 700, color: p || out ? INK_RED : INK }}
          aria-label={`${player.score} punten`}
        >
          {player.score}
        </span>
      </div>

      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          onClick={onAdd}
          disabled={out}
          className="flex-1 min-w-0 text-left rounded-lg px-1 -mx-1 active:bg-black/5 disabled:pointer-events-none"
          aria-label={`${plural(gain, 'punt', 'punten')} bijschrijven voor ${player.name}`}
        >
          <Tally score={player.score} red={out || p} />
        </button>
        <button
          type="button"
          onClick={onSubtract}
          disabled={player.score === 0}
          className="grid place-items-center w-11 h-11 shrink-0 rounded-full border-2 disabled:opacity-25 disabled:pointer-events-none active:scale-95 transition-transform"
          style={{ borderColor: `${INK}55`, color: INK }}
          aria-label={`Eén punt eraf bij ${player.name}`}
        >
          <Minus className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onAdd}
          disabled={out}
          className="relative grid place-items-center min-w-11 h-11 px-2 shrink-0 rounded-full transition-[transform,background-color] duration-150 enabled:active:scale-90 enabled:active:-rotate-6 disabled:opacity-25"
          style={{ background: danger ? INK_RED : INK, color: '#f7f1e6' }}
          aria-label={`${plural(gain, 'punt', 'punten')} bijschrijven voor ${player.name}`}
        >
          {stake > 1 && !out ? (
            <span key={stake} className="enter-pop text-2xl leading-none" style={{ ...HAND, fontWeight: 700 }}>
              +{gain}
            </span>
          ) : (
            <Pencil className="w-5 h-5" />
          )}
        </button>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */

/** Round number, dealer and stake. Sticks under the header so Toep! stays in reach while scrolling the coaster. */
function RoundBar({
  round,
  stake,
  dealerName,
  onToep,
  onLower,
}: {
  round: number;
  stake: number;
  dealerName: string;
  onToep: () => void;
  onLower: () => void;
}) {
  return (
    <section
      className="sticky z-30 top-[calc(3.5rem+env(safe-area-inset-top)+0.5rem)] md:top-[calc(4rem+0.75rem)] surface bg-surface/95 backdrop-blur-xl p-3 sm:p-4 shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)]"
      aria-label="Ronde"
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 pl-1">
          <p className="stat-label">Ronde {round}</p>
          <p className="text-sm text-muted truncate">
            <span className="text-fg">{dealerName}</span> deelt
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-full bg-line/5 border border-line/10 p-1">
          <button
            type="button"
            onClick={onLower}
            disabled={stake <= 1}
            className="grid place-items-center w-9 h-9 rounded-full text-muted disabled:opacity-30 active:scale-90 transition-transform"
            aria-label="Inzet één lager"
          >
            <Minus className="w-4 h-4" />
          </button>
          <div className="text-center w-12" aria-live="polite">
            <p className="text-[10px] uppercase tracking-wider text-muted leading-none">Inzet</p>
            <p key={stake} className="enter-pop font-display italic font-extrabold text-2xl leading-none tabular mt-0.5">
              {stake}
            </p>
          </div>
          <button
            type="button"
            onClick={onToep}
            disabled={stake >= MAX_STAKE}
            className="btn h-9 px-3 rounded-full bg-ember text-white text-sm font-semibold active:scale-95 transition-transform disabled:opacity-40"
          >
            <Hand className="w-4 h-4" aria-hidden />
            Toep!
          </button>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */

function NightStandings({ night, onClear, compact = false }: { night: NightEntry[]; onClear?: () => void; compact?: boolean }) {
  if (night.length === 0) return null;
  // Best night on top: most wins, fewest losses
  const rows = [...night].sort((a, b) => b.wins - b.losses - (a.wins - a.losses) || b.wins - a.wins || a.name.localeCompare(b.name));
  const total = Math.max(
    rows.reduce((n, r) => n + r.wins, 0),
    rows.reduce((n, r) => n + r.losses, 0)
  );

  return (
    <section className={compact ? 'text-left' : 'surface p-5'} aria-labelledby="night-title">
      <div className="flex items-center justify-between mb-3">
        <h3 id="night-title" className="stat-label">
          Stand van de avond · {plural(total, 'potje', 'potjes')}
        </h3>
        {onClear && (
          <button type="button" onClick={onClear} className="text-xs text-muted hover:text-ember underline underline-offset-2">
            Wissen
          </button>
        )}
      </div>
      <ul className="divide-y divide-line/10">
        {rows.map((r, i) => (
          <li key={r.name} className="flex items-center gap-3 py-2">
            <span className="w-5 text-sm tabular text-muted">{i + 1}</span>
            <span className="flex-1 min-w-0 truncate font-medium">{r.name}</span>
            <span className="inline-flex items-center gap-1 text-sm tabular text-gold w-10 justify-end" title="Gewonnen">
              <Trophy className="w-3.5 h-3.5" aria-hidden />
              {r.wins}
              <span className="sr-only">gewonnen</span>
            </span>
            <span className="inline-flex items-center gap-1 text-sm tabular text-ember w-10 justify-end" title="Verloren">
              <Skull className="w-3.5 h-3.5" aria-hidden />
              {r.losses}
              <span className="sr-only">verloren</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */

function Setup({
  mode,
  onModeChange,
  night,
  onClearNight,
  onStart,
}: {
  mode: GameMode;
  onModeChange: (mode: GameMode) => void;
  night: NightEntry[];
  onClearNight: () => void;
  onStart: (names: string[]) => void;
}) {
  const [names, setNames] = useState<string[]>(() => readStorage<string[]>(NAMES_KEY, []));
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = draft.trim();
  const duplicate = names.some((n) => n.toLowerCase() === trimmed.toLowerCase());
  const full = names.length >= MAX_PLAYERS;

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!trimmed || duplicate || full) return;
    setNames((prev) => [...prev, trimmed]);
    setDraft('');
    haptics.tap();
    inputRef.current?.focus();
  };

  const remove = (name: string) => setNames((prev) => prev.filter((n) => n !== name));

  const move = (index: number) => {
    // Move player one seat up (wraps to end) — seat order matters for dealing
    haptics.tap();
    setNames((prev) => {
      const next = [...prev];
      const target = index === 0 ? next.length - 1 : index - 1;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Game mode */}
      <div>
        <p className="stat-label mb-3 px-1">Hoe spelen jullie?</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Spelvorm">
          {MODES.map(({ id, label, hint, icon: Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  haptics.tap();
                  onModeChange(id);
                }}
                className={`relative text-left rounded-2xl border p-4 transition-[border-color,background-color,transform] duration-200 active:scale-[0.98] ${
                  active ? 'border-gold bg-gold/10 shadow-[0_8px_24px_-12px_rgb(var(--gold)/0.6)]' : 'border-line/10 bg-surface hover:border-line/25'
                }`}
              >
                <span
                  className={`grid place-items-center w-9 h-9 rounded-full mb-3 ${active ? 'bg-gold text-on-gold' : 'bg-line/10 text-muted'}`}
                >
                  <Icon className="w-5 h-5" aria-hidden />
                </span>
                <span className="block font-semibold leading-tight">{label}</span>
                <span className="block mt-1 text-xs text-muted leading-snug">{hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      <form onSubmit={add} className="surface p-4 sm:p-5">
        <label htmlFor="player-name" className="stat-label block mb-3">
          Wie doen er mee?
        </label>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            id="player-name"
            className="field text-lg"
            placeholder="Naam van speler"
            value={draft}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            onChange={(e) => setDraft(e.target.value)}
            disabled={full}
            aria-describedby="player-hint"
          />
          <button type="submit" className="btn-primary px-4 shrink-0" disabled={!trimmed || duplicate || full} aria-label="Speler toevoegen">
            <UserPlus className="w-5 h-5" />
          </button>
        </div>
        <p id="player-hint" className={`mt-2 text-sm ${duplicate && trimmed ? 'text-ember' : 'text-muted'}`}>
          {duplicate && trimmed
            ? 'Die naam staat er al tussen.'
            : full
              ? `Maximaal ${MAX_PLAYERS} spelers.`
              : 'Voeg spelers toe in zitvolgorde. Nummer 1 deelt als eerste. Tik op een naam om een plek op te schuiven.'}
        </p>
      </form>

      {names.length > 0 ? (
        <ul className="space-y-2" aria-label="Spelers">
          {names.map((name, i) => (
            <li key={name} className="enter-left surface flex items-center gap-3 pl-2 pr-2 py-2 rounded-2xl">
              <button
                type="button"
                onClick={() => move(i)}
                className="flex-1 min-w-0 flex items-center gap-3 min-h-[44px] text-left rounded-xl px-2 hover:bg-line/5"
                aria-label={`${name}, plek ${i + 1}. Tik om een plek op te schuiven`}
              >
                <span className="grid place-items-center w-8 h-8 shrink-0 rounded-full bg-line/10 text-sm tabular text-muted">{i + 1}</span>
                <span className="font-medium text-lg truncate">{name}</span>
              </button>
              <button type="button" onClick={() => remove(name)} className="icon-btn text-muted" aria-label={`Verwijder ${name}`}>
                <X className="w-5 h-5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-center py-8 text-muted">
          <Users className="w-8 h-8 mx-auto mb-3 opacity-60" aria-hidden />
          Nog geen spelers.
        </div>
      )}

      <NightStandings night={night} onClear={onClearNight} />

      <div className="surface p-5">
        <p className="stat-label mb-3">Spelregels in dit spel</p>
        <ul className="space-y-2 text-sm text-muted">
          <li className="flex gap-3">
            <span className="text-fg tabular w-8 shrink-0">+1</span>Wie een ronde verliest krijgt de inzet erbij. Een ronde begint op 1.
          </li>
          <li className="flex gap-3">
            <span className="w-8 shrink-0">
              <Hand className="w-5 h-5 text-ember" aria-hidden />
            </span>
            Elke toep maakt de inzet één hoger. Wie past, krijgt meteen de inzet van dat moment.
          </li>
          <li className="flex gap-3">
            <span className="w-8 shrink-0">
              <span className="grid place-items-center w-6 h-6 rounded-full bg-ember text-white font-display italic font-extrabold text-xs">P</span>
            </span>
            Op 14 punten krijg je een P naast je naam.
          </li>
          <li className="flex gap-3">
            <span className="text-ember tabular w-8 shrink-0">15</span>
            {mode === 'winner'
              ? 'Op 15 punten lig je eruit. De laatste die overblijft wint.'
              : 'Wie als eerste op 15 punten staat heeft het potje verloren.'}
          </li>
        </ul>
      </div>

      <div className="sticky md:static bottom-[calc(6rem+env(safe-area-inset-bottom))] z-10 rounded-full bg-bg">
        <button
          type="button"
          className="btn-primary w-full h-14 text-lg"
          disabled={names.length < MIN_PLAYERS}
          onClick={() => {
            writeStorage(NAMES_KEY, names);
            onStart(names);
          }}
        >
          <Play className="w-5 h-5" />
          {names.length < MIN_PLAYERS
            ? `Nog ${MIN_PLAYERS - names.length} speler${MIN_PLAYERS - names.length === 1 ? '' : 's'} nodig`
            : 'Start potje'}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function EndOverlay({
  mode,
  players,
  night,
  onRematch,
  onNewPlayers,
  onUndo,
}: {
  mode: GameMode;
  /** Winner (winner mode) or everyone who went out (loser mode) */
  players: Player[];
  night: NightEntry[];
  onRematch: () => void;
  onNewPlayers: () => void;
  onUndo: () => void;
}) {
  const lost = mode === 'loser';
  const names = players.map((p) => p.name);
  const title = names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0];

  return (
    <div
      className="enter-fade fixed inset-0 z-[70] overflow-y-auto bg-bg/95 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="end-title"
    >
      {!lost && <Bubbles count={24} duration={4} />}
      <div className="relative min-h-full grid place-items-center p-6 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="w-full max-w-sm text-center">
          <div className={`result-pop mx-auto mb-6 w-28 h-28 ${lost ? 'shake-once' : ''}`} style={stagger(2)}>
            {lost ? (
              <span className="grid place-items-center w-28 h-28 rounded-full bg-ember text-white shadow-[0_16px_40px_-12px_rgb(var(--ember)/0.7)]">
                <Skull className="w-12 h-12" />
              </span>
            ) : (
              <BottleCap className="w-28 h-28">
                <Crown className="w-10 h-10" />
              </BottleCap>
            )}
          </div>
          <p className="eyebrow mb-2">{lost ? (names.length > 1 ? 'Verliezers van het potje' : 'Verliezer van het potje') : 'Winnaar van het potje'}</p>
          <h2
            id="end-title"
            className={`enter-up font-display italic font-extrabold leading-none mb-3 break-words ${title.length > 14 ? 'text-5xl' : 'text-6xl'} ${lost ? 'text-ember' : ''}`}
            style={stagger(8)}
          >
            {title}
          </h2>
          <p className="text-muted mb-8 text-balance">
            {lost ? (
              <>
                Als eerste op <span className="text-fg tabular">15</span>. Dat wordt een rondje geven
                <Beer className="inline w-4 h-4 ml-1 -mt-0.5 text-gold" aria-hidden />
              </>
            ) : (
              <>
                Overleefd met <span className="text-fg tabular">{players[0].score}</span> {players[0].score === 1 ? 'punt' : 'punten'}. Proost!
              </>
            )}
          </p>

          <div className="grid gap-3">
            <button type="button" className="btn-primary h-14 text-lg" onClick={onRematch} autoFocus>
              <RotateCcw className="w-5 h-5" />
              Revanche
            </button>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className="btn-ghost px-3 text-sm" onClick={onUndo}>
                <Undo2 className="w-4 h-4" />
                Ongedaan
              </button>
              <button type="button" className="btn-ghost px-3 text-sm" onClick={onNewPlayers}>
                <Users className="w-4 h-4" />
                Andere spelers
              </button>
            </div>
          </div>

          {night.length > 0 && (
            <div className="mt-8 surface p-4">
              <NightStandings night={night} compact />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function ToepenPage() {
  const [game, setGame] = useState<GameState>(loadGame);
  const [setupMode, setSetupMode] = useState<GameMode>(() => readStorage<GameMode>(MODE_KEY, 'winner'));
  const [night, setNight] = useState<NightEntry[]>(() => readStorage<NightEntry[]>(NIGHT_KEY, []));
  const [confirm, setConfirm] = useState<null | 'reset' | 'clear-night'>(null);

  useEffect(() => writeStorage(STORAGE_KEY, game), [game]);
  useEffect(() => writeStorage(MODE_KEY, setupMode), [setupMode]);
  useEffect(() => writeStorage(NIGHT_KEY, night), [night]);

  const playing = game.phase === 'playing' && game.players.length >= MIN_PLAYERS;
  const alive = game.players.filter((p) => !isOut(p));
  const out = game.players.filter(isOut);

  // Who the game ended for: the last one standing, or whoever went out first
  const ended: Player[] = !playing
    ? []
    : game.mode === 'loser'
      ? out
      : alive.length === 1
        ? alive
        : [];

  /** The night standings including the game that just ended (recorded once you move on) */
  const withResult = (base: NightEntry[]): NightEntry[] => {
    if (ended.length === 0) return base;
    const next = base.map((e) => ({ ...e }));
    const bump = (name: string, key: 'wins' | 'losses') => {
      let entry = next.find((e) => e.name.toLowerCase() === name.toLowerCase());
      if (!entry) {
        entry = { name, wins: 0, losses: 0 };
        next.push(entry);
      }
      entry[key] += 1;
    };
    if (game.mode === 'loser') {
      ended.forEach((p) => bump(p.name, 'losses'));
    } else {
      bump(ended[0].name, 'wins');
    }
    return next;
  };

  /** Apply a change and push the previous state on the undo stack */
  const commit = (next: Partial<Snapshot>) =>
    setGame((g) => ({
      ...g,
      ...next,
      history: [...g.history, { players: g.players, stake: g.stake, round: g.round, dealer: g.dealer }].slice(-UNDO_LIMIT),
    }));

  const start = (names: string[], mode: GameMode = setupMode, firstDealer = 0) => {
    haptics.success();
    const dealer = firstDealer % Math.max(1, names.length);
    setGame({
      phase: 'playing',
      mode,
      players: names.map((name) => ({ id: newId(), name, score: 0 })),
      stake: 1,
      round: 1,
      dealer,
      firstDealer: dealer,
      history: [],
    });
  };

  const addPoints = (id: string) => {
    const player = game.players.find((p) => p.id === id);
    if (!player || isOut(player)) return;
    const score = Math.min(MAX_POINTS, player.score + game.stake);
    if (score >= MAX_POINTS) haptics.error();
    else if (score === P_POINTS) haptics.warning();
    else haptics.select();
    commit({ players: game.players.map((p) => (p.id === id ? { ...p, score } : p)) });
  };

  const subtractPoint = (id: string) => {
    haptics.tap();
    commit({ players: game.players.map((p) => (p.id === id ? { ...p, score: Math.max(0, p.score - 1) } : p)) });
  };

  const toep = () => {
    haptics.warning();
    commit({ stake: Math.min(MAX_STAKE, game.stake + 1) });
  };

  const lowerStake = () => {
    haptics.tap();
    commit({ stake: Math.max(1, game.stake - 1) });
  };

  const nextRound = () => {
    haptics.select();
    commit({ stake: 1, round: game.round + 1, dealer: nextDealer(game.players, game.dealer) });
  };

  const undo = () => {
    setGame((g) => {
      const prev = g.history[g.history.length - 1];
      if (!prev) return g;
      haptics.tap();
      return { ...g, ...prev, history: g.history.slice(0, -1) };
    });
  };

  const recordResult = () => setNight((n) => withResult(n));

  // Same players, same mode; the deal moves one seat on
  const rematch = () => {
    recordResult();
    start(
      game.players.map((p) => p.name),
      game.mode,
      game.firstDealer + 1
    );
  };

  const newPlayers = () => {
    recordResult();
    setSetupMode(game.mode);
    setGame(EMPTY);
  };

  const stopGame = () => {
    setConfirm(null);
    setSetupMode(game.mode);
    setGame(EMPTY);
  };

  // Status line: in "tot 1 verliezer" the interesting bit is who's closest to 15
  const sorted = [...alive].sort((a, b) => a.score - b.score);
  const best = sorted[0];
  const worst = sorted[sorted.length - 1];
  const dealer = game.players[game.dealer] && !isOut(game.players[game.dealer]) ? game.players[game.dealer] : alive[0];

  return (
    <>
      <SEO title="Toepen – BeerMenu" description="Houd de punten van een potje Toepen bij. Met inzet, toepen, deler en een stand van de avond." />
      <PageLayout
        eyebrow="Kaartspel"
        title="Toepen"
        subtitle={game.phase === 'setup' ? 'Houd de stand bij van je potje. Op 14 krijg je een P, op 15 lig je eruit.' : undefined}
        contentWidth="compact"
      >
        {game.phase === 'setup' ? (
          <Setup
            mode={setupMode}
            onModeChange={setSetupMode}
            night={night}
            onClearNight={() => setConfirm('clear-night')}
            onStart={(names) => start(names)}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 px-1">
              <span className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-line/10 text-xs font-medium text-muted">
                {game.mode === 'loser' ? <Skull className="w-3.5 h-3.5" aria-hidden /> : <Crown className="w-3.5 h-3.5" aria-hidden />}
                {game.mode === 'loser' ? 'Tot 1 verliezer' : 'Tot 1 winnaar'}
              </span>
              {alive.length > 1 && (
                <p className="text-sm text-muted text-right truncate">
                  {game.mode === 'loser' && worst && worst.score > 0 ? (
                    <>
                      <span className="text-ember">{worst.name}</span> staat er het slechtst voor
                    </>
                  ) : best ? (
                    <>
                      <span className="text-fg">{best.name}</span> staat er het best voor
                    </>
                  ) : null}
                </p>
              )}
            </div>

            {dealer && (
              <RoundBar
                round={game.round}
                stake={game.stake}
                dealerName={dealer.name}
                onToep={toep}
                onLower={lowerStake}
              />
            )}

            {/* Beer coaster with the tally */}
            <section
              className="relative rounded-[2rem] px-5 pt-6 pb-3 sm:px-8 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.55)] ring-1 ring-black/10"
              style={{
                color: INK,
                backgroundColor: '#e9dcbc',
                backgroundImage:
                  'radial-gradient(circle at 20% 15%, rgba(255,255,255,0.55), transparent 55%), radial-gradient(circle at 85% 90%, rgba(120,90,40,0.18), transparent 60%)',
              }}
              aria-label="Bierviltje met stand"
            >
              <div className="absolute inset-2 rounded-[1.6rem] border-2 border-dashed pointer-events-none" style={{ borderColor: `${INK}22` }} aria-hidden />
              <div className="relative flex items-center justify-between mb-1">
                <h2 className="text-2xl leading-none" style={{ ...HAND, fontWeight: 700 }}>
                  De stand
                </h2>
                <button
                  type="button"
                  onClick={undo}
                  disabled={game.history.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full border-2 text-lg leading-none disabled:opacity-25 active:scale-95 transition-transform"
                  style={{ ...HAND, fontWeight: 700, borderColor: `${INK}55` }}
                >
                  <Undo2 className="w-4 h-4" />
                  Ongedaan
                </button>
              </div>
              <ul className="relative" aria-label="Scorebord">
                {game.players.map((player) => (
                  <PlayerRow
                    key={player.id}
                    player={player}
                    stake={game.stake}
                    dealer={dealer?.id === player.id}
                    onAdd={() => addPoints(player.id)}
                    onSubtract={() => subtractPoint(player.id)}
                  />
                ))}
              </ul>

              <button
                type="button"
                onClick={nextRound}
                className="relative mt-2 mb-2 w-full h-12 inline-flex items-center justify-center gap-2 rounded-full text-2xl leading-none transition-transform active:scale-[0.98]"
                style={{ ...HAND, fontWeight: 700, background: INK, color: '#f7f1e6' }}
              >
                Volgende ronde
                <ChevronRight className="w-5 h-5" aria-hidden />
              </button>
            </section>

            <div className="flex justify-center pt-2">
              <button type="button" className="btn-ghost text-ember" onClick={() => setConfirm('reset')}>
                <RotateCcw className="w-4 h-4" />
                Potje stoppen
              </button>
            </div>
          </div>
        )}
      </PageLayout>

      {createPortal(
        <>
          <ConfirmSheet
            open={confirm === 'reset'}
            title="Potje stoppen?"
            body="De huidige stand gaat verloren en telt niet mee voor de avond. Je spelers blijven bewaard."
            confirmLabel="Stoppen"
            onConfirm={stopGame}
            onCancel={() => setConfirm(null)}
          />
          <ConfirmSheet
            open={confirm === 'clear-night'}
            title="Avondstand wissen?"
            body="Alle gewonnen en verloren potjes van vanavond worden op nul gezet."
            confirmLabel="Wissen"
            onConfirm={() => {
              setNight([]);
              setConfirm(null);
            }}
            onCancel={() => setConfirm(null)}
          />

          {ended.length > 0 && (
            <EndOverlay
              mode={game.mode}
              players={ended}
              night={withResult(night)}
              onRematch={rematch}
              onNewPlayers={newPlayers}
              onUndo={undo}
            />
          )}
        </>,
        document.body
      )}
    </>
  );
}
