import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Heart, Minus, Plus, Undo2, RotateCcw, UserPlus, X, Play, Crown, Skull, Users, Moon, Check, PenLine, Target } from 'lucide-react';
import PageLayout from '../components/PageLayout';
import BottleCap from '../components/BottleCap';
import SEO from '../components/SEO';
import Bubbles from '../components/Bubbles';
import Sheet from '../components/Sheet';
import { ConfirmSheet, DealerTag, GameSwitch, NightStandings } from '../components/GameKit';
import type { NightEntry } from '../components/GameKit';
import { haptics } from '../utils/haptic';
import { stagger } from '../lib/stagger';
import { HAND, INK, INK_RED, plural, rememberGame } from '../lib/games';
import { useWakeLock } from '../lib/useWakeLock';

/*
 * Hartenjagen (Heart Hunter) scoreboard, 32 cards.
 * A round has 8 hearts (1 point each) and the queen of spades (8 points): 16 points in total.
 *
 * Phase 1: points are bad. They add up until one player reaches the limit (50).
 * Phase 2: everybody counts back down from their own score; what you take in a round is deducted.
 *          You have to land exactly on 0. Going below 0 bounces you back up
 *          (4 to go, you take 10: 4 − 10 = −6, so you are back at 6).
 * Winning: "first to 0" ends the game when someone lands on 0;
 *          "last to 0" plays on until only one player is not at 0 yet, and that one loses.
 * All points ("moon"): in phase 1 everybody else gets 16, in phase 2 the shooter deducts 16.
 */

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 6;
const HEARTS = 8;
const QUEEN = 8;
const ALL = HEARTS + QUEEN;
const LIMITS = [50, 75, 100] as const;
const STORAGE_KEY = 'harten:game:v2';
const NAMES_KEY = 'harten:names:v1';
const TOEPEN_NAMES_KEY = 'toepen:names:v1';
const NIGHT_KEY = 'harten:night:v1';
const GREEN = '#3f6e12';

type Mode = 'first' | 'last';

const MODES: { id: Mode; label: string; hint: string; icon: typeof Crown }[] = [
  { id: 'first', label: 'Eerste op 0', hint: 'Wie als eerste precies op 0 komt, wint.', icon: Crown },
  { id: 'last', label: 'Laatste op 0', hint: 'Doorspelen tot er nog één niet op 0 staat. Die verliest.', icon: Skull },
];

interface Player {
  id: string;
  name: string;
}

interface Round {
  /** Points each player took this round (phase 2: deducted; all points: see `moon`) */
  points: number[];
  /** Index of the player who got the queen of spades (normal rounds) */
  queen: number | null;
  /** Index of the player who took all points */
  moon: number | null;
}

interface GameState {
  phase: 'setup' | 'playing';
  players: Player[];
  rounds: Round[];
  limit: number;
  mode: Mode;
  /** The rounds as they were before the last correction, so it can be undone */
  beforeEdit?: Round[];
}

const EMPTY: GameState = { phase: 'setup', players: [], rounds: [], limit: 50, mode: 'first' };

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
    // storage unavailable: the game still works for this session
  }
}

function loadGame(): GameState {
  const saved = readStorage<Partial<GameState>>(STORAGE_KEY, EMPTY);
  const players = Array.isArray(saved.players) ? saved.players : [];
  return {
    phase: saved.phase === 'playing' && players.length >= MIN_PLAYERS ? 'playing' : 'setup',
    players,
    rounds: Array.isArray(saved.rounds) ? saved.rounds : [],
    limit: typeof saved.limit === 'number' ? saved.limit : 50,
    mode: saved.mode === 'last' ? 'last' : 'first',
    beforeEdit: Array.isArray(saved.beforeEdit) ? saved.beforeEdit : undefined,
  };
}

const newId = () => Math.random().toString(36).slice(2, 10);

/* ------------------------------------------------------------------ */
/* Game rules                                                          */

/** Phase 2: deduct points; going below 0 bounces back up */
function deduct(score: number, points: number): { next: number; bounced: boolean } {
  const raw = score - points;
  return raw < 0 ? { next: -raw, bounced: true } : { next: raw, bounced: false };
}

/** Points of a round; "all points" depends on the phase, which can shift when an earlier round is corrected */
function pointsOf(round: Round, count: number, phase: 1 | 2): number[] {
  return Array.from({ length: count }, (_, i) => {
    if (round.moon === null) return round.points[i] ?? 0;
    return (round.moon === i) === (phase === 2) ? ALL : 0;
  });
}

interface RoundOutcome {
  phase: 1 | 2;
  points: number[];
  after: number[];
  bounced: boolean[];
}

interface Sim {
  scores: number[];
  phase: 1 | 2;
  /** Scores at the start of phase 2 */
  start: number[];
  /** Round number (1-based) in which each player landed on 0, or null */
  done: (number | null)[];
  /** Index (0-based) of the round after which phase 2 began */
  flipAfter: number | null;
  outcomes: RoundOutcome[];
}

/** Replays every round from the start, so undo is simply dropping the last round */
function simulate(count: number, rounds: Round[], limit: number): Sim {
  let scores = Array<number>(count).fill(0);
  let phase: 1 | 2 = 1;
  let start = Array<number>(count).fill(0);
  let flipAfter: number | null = null;
  const done = Array<number | null>(count).fill(null);
  const outcomes: RoundOutcome[] = [];

  rounds.forEach((round, r) => {
    const points = pointsOf(round, count, phase);
    if (phase === 1) {
      scores = scores.map((s, i) => s + points[i]);
      outcomes.push({ phase: 1, points, after: [...scores], bounced: Array<boolean>(count).fill(false) });
      if (Math.max(...scores) >= limit) {
        phase = 2;
        flipAfter = r;
        start = [...scores];
        scores.forEach((s, i) => {
          if (s === 0) done[i] = r + 1;
        });
      }
      return;
    }
    const bounced = Array<boolean>(count).fill(false);
    scores = scores.map((s, i) => {
      if (done[i] !== null) return 0;
      const result = deduct(s, points[i]);
      bounced[i] = result.bounced;
      if (result.next === 0) done[i] = r + 1;
      return result.next;
    });
    outcomes.push({ phase: 2, points, after: [...scores], bounced });
  });

  return { scores, phase, start, done, flipAfter, outcomes };
}

interface Ending {
  winners: number[];
  losers: number[];
}

function endingOf(sim: Sim, mode: Mode): Ending | null {
  if (sim.phase !== 2) return null;
  const finished = sim.done.flatMap((d, i) => (d !== null ? [i] : []));
  const remaining = sim.done.flatMap((d, i) => (d === null ? [i] : []));
  if (finished.length === 0) return null;

  const rounds = finished.map((i) => sim.done[i] as number);
  const first = Math.min(...rounds);
  const last = Math.max(...rounds);
  const winners = finished.filter((i) => sim.done[i] === first);

  if (mode === 'first') return { winners, losers: [] };
  if (remaining.length > 1) return null;
  const losers = remaining.length === 1 ? remaining : finished.filter((i) => sim.done[i] === last);
  return { winners, losers: losers.filter((i) => !winners.includes(i)) };
}

/* ------------------------------------------------------------------ */

function Setup({
  limit,
  mode,
  night,
  onLimit,
  onMode,
  onClearNight,
  onStart,
}: {
  limit: number;
  mode: Mode;
  night: NightEntry[];
  onLimit: (limit: number) => void;
  onMode: (mode: Mode) => void;
  onClearNight: () => void;
  onStart: (names: string[]) => void;
}) {
  // Same friends as at the Toepen table, unless this game has its own list already
  const [names, setNames] = useState<string[]>(() => {
    const own = readStorage<string[]>(NAMES_KEY, []);
    return (own.length ? own : readStorage<string[]>(TOEPEN_NAMES_KEY, [])).slice(0, MAX_PLAYERS);
  });
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = draft.trim();
  const duplicate = names.some((n) => n.toLowerCase() === trimmed.toLowerCase());
  const full = names.length >= MAX_PLAYERS;
  const missing = MIN_PLAYERS - names.length;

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
                  onMode(id);
                }}
                className={`text-left rounded-2xl border p-4 transition-[border-color,background-color,transform] duration-200 active:scale-[0.98] ${
                  active ? 'border-gold bg-gold/10 shadow-[0_8px_24px_-12px_rgb(var(--gold)/0.6)]' : 'border-line/10 bg-surface hover:border-line/25'
                }`}
              >
                <span className={`grid place-items-center w-9 h-9 rounded-full mb-3 ${active ? 'bg-gold text-on-gold' : 'bg-line/10 text-muted'}`}>
                  <Icon className="w-5 h-5" aria-hidden />
                </span>
                <span className="block font-semibold leading-tight">{label}</span>
                <span className="block mt-1 text-xs text-muted leading-snug">{hint}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="stat-label mb-3 px-1">Fase 1 duurt tot…</p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Grens van fase 1">
          {LIMITS.map((value) => {
            const active = limit === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  haptics.tap();
                  onLimit(value);
                }}
                className={`h-14 rounded-2xl border font-display italic font-extrabold text-2xl tabular transition-[border-color,background-color,transform] duration-200 active:scale-[0.97] ${
                  active ? 'border-gold bg-gold/10 text-fg shadow-[0_8px_24px_-12px_rgb(var(--gold)/0.6)]' : 'border-line/10 bg-surface text-muted hover:border-line/25'
                }`}
              >
                {value}
              </button>
            );
          })}
        </div>
        <p className="mt-2 px-1 text-sm text-muted">Zodra iemand dit aantal punten haalt, gaat iedereen terug naar 0.</p>
      </div>

      <form onSubmit={add} className="surface p-4 sm:p-5">
        <label htmlFor="harten-name" className="stat-label block mb-3">
          Wie doen er mee?
        </label>
        <div className="flex gap-2">
          <input
            ref={inputRef}
            id="harten-name"
            className="field text-lg"
            placeholder="Naam van speler"
            value={draft}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            onChange={(e) => setDraft(e.target.value)}
            disabled={full}
            aria-describedby="harten-hint"
          />
          <button type="submit" className="btn-primary px-4 shrink-0" disabled={!trimmed || duplicate || full} aria-label="Speler toevoegen">
            <UserPlus className="w-5 h-5" />
          </button>
        </div>
        <p id="harten-hint" className={`mt-2 text-sm ${duplicate && trimmed ? 'text-ember' : 'text-muted'}`}>
          {duplicate && trimmed
            ? 'Die naam staat er al tussen.'
            : full
              ? `Maximaal ${MAX_PLAYERS} spelers.`
              : `${MIN_PLAYERS} tot ${MAX_PLAYERS} spelers. Tik op een naam om een plek op te schuiven.`}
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
        <ul className="space-y-3 text-sm text-muted">
          <li className="flex gap-3">
            <Heart className="w-4 h-4 mt-0.5 shrink-0 text-ember" aria-hidden />
            <span>
              Elke hart is 1 punt, de schoppenvrouw is {QUEEN}. Samen {ALL} per ronde.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="grid place-items-center w-5 h-5 mt-0.5 shrink-0 rounded-full bg-line/10 text-[11px] font-semibold text-fg">1</span>
            <span>
              <strong className="text-fg font-medium">Fase 1:</strong> punten zijn slecht. Ze tellen op tot iemand {limit} haalt.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="grid place-items-center w-5 h-5 mt-0.5 shrink-0 rounded-full bg-gold text-on-gold text-[11px] font-semibold">2</span>
            <span>
              <strong className="text-fg font-medium">Fase 2:</strong> terug naar 0. Wat je binnenhaalt gaat van je score af, en je moet precies op 0
              uitkomen. Kom je eronder, dan kaats je terug: heb je er nog 4 over en haal je 10 binnen, dan sta je op 6.
            </span>
          </li>
          <li className="flex gap-3">
            <Moon className="w-4 h-4 mt-0.5 shrink-0 text-gold" aria-hidden />
            <span>
              Alle punten gehaald: in fase 1 krijgt iedereen behalve jij {ALL}, in fase 2 gaan er {ALL} van je af.
            </span>
          </li>
          <li className="flex gap-3">
            <Target className="w-4 h-4 mt-0.5 shrink-0 text-hop" aria-hidden />
            <span>
              {mode === 'first'
                ? 'Wie als eerste op 0 staat, heeft gewonnen.'
                : 'Wie op 0 staat is klaar. De laatste die nog niet op 0 staat, geeft een rondje.'}
            </span>
          </li>
        </ul>
      </div>

      <div className="sticky md:static bottom-[calc(6rem+env(safe-area-inset-bottom))] z-10 rounded-full bg-bg">
        <button
          type="button"
          className="btn-primary w-full h-14 text-lg"
          disabled={missing > 0}
          onClick={() => {
            writeStorage(NAMES_KEY, names);
            onStart(names);
          }}
        >
          <Play className="w-5 h-5" />
          {missing > 0 ? `Nog ${plural(missing, 'speler', 'spelers')} nodig` : 'Start potje'}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

/** Notes one round: how many hearts each player took, who got the queen, or who took all points */
function RoundSheet({
  open,
  players,
  sim,
  round,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  players: Player[];
  sim: Sim;
  round: number;
  /** Set when correcting a round that was already written down */
  initial?: Round;
  onClose: () => void;
  onSave: (round: Round) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={initial ? `Ronde ${round} aanpassen` : `Ronde ${round}`}>
      {/* The form is mounted only while open, so every round starts with a clean slate */}
      <RoundForm key={round} players={players} sim={sim} initial={initial} onSave={onSave} />
    </Sheet>
  );
}

function RoundForm({
  players,
  sim,
  initial,
  onSave,
}: {
  players: Player[];
  /** The standings just before this round */
  sim: Sim;
  initial?: Round;
  onSave: (round: Round) => void;
}) {
  const phase2 = sim.phase === 2;
  const [tab, setTab] = useState<'normal' | 'moon'>(initial && initial.moon !== null ? 'moon' : 'normal');
  const [hearts, setHearts] = useState<number[]>(() =>
    players.map((_, i) => (initial && initial.moon === null ? initial.points[i] - (initial.queen === i ? QUEEN : 0) : 0))
  );
  const [queen, setQueen] = useState<number | null>(initial?.queen ?? null);
  const [moon, setMoon] = useState<number | null>(initial?.moon ?? null);

  const given = hearts.reduce((a, b) => a + b, 0);
  const left = HEARTS - given;

  const setHeart = (i: number, delta: number) => {
    haptics.tap();
    setHearts((prev) => prev.map((h, idx) => (idx === i ? Math.max(0, Math.min(h + delta, h + (delta > 0 ? left : 0))) : h)));
  };

  const giveRest = (i: number) => {
    haptics.select();
    setHearts((prev) => prev.map((h, idx) => (idx === i ? h + left : h)));
  };

  const pointsFor = (i: number) => hearts[i] + (queen === i ? QUEEN : 0);

  /** What this player's score would become with `points` */
  const preview = (i: number, points: number): string => {
    const score = sim.scores[i];
    if (!phase2) return points > 0 ? `+${points}` : '0';
    if (sim.done[i] !== null) return 'al op 0';
    if (points === 0) return `blijft ${score}`;
    const { next, bounced } = deduct(score, points);
    if (next === 0) return 'op 0!';
    return `${score} → ${next}${bounced ? ' (terug)' : ''}`;
  };

  const normalReady = left === 0 && queen !== null;
  const ready = tab === 'normal' ? normalReady : moon !== null;
  const hint =
    tab === 'normal'
      ? left > 0
        ? `Nog ${plural(left, 'hart', 'harten')} verdelen`
        : queen === null
          ? 'Wie kreeg de schoppenvrouw?'
          : `Klopt: ${ALL} punten verdeeld`
      : moon === null
        ? 'Wie had alles?'
        : phase2
          ? `${players[moon].name}: ${preview(moon, ALL)}`
          : `Alle anderen krijgen +${ALL}`;

  const save = () => {
    if (!ready) return;
    if (tab === 'normal') {
      onSave({ points: players.map((_, i) => pointsFor(i)), queen, moon: null });
    } else if (moon !== null) {
      const round: Round = { points: [], queen: null, moon };
      onSave({ ...round, points: pointsOf(round, players.length, sim.phase) });
    }
  };

  return (
    <div className="space-y-4">
      {phase2 && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Target className="w-4 h-4 shrink-0 text-gold" aria-hidden />
          Fase 2: wat je binnenhaalt gaat van je score af.
        </p>
      )}

      <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-line/5 border border-line/10" role="tablist" aria-label="Soort ronde">
        {(
          [
            ['normal', 'Normaal', Heart],
            ['moon', 'Alle punten', Moon],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              haptics.tap();
              setTab(id);
            }}
            className={`inline-flex items-center justify-center gap-2 h-10 rounded-full text-sm font-medium transition-colors ${tab === id ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
          >
            <Icon className="w-4 h-4" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      {tab === 'normal' ? (
        <>
          <ul className="space-y-2" aria-label="Harten per speler">
            {players.map((player, i) => {
              const points = pointsFor(i);
              const text = preview(i, points);
              const lands = phase2 && text === 'op 0!';
              return (
                <li key={player.id} className="flex items-center gap-3 rounded-2xl border border-line/10 bg-surface-2/50 pl-4 pr-2 py-2">
                  {/* Tapping the name hands over every heart that is left */}
                  <button
                    type="button"
                    onClick={() => giveRest(i)}
                    disabled={left === 0}
                    className="min-w-0 flex-1 min-h-11 text-left active:opacity-60"
                    aria-label={`Resterende harten naar ${player.name}`}
                  >
                    <span className="block font-medium truncate">{player.name}</span>
                    <span className="block text-xs tabular truncate">
                      <span className={lands ? 'text-hop font-medium' : 'text-muted'}>{text}</span>
                      {left > 0 && <span className="text-gold"> · {left === HEARTS ? 'alle 8' : `rest (${left})`}</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeart(i, -1)}
                    disabled={hearts[i] === 0}
                    className="grid place-items-center w-11 h-11 rounded-full border border-line/15 disabled:opacity-25 active:scale-90 transition-transform"
                    aria-label={`Eén hart minder voor ${player.name}`}
                  >
                    <Minus className="w-5 h-5" />
                  </button>
                  <span className="inline-flex items-center justify-center gap-1 w-14 text-center tabular text-xl font-medium" aria-label={`${hearts[i]} harten`}>
                    <Heart className="w-4 h-4 text-ember fill-ember" aria-hidden />
                    {hearts[i]}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHeart(i, 1)}
                    disabled={left === 0}
                    className="grid place-items-center w-11 h-11 rounded-full bg-ember text-white disabled:opacity-25 active:scale-90 transition-transform"
                    aria-label={`Eén hart meer voor ${player.name}`}
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                </li>
              );
            })}
          </ul>

          <div>
            <p className="stat-label mb-2">Schoppenvrouw · {QUEEN} punten</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Wie kreeg de schoppenvrouw?">
              {players.map((player, i) => (
                <button
                  key={player.id}
                  type="button"
                  role="radio"
                  aria-checked={queen === i}
                  onClick={() => {
                    haptics.select();
                    setQueen(queen === i ? null : i);
                  }}
                  className={`chip ${queen === i ? 'chip-active' : ''}`}
                >
                  {player.name}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div>
          <p className="text-sm text-muted mb-3">
            {phase2
              ? `Wie alle harten en de schoppenvrouw haalt, haalt ${ALL} punten van de eigen score af.`
              : `Wie alle harten en de schoppenvrouw haalt, laat de anderen ${ALL} punten pakken.`}
          </p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Wie haalde alle punten?">
            {players.map((player, i) => (
              <button
                key={player.id}
                type="button"
                role="radio"
                aria-checked={moon === i}
                onClick={() => {
                  haptics.select();
                  setMoon(moon === i ? null : i);
                }}
                className={`chip ${moon === i ? 'chip-active' : ''}`}
              >
                <Moon className="w-4 h-4" aria-hidden />
                {player.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sticky -bottom-5 -mx-5 -mb-5 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-surface border-t border-line/10">
        <p className={`text-sm mb-2 text-center ${ready ? 'text-hop' : 'text-muted'}`} aria-live="polite">
          {ready && <Check className="inline w-4 h-4 mr-1 -mt-0.5" aria-hidden />}
          {hint}
        </p>
        <button type="button" className="btn-primary w-full h-12" disabled={!ready} onClick={save}>
          <PenLine className="w-5 h-5" aria-hidden />
          {initial ? 'Ronde aanpassen' : 'Ronde opschrijven'}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function EndOverlay({
  players,
  sim,
  ending,
  night,
  onRematch,
  onNewPlayers,
  onUndo,
}: {
  players: Player[];
  sim: Sim;
  ending: Ending;
  night: NightEntry[];
  onRematch: () => void;
  onNewPlayers: () => void;
  onUndo: () => void;
}) {
  const { winners, losers } = ending;
  const join = (idx: number[]) => {
    const names = idx.map((i) => players[i].name);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0];
  };
  const title = join(winners);
  const winRound = sim.done[winners[0]] as number;
  // Finished players by the round they landed on 0, then the rest by how far they still have to go
  const order = players
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (sim.done[a.i] ?? Infinity) - (sim.done[b.i] ?? Infinity) || sim.scores[a.i] - sim.scores[b.i]);

  return (
    <div
      className="enter-fade fixed inset-0 z-[70] overflow-y-auto bg-bg/95 backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="harten-end-title"
    >
      <Bubbles count={24} duration={4} />
      <div className="relative min-h-full grid place-items-center p-6 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="w-full max-w-sm text-center">
          <div className="result-pop mx-auto mb-6 w-28 h-28" style={stagger(2)}>
            <BottleCap className="w-28 h-28">
              <Crown className="w-10 h-10" />
            </BottleCap>
          </div>
          <p className="eyebrow mb-2">{winners.length > 1 ? 'Winnaars van het potje' : 'Winnaar van het potje'}</p>
          <h2
            id="harten-end-title"
            className={`enter-up font-display italic font-extrabold leading-none mb-3 break-words ${title.length > 14 ? 'text-5xl' : 'text-6xl'}`}
            style={stagger(8)}
          >
            {title}
          </h2>
          <p className="text-muted mb-5">
            Precies op <span className="text-fg tabular">0</span> in ronde <span className="text-fg tabular">{winRound}</span>. Proost!
          </p>

          {losers.length > 0 ? (
            <p className="enter-fade inline-flex items-center gap-2 rounded-full border border-ember/40 bg-ember/10 text-ember px-4 py-2 text-sm mb-8" style={stagger(12)}>
              <Skull className="w-4 h-4 shrink-0" aria-hidden />
              <span>
                <strong className="font-semibold">{join(losers)}</strong> geeft een rondje
              </span>
            </p>
          ) : (
            <div className="mb-3" />
          )}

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

          <ol className="mt-8 surface p-4 text-left divide-y divide-line/10" aria-label="Eindstand">
            {order.map(({ p, i }, rank) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <span className="w-5 text-sm tabular text-muted">{rank + 1}</span>
                <span className="flex-1 min-w-0 truncate font-medium">{p.name}</span>
                {sim.done[i] !== null ? (
                  <span className="inline-flex items-center gap-1 text-sm text-hop tabular">
                    <Check className="w-4 h-4" aria-hidden />
                    ronde {sim.done[i]}
                  </span>
                ) : (
                  <span className={`tabular ${losers.includes(i) ? 'text-ember' : ''}`}>nog {sim.scores[i]}</span>
                )}
              </li>
            ))}
          </ol>

          {night.length > 0 && (
            <div className="mt-4 surface p-4">
              <NightStandings night={night} compact />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export default function HartenjagenPage() {
  const [game, setGame] = useState<GameState>(loadGame);
  const [night, setNight] = useState<NightEntry[]>(() => readStorage<NightEntry[]>(NIGHT_KEY, []));
  const [setupLimit, setSetupLimit] = useState(() => loadGame().limit);
  const [setupMode, setSetupMode] = useState<Mode>(() => loadGame().mode);
  const [sheetOpen, setSheetOpen] = useState(false);
  /** Index of the round being corrected; null for a new round */
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<null | 'reset' | 'clear-night'>(null);

  useEffect(() => rememberGame('/hartenjagen'), []);
  useEffect(() => writeStorage(STORAGE_KEY, game), [game]);
  useEffect(() => writeStorage(NIGHT_KEY, night), [night]);

  const playing = game.phase === 'playing' && game.players.length >= MIN_PLAYERS;
  useWakeLock(playing);
  const sim = simulate(game.players.length, game.rounds, game.limit);
  const ending = playing ? endingOf(sim, game.mode) : null;
  const phase2 = sim.phase === 2;
  // The deal moves one seat on every round, starting with the first player in the list
  const dealer = game.players.length ? game.rounds.length % game.players.length : 0;

  const withResult = (base: NightEntry[]): NightEntry[] => {
    if (!ending) return base;
    const next = base.map((e) => ({ ...e }));
    const bump = (name: string, key: 'wins' | 'losses') => {
      let entry = next.find((e) => e.name.toLowerCase() === name.toLowerCase());
      if (!entry) {
        entry = { name, wins: 0, losses: 0 };
        next.push(entry);
      }
      entry[key] += 1;
    };
    ending.winners.forEach((i) => bump(game.players[i].name, 'wins'));
    ending.losers.forEach((i) => bump(game.players[i].name, 'losses'));
    return next;
  };

  const start = (names: string[]) => {
    haptics.success();
    setGame({
      phase: 'playing',
      players: names.map((name) => ({ id: newId(), name })),
      rounds: [],
      limit: setupLimit,
      mode: setupMode,
    });
  };

  const openSheet = (index: number | null) => {
    haptics.select();
    setEditing(index);
    setSheetOpen(true);
  };

  const saveRound = (round: Round) => {
    const rounds = editing === null ? [...game.rounds, round] : game.rounds.map((r, i) => (i === editing ? round : r));
    const after = simulate(game.players.length, rounds, game.limit);
    const result = endingOf(after, game.mode);
    const flipped = after.phase === 2 && sim.phase === 1;
    const landed = after.done.some((d, i) => d !== null && sim.done[i] === null);
    if (result) haptics.error();
    else if (flipped || landed) haptics.warning();
    else haptics.success();
    setGame((g) => ({ ...g, rounds, beforeEdit: editing === null ? undefined : g.rounds }));
    setSheetOpen(false);
  };

  /** Takes back the last correction, or else the last round */
  const undoRound = () => {
    haptics.tap();
    setGame((g) => ({ ...g, rounds: g.beforeEdit ?? g.rounds.slice(0, -1), beforeEdit: undefined }));
  };

  const recordResult = () => setNight((n) => withResult(n));

  const rematch = () => {
    recordResult();
    // Same table, the seating rotates one place
    const names = game.players.map((p) => p.name);
    start([...names.slice(1), names[0]]);
  };

  const resetToSetup = () => setGame({ ...EMPTY, limit: game.limit, mode: game.mode });

  const newPlayers = () => {
    recordResult();
    resetToSetup();
  };

  const stopGame = () => {
    setConfirm(null);
    resetToSetup();
  };

  return (
    <>
      <SEO title="Hartenjagen – BeerMenu" description="Houd de punten van een potje Hartenjagen bij: eerst punten verzamelen, daarna precies terug naar 0." />
      <PageLayout
        eyebrow="Kaartspel"
        title="Hartenjagen"
        subtitle={!playing ? 'Eerst punten verzamelen, dan precies terug naar 0. Schrijf per ronde de harten en de schoppenvrouw op.' : undefined}
        contentWidth="compact"
        hideHeader={playing}
      >
        <GameSwitch current="/hartenjagen" />
        {!playing ? (
          <Setup
            limit={setupLimit}
            mode={setupMode}
            night={night}
            onLimit={setSetupLimit}
            onMode={setSetupMode}
            onClearNight={() => setConfirm('clear-night')}
            onStart={start}
          />
        ) : (
          <div className="space-y-4">
            <div
              className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3 border ${
                phase2 ? 'bg-gold/10 border-gold/30' : 'bg-surface border-line/10'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`grid place-items-center w-9 h-9 shrink-0 rounded-full ${phase2 ? 'bg-gold text-on-gold' : 'bg-line/10 text-ember'}`}
                  aria-hidden
                >
                  {phase2 ? <Target className="w-5 h-5" /> : <Heart className="w-5 h-5" />}
                </span>
                <div className="min-w-0">
                  <p className="font-semibold leading-tight">{phase2 ? 'Fase 2: terug naar 0' : `Fase 1: tot ${game.limit} punten`}</p>
                  <p className="text-xs text-muted leading-snug">
                    {phase2 ? 'Nu wil je punten. Precies op 0 uitkomen.' : 'Punten zijn slecht. Zo min mogelijk harten.'}
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <p className="text-sm text-muted">Ronde {game.rounds.length + 1}</p>
                <p className="text-sm font-medium max-w-[7.5rem] truncate">{game.players[dealer]?.name} deelt</p>
              </div>
            </div>

            {/* Paper score card */}
            <section
              className="relative rounded-[2rem] px-5 pt-6 pb-4 sm:px-8 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.55)] ring-1 ring-black/10"
              style={{
                color: INK,
                backgroundColor: '#e9dcbc',
                backgroundImage:
                  'radial-gradient(circle at 20% 15%, rgba(255,255,255,0.55), transparent 55%), radial-gradient(circle at 85% 90%, rgba(120,90,40,0.18), transparent 60%)',
              }}
              aria-label="Scorekaart"
            >
              <div className="absolute inset-2 rounded-[1.6rem] border-2 border-dashed pointer-events-none" style={{ borderColor: `${INK}22` }} aria-hidden />

              <div className="relative flex items-center justify-between mb-2">
                <h2 className="text-2xl leading-none" style={{ ...HAND, fontWeight: 700 }}>
                  De stand
                </h2>
                <button
                  type="button"
                  onClick={undoRound}
                  disabled={game.rounds.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full border-2 text-lg leading-none disabled:opacity-25 active:scale-95 transition-transform"
                  style={{ ...HAND, fontWeight: 700, borderColor: `${INK}55` }}
                >
                  <Undo2 className="w-4 h-4" />
                  {game.beforeEdit ? 'Ongedaan' : 'Ronde terug'}
                </button>
              </div>

              <ul className="relative" aria-label="Totaalstand">
                {game.players.map((player, i) => {
                  const score = sim.scores[i];
                  const finished = sim.done[i] !== null;
                  // Phase 1: how close to the limit (bad). Phase 2: how far you have come back down (good).
                  const ratio = phase2
                    ? sim.start[i] > 0
                      ? Math.max(0, Math.min(1, 1 - score / sim.start[i]))
                      : 1
                    : Math.max(0, Math.min(1, score / game.limit));
                  const danger = !phase2 && score >= game.limit * 0.8;
                  return (
                    <li key={player.id} className="py-2.5 border-b-2 border-dashed last:border-b-0" style={{ borderColor: `${INK}33` }}>
                      <div className="flex items-end gap-3">
                        <span className="min-w-0 flex-1 flex items-center gap-2">
                          <span className="text-3xl leading-[1.3] pr-2 truncate" style={{ ...HAND, fontWeight: 700 }}>
                            {player.name}
                          </span>
                          {i === dealer && <DealerTag />}
                          {finished && (
                            <span
                              className="enter-pop shrink-0 inline-flex items-center gap-1 text-xl leading-none mb-1"
                              style={{ ...HAND, fontWeight: 700, color: GREEN }}
                            >
                              <Check className="w-4 h-4" aria-hidden />
                              op 0!
                            </span>
                          )}
                        </span>
                        <span
                          key={`${score}-${sim.phase}`}
                          className="enter-pop text-4xl leading-none tabular pr-1"
                          style={{ ...HAND, fontWeight: 700, color: danger ? INK_RED : finished ? GREEN : INK }}
                          aria-label={phase2 ? `nog ${score} te gaan` : `${score} punten`}
                        >
                          {score}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 rounded-full overflow-hidden" style={{ background: `${INK}1f` }} aria-hidden>
                        <div
                          className="h-full rounded-full transition-[width] duration-500 ease-out"
                          style={{ width: `${ratio * 100}%`, background: danger ? INK_RED : finished ? GREEN : INK }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>

              {game.rounds.length > 0 && (
                <div className="relative mt-4 pt-3 border-t-2 border-dashed overflow-x-auto no-scrollbar" style={{ borderColor: `${INK}33` }}>
                  <table className="w-full text-center tabular" style={{ ...HAND, fontWeight: 700 }}>
                    <caption className="sr-only">Punten per ronde</caption>
                    <thead>
                      <tr className="text-lg leading-none" style={{ color: `${INK}99` }}>
                        <th scope="col" className="w-8 pb-1 text-left font-bold">
                          #
                        </th>
                        {game.players.map((p) => (
                          <th key={p.id} scope="col" className="pb-1 px-0.5 font-bold max-w-0 truncate" title={p.name}>
                            {p.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="text-2xl leading-[1.5]">
                      {game.rounds.flatMap((round, r) => {
                        const outcome = sim.outcomes[r];
                        const rows = [
                          <tr key={r} onClick={() => openSheet(r)} className="cursor-pointer active:bg-black/5">
                            <th scope="row" className="text-left text-lg font-bold" style={{ color: `${INK}99` }}>
                              {/* The click bubbles up to the row; the button is there for keyboard and screen reader */}
                              <button type="button" className="h-11 w-full text-left" aria-label={`Ronde ${r + 1} aanpassen`}>
                                {r + 1}
                              </button>
                            </th>
                            {outcome.points.map((pts, i) => {
                              const queen = round.queen === i;
                              const moon = round.moon === i;
                              const landed = outcome.phase === 2 && sim.done[i] === r + 1;
                              return (
                                <td key={i} style={{ color: landed ? GREEN : queen ? INK_RED : undefined }}>
                                  {moon && <Moon className="inline w-3.5 h-3.5 mr-0.5 -mt-1" aria-label="Alle punten" />}
                                  {outcome.phase === 2 && pts > 0 ? `−${pts}` : pts}
                                  {landed && <Check className="inline w-4 h-4 ml-0.5 -mt-1" aria-label="op 0" />}
                                </td>
                              );
                            })}
                          </tr>,
                        ];
                        if (sim.flipAfter === r) {
                          rows.push(
                            <tr key={`flip-${r}`}>
                              <td colSpan={game.players.length + 1} className="py-1 text-lg leading-none" style={{ color: INK_RED }}>
                                <span
                                  className="inline-flex items-center gap-1.5 border-t-2 border-dashed pt-1.5 w-full justify-center"
                                  style={{ borderColor: `${INK}33` }}
                                >
                                  <Target className="w-4 h-4" aria-hidden />
                                  fase 2: terug naar 0
                                </span>
                              </td>
                            </tr>
                          );
                        }
                        return rows;
                      })}
                    </tbody>
                  </table>
                  <p className="mt-1 text-center text-lg leading-tight" style={{ ...HAND, color: `${INK}b3` }}>
                    Foutje? Tik op een ronde om hem aan te passen.
                  </p>
                </div>
              )}
            </section>

            <div className="sticky bottom-[calc(6rem+env(safe-area-inset-bottom))] z-10 rounded-full bg-bg">
              <button
                type="button"
                className="btn-primary w-full h-14 text-lg"
                onClick={() => openSheet(null)}
              >
                <PenLine className="w-5 h-5" />
                Ronde noteren
              </button>
            </div>

            <div className="flex justify-center pt-2">
              <button type="button" className="btn-ghost text-ember" onClick={() => setConfirm('reset')}>
                <RotateCcw className="w-4 h-4" />
                Potje stoppen
              </button>
            </div>
          </div>
        )}
      </PageLayout>

      {playing && (
        <RoundSheet
          open={sheetOpen && !ending}
          players={game.players}
          sim={editing === null ? sim : simulate(game.players.length, game.rounds.slice(0, editing), game.limit)}
          round={(editing ?? game.rounds.length) + 1}
          initial={editing === null ? undefined : game.rounds[editing]}
          onClose={() => setSheetOpen(false)}
          onSave={saveRound}
        />
      )}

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

          {ending && (
            <EndOverlay
              players={game.players}
              sim={sim}
              ending={ending}
              night={withResult(night)}
              onRematch={rematch}
              onNewPlayers={newPlayers}
              onUndo={undoRound}
            />
          )}
        </>,
        document.body
      )}
    </>
  );
}
