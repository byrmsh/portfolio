// UI strings, rendered server-side by ExplorerFigure.astro as JSON so the
// lazily loaded chunks stay locale-aware without bundling translations.

export interface ExplorerLabels {
  figure: string;
  hint: string;
  explore_here: string;
  drop_here: string;
  loading: string;
  dialog: string;
  back: string;
  compass: string;
  near: string;
  help_pointer: string;
  help_touch: string;
  no_webgl: string;
  load_failed: string;
  lost_context: string;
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
