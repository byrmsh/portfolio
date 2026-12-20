// UI strings, rendered server-side by ExplorerFigure.astro as JSON so the
// lazily loaded chunks stay locale-aware without bundling translations.

export interface ExplorerLabels {
  figure: string;
  hint: string;
  explore_here: string;
  dialog: string;
  back: string;
  compass: string;
  map: string;
  near: string;
  no_webgl: string;
  load_failed: string;
  lost_context: string;
  open_page: string;
  opening_page: string;
  page_failed: string;
  guess_prompt: string;
  guess_map: string;
  guess_search: string;
  guess_submit: string;
  guess_selected: string;
  guess_wrong: string;
  guess_eliminated: string;
  guess_zoom_in: string;
  guess_zoom_out: string;
  guess_zoom_reset: string;
  guess_won: string;
  guess_won_in: string;
  guess_won_in_one: string;
  guess_lost: string;
  guess_answer: string;
  guess_yours: string;
  guess_time: string;
  guess_continue: string;
  guess_offline: string;
  guess_expired: string;
  guess_limited: string;
  guess_retry: string;
}

let cached: ExplorerLabels | null = null;

export function readLabels(): ExplorerLabels {
  if (cached) return cached;
  const script = document.querySelector('script[data-explorer-labels]');
  cached = JSON.parse(script?.textContent || '{}') as ExplorerLabels;
  return cached;
}

export function format(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? '');
}
