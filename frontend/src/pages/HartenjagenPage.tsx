import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Heart, Minus, Plus, Undo2, RotateCcw, UserPlus, X, Play, Crown, Skull, Users, Moon, Check, PenLine } from 'lucide-react';
import PageLayout from '../components/PageLayout';
import BottleCap from '../components/BottleCap';
import SEO from '../components/SEO';
import Bubbles from '../components/Bubbles';
import Sheet from '../components/Sheet';
import { ConfirmSheet, GameSwitch, NightStandings } from '../components/GameKit';
import type { NightEntry } from '../components/GameKit';
import { haptics } from '../utils/haptic';
import { stagger } from '../lib/stagger';
import { HAND, INK, INK_RED, plural, rememberGame } from '../lib/games';

/*
 * Hartenjagen (Hearts) scoreboard.
 * Every round has 13 hearts (1 point each) and the queen of spades (13 points): 26 points in total.
 * Whoever takes all of them "shoots the moon": the others get 26 points (or the shooter gets −26).
 * The game ends when someone reaches the limit; the lowest score wins, the highest score loses.
 */

const MIN_PLAYERS = 3;
const MAX_PLAYERS = 6;
const HEARTS = 13;
const QUEEN = 13;
const ALL = HEARTS + QUEEN;
const LIMITS = [50, 100, 150] as const;
const STORAGE_KEY = 'harten:game:v1';
const NAMES_KEY = 'harten:names:v1';
const TOEPEN_NAMES_KEY = 'toepen:names:v1';
const NIGHT_KEY = 'harten:night:v1';

type MoonRule = 'others' | 'self';

interface Player {
  id: string;
  name: string;
}

interface Round {
  /** Points this round, in player order */
  points: number[];
  /** Index of the player who got the queen of spades (normal rounds) */
  queen: number | null;
  /** Index of the player who shot the moon */
  moon: number | null;
}

interface GameState {
  phase: 'setup' | 'playing';
  players: Player[];
  rounds: Round[];
  limit: number;
  moonRule: MoonRule;
}

const EMPTY: GameState = { phase: 'setup', players: [], rounds: [], limit: 100, moonRule: 'others' };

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
    limit: typeof saved.limit === 'number' ? saved.limit : 100,
    moonRule: saved.moonRule === 'self' ? 'self' : 'others',
  };
}

const newId = () => Math.random().toString(36).slice(2, 10);

const totalsOf = (players: Player[], rounds: Round[]) =>
  players.map((_, i) => rounds.reduce((sum, r) => sum + (r.points[i] ?? 0), 0));

/* ------------------------------------------------------------------ */

function Setup({
  limit,
  moonRule,
  night,
  onLimit,
  onMoonRule,
  onClearNight,
  onStart,
}: {
  limit: number;
  moonRule: MoonRule;
  night: NightEntry[];
  onLimit: (limit: number) => void;
  onMoonRule: (rule: MoonRule) => void;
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
        <p className="stat-label mb-3 px-1">Tot hoeveel punten?</p>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Eindscore">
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
        <p className="mt-2 px-1 text-sm text-muted">Wie als eerste de grens haalt, beëindigt het potje. Laagste score wint.</p>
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
        <p className="stat-label mb-3">Alle punten gehaald</p>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-line/5 border border-line/10" role="radiogroup" aria-label="Regel bij alle punten">
          {(
            [
              ['others', 'Anderen +26'],
              ['self', 'Zelf −26'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={moonRule === id}
              onClick={() => {
                haptics.tap();
                onMoonRule(id);
              }}
              className={`h-10 rounded-full text-sm font-medium transition-colors ${moonRule === id ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <ul className="mt-4 space-y-2 text-sm text-muted">
          <li className="flex gap-3">
            <Heart className="w-4 h-4 mt-0.5 shrink-0 text-ember" aria-hidden />
            Elke hart is 1 punt, de schoppenvrouw is 13. Samen 26 per ronde.
          </li>
          <li className="flex gap-3">
            <Moon className="w-4 h-4 mt-0.5 shrink-0 text-gold" aria-hidden />
            {moonRule === 'others'
              ? 'Haal je alles, dan krijgt iedereen behalve jij 26 punten.'
              : 'Haal je alles, dan gaan er 26 punten af bij jou.'}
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

/** Notes one round: how many hearts each player took, who got the queen, or who shot the moon */
function RoundSheet({
  open,
  players,
  moonRule,
  round,
  onClose,
  onSave,
}: {
  open: boolean;
  players: Player[];
  moonRule: MoonRule;
  round: number;
  onClose: () => void;
  onSave: (round: Round) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={`Ronde ${round}`}>
      {/* The form is mounted only while open, so every round starts with a clean slate */}
      <RoundForm key={round} players={players} moonRule={moonRule} onSave={onSave} />
    </Sheet>
  );
}

function RoundForm({ players, moonRule, onSave }: { players: Player[]; moonRule: MoonRule; onSave: (round: Round) => void }) {
  const [tab, setTab] = useState<'normal' | 'moon'>('normal');
  const [hearts, setHearts] = useState<number[]>(() => players.map(() => 0));
  const [queen, setQueen] = useState<number | null>(null);
  const [moon, setMoon] = useState<number | null>(null);

  const given = hearts.reduce((a, b) => a + b, 0);
  const left = HEARTS - given;

  const setHeart = (i: number, delta: number) => {
    haptics.tap();
    setHearts((prev) => prev.map((h, idx) => (idx === i ? Math.max(0, Math.min(h + delta, h + (delta > 0 ? left : 0))) : h)));
  };

  const pointsFor = (i: number) => hearts[i] + (queen === i ? QUEEN : 0);

  const normalReady = left === 0 && queen !== null;
  const ready = tab === 'normal' ? normalReady : moon !== null;
  const hint =
    tab === 'normal'
      ? left > 0
        ? `Nog ${plural(left, 'hart', 'harten')} verdelen`
        : queen === null
          ? 'Wie kreeg de schoppenvrouw?'
          : 'Klopt: 26 punten verdeeld'
      : moon === null
        ? 'Wie had alles?'
        : moonRule === 'others'
          ? `Alle anderen krijgen +${ALL}`
          : `${players[moon].name} krijgt −${ALL}`;

  const save = () => {
    if (!ready) return;
    if (tab === 'normal') {
      onSave({ points: players.map((_, i) => pointsFor(i)), queen, moon: null });
    } else if (moon !== null) {
      onSave({
        points: players.map((_, i) => (moonRule === 'others' ? (i === moon ? 0 : ALL) : i === moon ? -ALL : 0)),
        queen: null,
        moon,
      });
    }
  };

  return (
    <div className="space-y-5 pb-2">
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
              return (
                <li key={player.id} className="flex items-center gap-3 rounded-2xl border border-line/10 bg-surface-2/50 pl-4 pr-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium truncate">{player.name}</p>
                    <p className="text-xs text-muted tabular">
                      {points > 0 ? `+${points}` : '0'} {points === 1 ? 'punt' : 'punten'}
                    </p>
                  </div>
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
            <p className="stat-label mb-2 flex items-center gap-2">
              <span aria-hidden className="text-base leading-none">♠</span>
              Schoppenvrouw · {QUEEN} punten
            </p>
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
            {moonRule === 'others'
              ? `Wie alle harten en de schoppenvrouw haalt, laat de anderen ${ALL} punten pakken.`
              : `Wie alle harten en de schoppenvrouw haalt, krijgt ${ALL} punten eraf.`}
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

      <div className="sticky bottom-0 -mx-5 px-5 pt-3 pb-1 bg-surface border-t border-line/10">
        <p className={`text-sm mb-2 text-center ${ready ? 'text-hop' : 'text-muted'}`} aria-live="polite">
          {ready && <Check className="inline w-4 h-4 mr-1 -mt-0.5" aria-hidden />}
          {hint}
        </p>
        <button type="button" className="btn-primary w-full h-12" disabled={!ready} onClick={save}>
          <PenLine className="w-5 h-5" aria-hidden />
          Ronde opschrijven
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function EndOverlay({
  players,
  totals,
  winners,
  losers,
  night,
  onRematch,
  onNewPlayers,
  onUndo,
}: {
  players: Player[];
  totals: number[];
  winners: number[];
  losers: number[];
  night: NightEntry[];
  onRematch: () => void;
  onNewPlayers: () => void;
  onUndo: () => void;
}) {
  const join = (idx: number[]) => {
    const names = idx.map((i) => players[i].name);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0];
  };
  const title = join(winners);
  const order = players.map((p, i) => ({ p, i })).sort((a, b) => totals[a.i] - totals[b.i]);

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
            Met slechts <span className="text-fg tabular">{totals[winners[0]]}</span> {totals[winners[0]] === 1 ? 'punt' : 'punten'}. Proost!
          </p>

          <p className="enter-fade inline-flex items-center gap-2 rounded-full border border-ember/40 bg-ember/10 text-ember px-4 py-2 text-sm mb-8" style={stagger(12)}>
            <Skull className="w-4 h-4 shrink-0" aria-hidden />
            <span>
              <strong className="font-semibold">{join(losers)}</strong> geeft een rondje
            </span>
          </p>

          <div className="grid gap-3">
            <button type="button" className="btn-primary h-14 text-lg" onClick={onRematch} autoFocus>
              <RotateCcw className="w-5 h-5" />
              Revanche
            </button>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" className="btn-ghost px-3 text-sm" onClick={onUndo}>
                <Undo2 className="w-4 h-4" />
                Ronde terug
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
                <span className={`tabular ${losers.includes(i) ? 'text-ember' : ''}`}>{totals[i]}</span>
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
  const [setupMoon, setSetupMoon] = useState<MoonRule>(() => loadGame().moonRule);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | 'reset' | 'clear-night'>(null);

  useEffect(() => rememberGame('/hartenjagen'), []);
  useEffect(() => writeStorage(STORAGE_KEY, game), [game]);
  useEffect(() => writeStorage(NIGHT_KEY, night), [night]);

  const playing = game.phase === 'playing' && game.players.length >= MIN_PLAYERS;
  const totals = totalsOf(game.players, game.rounds);
  const lowest = totals.length ? Math.min(...totals) : 0;
  const highest = totals.length ? Math.max(...totals) : 0;
  const finished = playing && game.rounds.length > 0 && highest >= game.limit;
  const winners = finished ? totals.flatMap((t, i) => (t === lowest ? [i] : [])) : [];
  const losers = finished ? totals.flatMap((t, i) => (t === highest ? [i] : [])) : [];

  const withResult = (base: NightEntry[]): NightEntry[] => {
    if (!finished) return base;
    const next = base.map((e) => ({ ...e }));
    const bump = (name: string, key: 'wins' | 'losses') => {
      let entry = next.find((e) => e.name.toLowerCase() === name.toLowerCase());
      if (!entry) {
        entry = { name, wins: 0, losses: 0 };
        next.push(entry);
      }
      entry[key] += 1;
    };
    winners.forEach((i) => bump(game.players[i].name, 'wins'));
    losers.forEach((i) => bump(game.players[i].name, 'losses'));
    return next;
  };

  const start = (names: string[]) => {
    haptics.success();
    setGame({
      phase: 'playing',
      players: names.map((name) => ({ id: newId(), name })),
      rounds: [],
      limit: setupLimit,
      moonRule: setupMoon,
    });
  };

  const saveRound = (round: Round) => {
    const nextTotals = totalsOf(game.players, [...game.rounds, round]);
    const max = Math.max(...nextTotals);
    if (max >= game.limit) haptics.error();
    else if (max >= game.limit * 0.8) haptics.warning();
    else haptics.success();
    setGame((g) => ({ ...g, rounds: [...g.rounds, round] }));
    setSheetOpen(false);
  };

  const undoRound = () => {
    haptics.tap();
    setGame((g) => ({ ...g, rounds: g.rounds.slice(0, -1) }));
  };

  const recordResult = () => setNight((n) => withResult(n));

  const rematch = () => {
    recordResult();
    // Same table, the seating rotates one place
    const names = game.players.map((p) => p.name);
    const rotated = [...names.slice(1), names[0]];
    start(rotated);
  };

  const newPlayers = () => {
    recordResult();
    setGame({ ...EMPTY, limit: game.limit, moonRule: game.moonRule });
  };

  const stopGame = () => {
    setConfirm(null);
    setGame({ ...EMPTY, limit: game.limit, moonRule: game.moonRule });
  };

  return (
    <>
      <SEO title="Hartenjagen – BeerMenu" description="Houd de punten van een potje Hartenjagen bij: harten, schoppenvrouw en alle punten halen." />
      <PageLayout
        eyebrow="Kaartspel"
        title="Hartenjagen"
        subtitle={game.phase === 'setup' ? 'Schrijf per ronde de harten en de schoppenvrouw op. Laagste score wint.' : undefined}
        contentWidth="compact"
      >
        <GameSwitch current="/hartenjagen" />
        {!playing ? (
          <Setup
            limit={setupLimit}
            moonRule={setupMoon}
            night={night}
            onLimit={setSetupLimit}
            onMoonRule={setSetupMoon}
            onClearNight={() => setConfirm('clear-night')}
            onStart={start}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 px-1">
              <span className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-line/10 text-xs font-medium text-muted">
                <Heart className="w-3.5 h-3.5 text-ember" aria-hidden />
                Tot {game.limit} punten
              </span>
              <p className="text-sm text-muted">Ronde {game.rounds.length + 1}</p>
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
                  Ronde terug
                </button>
              </div>

              <ul className="relative" aria-label="Totaalstand">
                {game.players.map((player, i) => {
                  const total = totals[i];
                  const ratio = Math.max(0, Math.min(1, total / game.limit));
                  const danger = total >= game.limit * 0.8;
                  const leads = game.rounds.length > 0 && total === lowest && lowest !== highest;
                  return (
                    <li key={player.id} className="py-2.5 border-b-2 border-dashed last:border-b-0" style={{ borderColor: `${INK}33` }}>
                      <div className="flex items-end gap-3">
                        <span className="min-w-0 flex-1 flex items-center gap-2">
                          <span className="text-3xl leading-[1.3] pr-2 truncate" style={{ ...HAND, fontWeight: 700 }}>
                            {player.name}
                          </span>
                          {leads && <Crown className="w-4 h-4 shrink-0 mb-1" style={{ color: INK }} aria-label="Staat voorop" />}
                        </span>
                        <span
                          key={total}
                          className="enter-pop text-4xl leading-none tabular pr-1"
                          style={{ ...HAND, fontWeight: 700, color: danger ? INK_RED : INK }}
                          aria-label={`${total} punten`}
                        >
                          {total}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 rounded-full overflow-hidden" style={{ background: `${INK}1f` }} aria-hidden>
                        <div
                          className="h-full rounded-full transition-[width] duration-500 ease-out"
                          style={{ width: `${ratio * 100}%`, background: danger ? INK_RED : INK }}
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
                      {game.rounds.map((round, r) => (
                        <tr key={r}>
                          <th scope="row" className="text-left text-lg font-bold" style={{ color: `${INK}99` }}>
                            {r + 1}
                          </th>
                          {round.points.map((pts, i) => {
                            const queen = round.queen === i;
                            const moon = round.moon === i;
                            return (
                              <td key={i} style={{ color: queen || (pts >= 13 && round.moon === null) ? INK_RED : undefined }}>
                                {moon && <Moon className="inline w-3.5 h-3.5 mr-0.5 -mt-1" aria-label="Alle punten" />}
                                {queen && (
                                  <span aria-label="Schoppenvrouw" className="text-base mr-0.5">
                                    ♠
                                  </span>
                                )}
                                {pts}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="sticky bottom-[calc(6rem+env(safe-area-inset-bottom))] z-10 rounded-full bg-bg">
              <button
                type="button"
                className="btn-primary w-full h-14 text-lg"
                onClick={() => {
                  haptics.select();
                  setSheetOpen(true);
                }}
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
          open={sheetOpen && !finished}
          players={game.players}
          moonRule={game.moonRule}
          round={game.rounds.length + 1}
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

          {finished && (
            <EndOverlay
              players={game.players}
              totals={totals}
              winners={winners}
              losers={losers}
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
