export const dayParts = { day: "numeric", month: "short", year: "numeric" } as const;

export const minuteParts = { ...dayParts, hour: "numeric", minute: "2-digit" } as const;

export const formatRange = (
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
  start: number,
  end: number,
): string =>
  new Intl.DateTimeFormat(locale, options).formatRange(start, end).replaceAll("\u2009", " ");
