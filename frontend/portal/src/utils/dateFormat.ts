// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

// Display formatting of stored EDTF-lite date values. Admin (src/lib/dateFormat.ts) and
// portal (src/utils/dateFormat.ts) keep identical copies so both render dates the same way.

/** Components of one stored date. A date-time field adds hour/minute/second here and to TOKENS. */
export interface DateParts {
  year: number
  month?: number
  day?: number
}

type Part = keyof DateParts

interface TokenSpec {
  /** Component the token shows; the token is left out when the value lacks it. */
  needs: Part
  render: (date: DateParts, locale: string) => string
}

const pad = (value: number, width: number) => String(value).padStart(width, '0')

/** Year as people count it: astronomical 0 = 1 BCE, -1 = 2 BCE (the era label follows the text). */
const countedYear = (year: number) => (year <= 0 ? 1 - year : year)

function utcDate(date: DateParts): Date {
  const result = new Date(0)
  result.setUTCFullYear(date.year, (date.month ?? 1) - 1, date.day ?? 1)
  return result
}

const monthName = (month: number, locale: string, style: 'short' | 'long') =>
  new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(Date.UTC(2000, month - 1, 1))

// Proleptic Gregorian weekday, also for dates before 1582.
const weekdayName = (date: DateParts, locale: string, style: 'short' | 'long') =>
  new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(utcDate(date))

/** Unicode (LDML) date pattern letters, as used by date-fns, ICU and Java. */
const TOKENS: Record<string, TokenSpec> = {
  d: { needs: 'day', render: d => String(d.day) },
  dd: { needs: 'day', render: d => pad(d.day!, 2) },
  M: { needs: 'month', render: d => String(d.month) },
  MM: { needs: 'month', render: d => pad(d.month!, 2) },
  MMM: { needs: 'month', render: (d, locale) => monthName(d.month!, locale, 'short') },
  MMMM: { needs: 'month', render: (d, locale) => monthName(d.month!, locale, 'long') },
  y: { needs: 'year', render: d => String(countedYear(d.year)) },
  yy: { needs: 'year', render: d => pad(countedYear(d.year) % 100, 2) },
  yyyy: { needs: 'year', render: d => pad(countedYear(d.year), 4) },
  E: { needs: 'day', render: (d, locale) => weekdayName(d, locale, 'short') },
  EE: { needs: 'day', render: (d, locale) => weekdayName(d, locale, 'short') },
  EEE: { needs: 'day', render: (d, locale) => weekdayName(d, locale, 'short') },
  EEEE: { needs: 'day', render: (d, locale) => weekdayName(d, locale, 'long') },
}

type Segment = { token: string } | { text: string }

/** Splits a pattern into tokens and literal text. 'quoted' is literal, '' is a single quote;
 *  letter runs without a meaning stay literal. */
export function tokenizeDatePattern(pattern: string): Segment[] {
  const segments: Segment[] = []
  const pushText = (text: string) => {
    const last = segments[segments.length - 1]
    if (last && 'text' in last) last.text += text
    else if (text) segments.push({ text })
  }
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === "'") {
      let text = ''
      i++
      while (i < pattern.length) {
        if (pattern[i] === "'" && pattern[i + 1] === "'") { text += "'"; i += 2; continue }
        if (pattern[i] === "'") { i++; break }
        text += pattern[i++]
      }
      pushText(text || "'")
      continue
    }
    if (/[A-Za-z]/.test(ch)) {
      let j = i
      while (pattern[j] === ch) j++
      const run = pattern.slice(i, j)
      if (run in TOKENS) segments.push({ token: run })
      else pushText(run)
      i = j
      continue
    }
    pushText(ch)
    i++
  }
  return segments
}

/**
 * Formats date parts with a pattern. Tokens for components the value lacks are left out
 * together with their separators: "EEEE, d. MMMM yyyy" shows a month as "MMMM yyyy" and a
 * year as "yyyy". Literal text between two shown tokens keeps its first run.
 */
export function formatDateParts(date: DateParts, pattern: string, locale = 'de'): string {
  let out = ''
  let gap: string[] = []
  let dropped = false
  let shownAny = false
  for (const segment of tokenizeDatePattern(pattern)) {
    if ('text' in segment) { gap.push(segment.text); continue }
    const spec = TOKENS[segment.token]
    if (date[spec.needs] === undefined) { dropped = true; gap.push(''); continue }
    if (shownAny) out += dropped ? (gap.find(Boolean) ?? '') : gap.join('')
    else if (!dropped) out += gap.join('')
    out += spec.render(date, locale)
    shownAny = true
    gap = []
    dropped = false
  }
  if (!shownAny) return String(countedYear(date.year))
  if (!dropped) out += gap.join('')
  return out
}

/** Stored ISO date ("1980", "1980-11", "1980-11-26", "-0042") → parts, or null. */
export function parseStoredDate(value: string): DateParts | null {
  const match = /^(-?\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value)
  if (!match) return null
  return {
    year: Number(match[1]),
    ...(match[2] ? { month: Number(match[2]) } : {}),
    ...(match[3] ? { day: Number(match[3]) } : {}),
  }
}

function formatQualifiedDate(value: string, locale: string, pattern?: string): string {
  const isEn = locale.startsWith('en')
  const bceLabel = isEn ? 'BCE' : 'v. Chr.'
  const uncertain = isEn ? 'uncertain' : 'unsicher'
  const formatOne = (date: string) => {
    const parts = pattern ? parseStoredDate(date) : null
    if (parts) return `${formatDateParts(parts, pattern!, locale)}${parts.year <= 0 ? ` ${bceLabel}` : ''}`
    const negative = /^-(\d{4})(.*)$/.exec(date)
    if (negative) return `${Number(negative[1]) + 1}${negative[2]} ${bceLabel}`
    const yearZero = /^0000(.*)$/.exec(date)
    if (yearZero) return `1${yearZero[1]} ${bceLabel}`
    return date
  }
  if (value.endsWith('~?')) return `ca. ${formatOne(value.slice(0, -2))} (${uncertain})`
  if (value.endsWith('~')) return `ca. ${formatOne(value.slice(0, -1))}`
  if (value.endsWith('?')) return `${formatOne(value.slice(0, -1))} (${uncertain})`
  return formatOne(value)
}

/**
 * Stored value (single date or "START/END" range, open ends allowed) → display text.
 * Without a pattern dates stay in ISO form; `pattern` is the field's `settings.date_format`.
 */
export function formatDateValue(value: string, locale = 'de', pattern?: string): string {
  if (!value) return ''
  const isEn = locale.startsWith('en')
  const format = (date: string) => formatQualifiedDate(date, locale, pattern?.trim() || undefined)
  const parts = value.split('/')
  if (parts.length !== 2) return format(value)
  const [start, end] = parts
  if (!start) return `${isEn ? 'before' : 'vor'} ${format(end)}`
  if (!end) return `${isEn ? 'after' : 'nach'} ${format(start)}`
  return `${format(start)}–${format(end)}`
}

/**
 * The date pattern a field sets for `locale`: `settings.date_format` is a pattern per
 * language ({"de": "d. MMMM yyyy", "en": "d MMMM yyyy"}) or one pattern for all. A language
 * without its own pattern uses the first one set, so names still follow the language.
 */
export function fieldDatePattern(
  field: { settings?: Record<string, unknown> } | undefined,
  locale = 'de',
): string | undefined {
  const setting = field?.settings?.date_format
  if (typeof setting === 'string') return setting.trim() || undefined
  if (!setting || typeof setting !== 'object') return undefined
  const patterns = setting as Record<string, unknown>
  const lang = locale.split('-')[0]
  return [patterns[lang], ...Object.values(patterns)]
    .find((p): p is string => typeof p === 'string' && p.trim() !== '')
}
