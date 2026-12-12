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
