import { getLanguage, tr } from './i18n';

const locale = (): string => (getLanguage() === 'fr' ? 'fr-FR' : 'en-IE');

export const shortDate = (value: string | number): string =>
  new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(new Date(value));

/** "3 days ago", for the last use of a key. */
export function timeAgo(value: string | null | undefined, now = Date.now()): string {
  if (!value) return tr('never');
  const minutes = Math.round((Date.parse(value) - now) / 60_000);
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (minutes > -60) return format.format(Math.min(minutes, 0), 'minute');
  if (minutes > -24 * 60) return format.format(Math.round(minutes / 60), 'hour');
  return format.format(Math.round(minutes / (24 * 60)), 'day');
}

/** A duration to expect, on purpose not precise. */
export function aboutDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (seconds < 50) return tr('less than a minute');
  if (minutes < 60) return tr('about {0} min', minutes);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return tr('about {0} day(s)', Math.round(hours / 24));
  const rest = Math.round((minutes % 60) / 10) * 10;
  return rest && rest < 60
    ? tr('about {0} h {1}', hours, rest)
    : tr('about {0} h', rest ? hours + 1 : hours);
}
