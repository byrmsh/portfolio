// The arena's UI strings (plan appendix A) are typed once, beside their
// English text in i18n/translations.ts, and arrive as JSON in
// <script data-arena-labels>. Every string reaches the DOM through
// textContent, never innerHTML.

export type { ArenaLabels } from '../../../i18n/translations';

export function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
}
