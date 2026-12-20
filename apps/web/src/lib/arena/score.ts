// Pure helpers for the arena scoreboard and the logins the HUD shows.
// Kept DOM-free so vitest can run them in node.

export interface ScoreRow {
  login: string;
  frags: number;
  deaths: number;
  me: boolean;
}

/**
 * The scoreboard order: frags descending, then deaths ascending, then join
 * order. The caller passes rows in join order (the order players appeared in
 * PRESENCE), so ties keep their input position. Returns a new array.
 */
export function sortScore<T extends ScoreRow>(rows: readonly T[]): T[] {
  return rows
    .map((row, join) => ({ row, join }))
    .sort((a, b) => b.row.frags - a.row.frags || a.row.deaths - b.row.deaths || a.join - b.join)
    .map((entry) => entry.row);
}

export const LOGIN_MAX = 16;

/** A login cut to 16 characters with an ellipsis, counted in code points. */
export function shortLogin(login: string, max = LOGIN_MAX): string {
  const chars = Array.from(login);
  return chars.length <= max ? login : `${chars.slice(0, max - 1).join('')}…`;
}
