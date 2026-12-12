import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Spade, Heart, Skull, Trophy } from 'lucide-react';
import { usePresence } from '../lib/usePresence';
import { haptics } from '../utils/haptic';
import { HAND, INK, plural } from '../lib/games';

/* Shared building blocks of the card-game scoreboards (Toepen, Hartenjagen) */

export interface NightEntry {
  name: string;
  wins: number;
  losses: number;
}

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
