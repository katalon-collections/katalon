// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { describe, expect, it } from 'vitest'
import { fieldDatePattern, formatDateParts, formatDateValue, tokenizeDatePattern } from './dateFormat'

describe('formatDateParts', () => {
  const day = { year: 1980, month: 6, day: 26 }

  it('renders numeric, name and weekday tokens with translated names', () => {
    expect(formatDateParts(day, 'dd.MM.yyyy', 'de')).toBe('26.06.1980')
    expect(formatDateParts(day, 'd.M.yy', 'de')).toBe('26.6.80')
    expect(formatDateParts(day, 'EEEE, d. MMMM yyyy', 'de')).toBe('Donnerstag, 26. Juni 1980')
    expect(formatDateParts(day, 'EEEE, d. MMMM yyyy', 'en')).toBe('Thursday, 26. June 1980')
    expect(formatDateParts(day, 'EEE d MMM yyyy', 'en')).toBe('Thu 26 Jun 1980')
  })

  it('leaves out missing parts with their separators', () => {
    const month = { year: 1980, month: 6 }
    const year = { year: 1980 }
    expect(formatDateParts(month, 'EEEE, d. MMMM yyyy', 'de')).toBe('Juni 1980')
    expect(formatDateParts(year, 'EEEE, d. MMMM yyyy', 'de')).toBe('1980')
    expect(formatDateParts(month, 'dd.MM.yyyy')).toBe('06.1980')
    expect(formatDateParts(month, 'yyyy-MM-dd')).toBe('1980-06')
    expect(formatDateParts(month, 'MMMM d, yyyy', 'en')).toBe('June 1980')
    expect(formatDateParts(month, 'd MMMM yyyy, EEEE', 'en')).toBe('June 1980')
    expect(formatDateParts(year, 'd. MMMM')).toBe('1980')
  })

  it('keeps quoted literal text and escaped quotes', () => {
    expect(formatDateParts(day, "'am' d.M.yyyy")).toBe('am 26.6.1980')
    expect(formatDateParts({ year: 1980 }, "'Jahr' yyyy")).toBe('Jahr 1980')
    expect(formatDateParts(day, "d.M.yyyy 'o''clock'")).toBe("26.6.1980 o'clock")
    expect(tokenizeDatePattern('QQ d')).toEqual([{ text: 'QQ ' }, { token: 'd' }])
  })

  it('computes proleptic Gregorian weekdays for early years', () => {
    expect(formatDateParts({ year: 50, month: 3, day: 4 }, 'EEEE d.M.y', 'en')).toBe('Friday 4.3.50')
  })
})

describe('formatDateValue with a pattern', () => {
  it('wraps qualifiers, ranges and BCE around the formatted dates', () => {
    expect(formatDateValue('1980-06-26~', 'de', 'd. MMMM yyyy')).toBe('ca. 26. Juni 1980')
    expect(formatDateValue('1980-06?', 'en', 'd MMMM yyyy')).toBe('June 1980 (uncertain)')
    expect(formatDateValue('1980-06-01/1980-06-26', 'de', 'd.M.yyyy')).toBe('1.6.1980–26.6.1980')
    expect(formatDateValue('/1980', 'en', 'd MMMM yyyy')).toBe('before 1980')
    expect(formatDateValue('-0042-03-15', 'de', 'd. MMMM y')).toBe('15. März 43 v. Chr.')
  })

  it('keeps ISO output without a pattern and leaves unparsable values alone', () => {
    expect(formatDateValue('1980-06-26', 'de')).toBe('1980-06-26')
    expect(formatDateValue('1980-06-26', 'de', '  ')).toBe('1980-06-26')
    expect(formatDateValue('irgendwann', 'de', 'd.M.yyyy')).toBe('irgendwann')
  })

  it('reads the pattern from field settings', () => {
    expect(fieldDatePattern({ settings: { date_format: 'd.M.yyyy' } }, 'en')).toBe('d.M.yyyy')
    expect(fieldDatePattern({ settings: { date_format: '' } })).toBeUndefined()
    expect(fieldDatePattern(undefined)).toBeUndefined()
  })

  it('picks the pattern of the display language and falls back to the first one set', () => {
    const field = { settings: { date_format: { de: 'd. MMMM yyyy', en: 'MMMM d, yyyy' } } }
    expect(fieldDatePattern(field, 'de')).toBe('d. MMMM yyyy')
    expect(fieldDatePattern(field, 'en-GB')).toBe('MMMM d, yyyy')
    expect(fieldDatePattern({ settings: { date_format: { de: 'd. MMMM yyyy', en: ' ' } } }, 'en')).toBe('d. MMMM yyyy')
    expect(fieldDatePattern({ settings: { date_format: {} } }, 'de')).toBeUndefined()
    expect(formatDateValue('1980-06-26', 'en', fieldDatePattern(field, 'en'))).toBe('June 26, 1980')
  })
})
