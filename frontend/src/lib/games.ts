/** The card-game pages share one "Spellen" tab; it opens whichever game was played last */
export const GAME_PATHS = ['/toepen', '/hartenjagen'] as const;
const KEY = 'games:last:v1';

export function lastGame(): string {
  try {
    const saved = localStorage.getItem(KEY);
    return GAME_PATHS.find((p) => p === saved) ?? GAME_PATHS[0];
  } catch {
    return GAME_PATHS[0];
  }
}

export function rememberGame(path: (typeof GAME_PATHS)[number]) {
  try {
    localStorage.setItem(KEY, path);
  } catch {
    // storage unavailable: the tab simply falls back to Toepen
  }
}

export const isGamePath = (path: string) => (GAME_PATHS as readonly string[]).includes(path);

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Ink colours and handwriting of the paper scorecards */
export const INK = '#1f2a4d';
export const INK_RED = '#b22222';
export const HAND = { fontFamily: "'Caveat','Segoe Print','Bradley Hand','Comic Sans MS',cursive" } as const;

export interface NightEntry {
  name: string;
  wins: number;
  losses: number;
}

/** Adds the result of one game to the standings of the night */
export function addResult(night: NightEntry[], winners: string[], losers: string[]): NightEntry[] {
  const next = night.map((e) => ({ ...e }));
  const bump = (name: string, key: 'wins' | 'losses') => {
    let entry = next.find((e) => e.name.toLowerCase() === name.toLowerCase());
    if (!entry) {
      entry = { name, wins: 0, losses: 0 };
      next.push(entry);
    }
    entry[key] += 1;
  };
  winners.forEach((name) => bump(name, 'wins'));
  losers.forEach((name) => bump(name, 'losses'));
  return next;
}

export function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: the game still works for this session
  }
}

export const newId = () => Math.random().toString(36).slice(2, 10);

/** "Anna", "Anna & Bram", "Anna, Bram & Cas" */
export const joinNames = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0];
