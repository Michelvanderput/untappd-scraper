import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Pencil, Undo2, RotateCcw, Play, Crown, Skull, Users, Beer } from 'lucide-react';
import PageLayout from '../components/PageLayout';
import BottleCap from '../components/BottleCap';
import SEO from '../components/SEO';
import Bubbles from '../components/Bubbles';
import { haptics } from '../utils/haptic';
import { stagger } from '../lib/stagger';
import { ConfirmSheet, GameSwitch, ModePicker, NightStandings, PlayerPicker } from '../components/GameKit';
import { HAND, INK, INK_RED, addResult, joinNames, newId, readStorage, rememberGame, writeStorage } from '../lib/games';
import type { NightEntry } from '../lib/games';
import { useWakeLock } from '../lib/useWakeLock';

/*
 * Toepen scoreboard.
 * Everyone starts at 0. Points are written down as tally marks on a beer coaster.
 * 14 points → "P" next to your name. 15 points → out.
 * Two ways to play: last one standing wins, or the game stops as soon as one player is out (that one lost).
 */

const MAX_POINTS = 15;
const P_POINTS = 14;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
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
}

interface GameState extends Snapshot {
  phase: 'setup' | 'playing';
  mode: GameMode;
  history: Snapshot[];
}

const EMPTY: GameState = { phase: 'setup', mode: 'winner', players: [], history: [] };

/** Older saved games have no mode yet, and may still carry stake/round/dealer from an earlier version */
function loadGame(): GameState {
  const saved = readStorage<Partial<GameState>>(STORAGE_KEY, EMPTY);
  return {
    phase: saved.phase === 'playing' ? 'playing' : 'setup',
    mode: saved.mode === 'loser' ? 'loser' : 'winner',
    players: saved.players ?? [],
    history: (saved.history ?? []).map((h) => ({ players: h.players })),
  };
}

const isOut = (p: Player) => p.score >= MAX_POINTS;
const hasP = (p: Player) => p.score === P_POINTS;

/* ------------------------------------------------------------------ */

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
    <svg viewBox="0 0 46 48" className="w-[31px] h-8 shrink-0" fill="none" aria-hidden>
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
    <span className="flex flex-wrap gap-x-2 gap-y-1 min-h-8 items-center" aria-hidden>
      {groups.length === 0 ? (
        <span className="text-lg opacity-40" style={HAND}>
          nog niks…
        </span>
      ) : (
        groups.map((count, g) => <TallyGroup key={g} count={count} seed={g + 1} red={red} />)
      )}
    </span>
  );
}

function PlayerRow({
  player,
  onAdd,
  onSubtract,
}: {
  player: Player;
  onAdd: () => void;
  onSubtract: () => void;
}) {
  const out = isOut(player);
  const p = hasP(player);

  return (
    <li
      className={`enter-up flex items-center gap-2 border-b-2 border-dashed last:border-b-0 ${out ? 'shake-once' : ''}`}
      style={{ borderColor: `${INK}33` }}
    >
      {/* The whole name + tally area adds a point, so you can hit it without looking */}
      <button
        type="button"
        onClick={onAdd}
        disabled={out}
        className="flex-1 min-w-0 text-left rounded-xl py-2 px-1 -mx-1 active:bg-black/5 disabled:pointer-events-none"
        aria-label={`Punt bijschrijven voor ${player.name}`}
      >
        <span className="flex flex-wrap items-center gap-x-2 min-w-0">
          <span
            className={`text-3xl leading-[1.25] pr-1 [overflow-wrap:anywhere] ${out ? 'line-through decoration-2 opacity-60' : ''}`}
            style={{ ...HAND, fontWeight: 700 }}
          >
            {player.name}
          </span>
          {p && (
            <span
              className="enter-pop shrink-0 grid place-items-center w-7 h-7 rounded-full border-2 text-lg leading-none"
              style={{ ...HAND, fontWeight: 700, color: INK_RED, borderColor: INK_RED }}
              title="P: nog één punt en je ligt eruit"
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
        </span>
        <Tally score={player.score} red={out || p} />
      </button>
      <span
        key={player.score}
        className="enter-pop w-10 shrink-0 text-right text-4xl leading-none tabular pr-1"
        style={{ ...HAND, fontWeight: 700, color: p || out ? INK_RED : INK }}
        role="status"
        aria-label={`${player.name}: ${player.score} punten${p ? ', nog één punt' : ''}`}
      >
        {player.score}
      </span>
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
        className="grid place-items-center w-11 h-11 shrink-0 rounded-full transition-transform duration-150 enabled:active:scale-90 enabled:active:-rotate-6 disabled:opacity-25"
        style={{ background: INK, color: '#f7f1e6' }}
        aria-label={`Punt bijschrijven voor ${player.name}`}
      >
        <Pencil className="w-5 h-5" />
      </button>
    </li>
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

  return (
    <div className="space-y-6">
      <ModePicker modes={MODES} value={mode} onChange={onModeChange} />

      <PlayerPicker names={names} max={MAX_PLAYERS} hint="Tik op een naam om een plek op te schuiven." onChange={setNames} />

      <NightStandings night={night} onClear={onClearNight} />

      <div className="surface p-5">
        <p className="stat-label mb-3">Spelregels in dit spel</p>
        <ul className="space-y-2 text-sm text-muted">
          <li className="flex gap-3">
            <span className="text-fg tabular w-8 shrink-0">+1</span>Wie een ronde verliest krijgt er een streepje bij.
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
  table,
  night,
  onRematch,
  onNewPlayers,
  onUndo,
}: {
  mode: GameMode;
  /** Winner (winner mode) or everyone who went out (loser mode) */
  players: Player[];
  /** Everybody who played, for the final standings */
  table: Player[];
  night: NightEntry[];
  onRematch: () => void;
  onNewPlayers: () => void;
  onUndo: () => void;
}) {
  const lost = mode === 'loser';
  const names = players.map((p) => p.name);
  const title = joinNames(names);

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

          <ol className="mt-8 surface p-4 text-left divide-y divide-line/10" aria-label="Eindstand">
            {[...table]
              .sort((a, b) => a.score - b.score)
              .map((p, rank) => (
                <li key={p.id} className="flex items-center gap-3 py-2">
                  <span className="w-5 text-sm tabular text-muted">{rank + 1}</span>
                  <span className="flex-1 min-w-0 truncate font-medium">{p.name}</span>
                  <span className={`tabular ${isOut(p) ? 'text-ember' : ''}`}>{p.score}</span>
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

export default function ToepenPage() {
  const [game, setGame] = useState<GameState>(loadGame);
  const [setupMode, setSetupMode] = useState<GameMode>(() => readStorage<GameMode>(MODE_KEY, 'winner'));
  const [night, setNight] = useState<NightEntry[]>(() => readStorage<NightEntry[]>(NIGHT_KEY, []));
  const [confirm, setConfirm] = useState<null | 'reset' | 'clear-night'>(null);

  useEffect(() => rememberGame('/toepen'), []);
  useEffect(() => writeStorage(STORAGE_KEY, game), [game]);
  useEffect(() => writeStorage(MODE_KEY, setupMode), [setupMode]);
  useEffect(() => writeStorage(NIGHT_KEY, night), [night]);

  const playing = game.phase === 'playing' && game.players.length >= MIN_PLAYERS;
  useWakeLock(playing);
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
    const names = ended.map((p) => p.name);
    return game.mode === 'loser' ? addResult(base, [], names) : addResult(base, names, []);
  };

  /** Apply a change and push the previous state on the undo stack */
  const commit = (next: Partial<Snapshot>) =>
    setGame((g) => ({
      ...g,
      ...next,
      history: [...g.history, { players: g.players }].slice(-UNDO_LIMIT),
    }));

  const start = (names: string[], mode: GameMode = setupMode) => {
    haptics.success();
    setGame({
      phase: 'playing',
      mode,
      players: names.map((name) => ({ id: newId(), name, score: 0 })),
      history: [],
    });
  };

  const addPoints = (id: string) => {
    const player = game.players.find((p) => p.id === id);
    if (!player || isOut(player)) return;
    const score = Math.min(MAX_POINTS, player.score + 1);
    if (score >= MAX_POINTS) haptics.error();
    else if (score === P_POINTS) haptics.warning();
    else haptics.select();
    commit({ players: game.players.map((p) => (p.id === id ? { ...p, score } : p)) });
  };

  const subtractPoint = (id: string) => {
    haptics.tap();
    commit({ players: game.players.map((p) => (p.id === id ? { ...p, score: Math.max(0, p.score - 1) } : p)) });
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

  // Same players, same mode
  const rematch = () => {
    recordResult();
    start(
      game.players.map((p) => p.name),
      game.mode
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

  return (
    <>
      <SEO title="Toepen – BeerMenu" description="Houd de punten van een potje Toepen bij. Op 14 een P, op 15 eruit, met een stand van de avond." />
      <PageLayout
        eyebrow="Kaartspel"
        title="Toepen"
        subtitle={game.phase === 'setup' ? 'Houd de stand bij van je potje. Op 14 krijg je een P, op 15 lig je eruit.' : undefined}
        contentWidth="compact"
        hideHeader={game.phase !== 'setup'}
      >
        <GameSwitch current="/toepen" />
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

            {/* Beer coaster with the tally */}
            <section
              className="relative rounded-[2rem] px-5 pt-4 pb-3 sm:px-8 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.55)] ring-1 ring-black/10"
              style={{
                color: INK,
                backgroundColor: '#e9dcbc',
                backgroundImage:
                  'radial-gradient(circle at 20% 15%, rgba(255,255,255,0.55), transparent 55%), radial-gradient(circle at 85% 90%, rgba(120,90,40,0.18), transparent 60%)',
              }}
              aria-label="Bierviltje met stand"
            >
              <div className="absolute inset-2 rounded-[1.6rem] border-2 border-dashed pointer-events-none" style={{ borderColor: `${INK}22` }} aria-hidden />
              <div className="relative flex items-center justify-between gap-3 mb-1">
                <h2 className="text-2xl leading-none" style={{ ...HAND, fontWeight: 700 }}>
                  De stand
                </h2>
                <button
                  type="button"
                  onClick={undo}
                  disabled={game.history.length === 0}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 h-11 rounded-full border-2 text-lg leading-none disabled:opacity-25 active:scale-95 transition-transform"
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
                    onAdd={() => addPoints(player.id)}
                    onSubtract={() => subtractPoint(player.id)}
                  />
                ))}
              </ul>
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
              table={game.players}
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
