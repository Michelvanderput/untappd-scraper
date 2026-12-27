import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Spade, Heart, Skull, Trophy, UserPlus, Users, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { usePresence } from '../lib/usePresence';
import { haptics } from '../utils/haptic';
import { HAND, INK, plural } from '../lib/games';
import type { NightEntry } from '../lib/games';

/* Shared building blocks of the card-game scoreboards (Toepen, Hartenjagen) */

export function ConfirmSheet({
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

export function NightStandings({ night, onClear, compact = false }: { night: NightEntry[]; onClear?: () => void; compact?: boolean }) {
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

/** Handwritten "deelt" stamp next to the name of whoever deals */
export function DealerTag() {
  return (
    <span
      className="enter-pop shrink-0 inline-flex items-center h-7 px-2.5 rounded-full border-2 text-xl leading-none -rotate-3"
      style={{ ...HAND, fontWeight: 700, color: INK, borderColor: INK }}
      title="Deze speler deelt"
    >
      deelt
    </span>
  );
}

/* ------------------------------------------------------------------ */

const GAMES = [
  { path: '/toepen', label: 'Toepen', icon: Spade },
  { path: '/hartenjagen', label: 'Hartenjagen', icon: Heart },
] as const;

/** Segmented switch between the card games, shown at the top of each scoreboard */
export function GameSwitch({ current }: { current: (typeof GAMES)[number]['path'] }) {
  return (
    <nav className="mb-6 grid grid-cols-2 gap-1 p-1 rounded-full bg-line/5 border border-line/10" aria-label="Spel kiezen">
      {GAMES.map(({ path, label, icon: Icon }) => {
        const active = current === path;
        return (
          <Link
            key={path}
            to={path}
            replace
            viewTransition
            aria-current={active ? 'page' : undefined}
            onClick={() => !active && haptics.tap()}
            className={`inline-flex items-center justify-center gap-2 h-11 rounded-full text-sm font-medium transition-colors duration-200 ${
              active ? 'bg-fg text-bg shadow-sm' : 'text-muted hover:text-fg'
            }`}
          >
            <Icon className="w-4 h-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/* ------------------------------------------------------------------ */

/** The two ways to play a game, as a pair of cards */
export function ModePicker<T extends string>({
  modes,
  value,
  onChange,
}: {
  modes: { id: T; label: string; hint: string; icon: LucideIcon }[];
  value: T;
  onChange: (mode: T) => void;
}) {
  return (
    <div>
      <p className="stat-label mb-3 px-1">Hoe spelen jullie?</p>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Spelvorm">
        {modes.map(({ id, label, hint, icon: Icon }) => {
          const active = value === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                haptics.tap();
                onChange(id);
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
  );
}

/** Add, remove and reorder the people at the table */
export function PlayerPicker({
  names,
  max,
  hint,
  onChange,
}: {
  names: string[];
  max: number;
  hint: string;
  onChange: (names: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmed = draft.trim();
  const duplicate = names.some((n) => n.toLowerCase() === trimmed.toLowerCase());
  const full = names.length >= max;

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!trimmed || duplicate || full) return;
    onChange([...names, trimmed]);
    setDraft('');
    haptics.tap();
    inputRef.current?.focus();
  };

  const remove = (name: string) => onChange(names.filter((n) => n !== name));

  /** One seat up; the first one wraps around to the end */
  const move = (index: number) => {
    haptics.tap();
    const next = [...names];
    const target = index === 0 ? next.length - 1 : index - 1;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <>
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
              ? `Maximaal ${max} spelers.`
              : hint}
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
    </>
  );
}
