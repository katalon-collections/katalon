// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSupportedLanguages } from '../../hooks/useSupportedLanguages'
import { fieldDatePattern, formatDateParts, formatDateValue } from '../../lib/dateFormat'
import type { DateParts } from '../../lib/dateFormat'

const DATE_FORMAT_SAMPLES = ['1980-06-26', '1980-06', '1980']
const PRESET_SAMPLE = '1980-06-26'
// Single-digit day & month make d vs dd (5 vs 05) and M vs MM (6 vs 06) immediately obvious.
const TOKEN_SAMPLE: DateParts = { year: 1980, month: 6, day: 5 }

interface TokenOption {
  token: string
  labelKey: string
}

const TOKEN_GROUPS: { groupKey: string; items: TokenOption[] }[] = [
  {
    groupKey: 'day',
    items: [
      { token: 'd', labelKey: 'tokenDay' },
      { token: 'dd', labelKey: 'tokenDayPadded' },
    ],
  },
  {
    groupKey: 'month',
    items: [
      { token: 'M', labelKey: 'tokenMonthNum' },
      { token: 'MM', labelKey: 'tokenMonthNumPadded' },
      { token: 'MMM', labelKey: 'tokenMonthShort' },
      { token: 'MMMM', labelKey: 'tokenMonthLong' },
    ],
  },
  {
    groupKey: 'year',
    items: [
      { token: 'yyyy', labelKey: 'tokenYearLong' },
      { token: 'yy', labelKey: 'tokenYearShort' },
    ],
  },
  {
    groupKey: 'weekday',
    items: [
      { token: 'EEE', labelKey: 'tokenWeekdayShort' },
      { token: 'EEEE', labelKey: 'tokenWeekdayLong' },
    ],
  },
]

const SEPARATORS: { value: string; display: string; labelKey: string }[] = [
  { value: '. ', display: '.␣', labelKey: 'sepDotSpace' },
  { value: ', ', display: ',␣', labelKey: 'sepCommaSpace' },
  { value: '.', display: '.', labelKey: 'sepDot' },
  { value: '-', display: '-', labelKey: 'sepDash' },
  { value: '/', display: '/', labelKey: 'sepSlash' },
  { value: ' ', display: '␣', labelKey: 'sepSpace' },
]

function presetsForLanguage(lang: string): string[] {
  if (lang.toLowerCase().startsWith('en')) {
    return ['MM/dd/yyyy', 'd MMMM yyyy', 'MMMM d, yyyy', 'EEEE, MMMM d, yyyy']
  }
  return ['dd.MM.yyyy', 'd. MMMM yyyy', 'EEEE, d. MMMM yyyy']
}

export interface DatePatternFieldProps {
  id: string
  value: Record<string, string>
  onChange: (value: Record<string, string>) => void
  /** Override supported languages (useful in tests). */
  languages?: string[]
}

/**
 * Date display pattern editor per language: editable inputs with live preview plus
 * click-to-insert presets, date tokens and separators for the active language.
 */
export function DatePatternField({ id, value, onChange, languages: languagesProp }: DatePatternFieldProps) {
  const { t } = useTranslation('screenSchema')
  const supportedLanguages = useSupportedLanguages()
  const languages = languagesProp ?? supportedLanguages
  const [activeLang, setActiveLang] = useState<string>(() => languages[0] ?? 'de')
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const cursorRefs = useRef<Record<string, { start: number; end: number }>>({})

  useEffect(() => {
    if (languages.length > 0 && !languages.includes(activeLang)) {
      setActiveLang(languages[0])
    }
  }, [languages, activeLang])

  const targetLang = languages.includes(activeLang) ? activeLang : (languages[0] ?? 'de')
  const activeValue = value[targetLang] ?? ''
  const presets = presetsForLanguage(targetLang)

  function recordCursor(lang: string, el: HTMLInputElement) {
    if (el.selectionStart !== null && el.selectionEnd !== null) {
      cursorRefs.current[lang] = { start: el.selectionStart, end: el.selectionEnd }
    }
  }

  function focusLang(lang: string) {
    setActiveLang(lang)
    inputRefs.current[lang]?.focus()
  }

  function insertSnippet(snippet: string) {
    const current = value[targetLang] ?? ''
    const el = inputRefs.current[targetLang]
    let start = current.length
    let end = current.length
    if (el && document.activeElement === el && el.selectionStart !== null && el.selectionEnd !== null) {
      start = el.selectionStart
      end = el.selectionEnd
    } else if (cursorRefs.current[targetLang]) {
      start = Math.min(cursorRefs.current[targetLang].start, current.length)
      end = Math.min(cursorRefs.current[targetLang].end, current.length)
    }
    const next = current.slice(0, start) + snippet + current.slice(end)
    const nextPos = start + snippet.length
    cursorRefs.current[targetLang] = { start: nextPos, end: nextPos }
    onChange({ ...value, [targetLang]: next })
    if (el && document.activeElement === el) {
      queueMicrotask(() => {
        el.setSelectionRange(nextPos, nextPos)
      })
    }
  }

  function applyPreset(pattern: string) {
    cursorRefs.current[targetLang] = { start: pattern.length, end: pattern.length }
    onChange({ ...value, [targetLang]: pattern })
    const el = inputRefs.current[targetLang]
    if (el && document.activeElement === el) {
      queueMicrotask(() => {
        el.setSelectionRange(pattern.length, pattern.length)
      })
    }
  }

  function clearLang(lang: string) {
    cursorRefs.current[lang] = { start: 0, end: 0 }
    onChange({ ...value, [lang]: '' })
  }

  return (
    <div className="field">
      <span className="lbl" id={`${id}-label`}>
        {t('fieldDetail.dateFormat')}{' '}
        <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.dateFormatOptional')}</span>
      </span>

      {languages.map(lang => {
        const pattern = fieldDatePattern({ settings: { date_format: value } }, lang)
        const isTarget = lang === targetLang
        const raw = value[lang] ?? ''
        return (
          <div key={lang} className="dpb-row">
            <div className="dpb-input-line">
              <button
                type="button"
                id={`${id}-${lang}-tag`}
                className={`dpb-lang mono${isTarget ? ' active' : ''}`}
                onClick={() => focusLang(lang)}
                title={t('fieldDetail.dateFormatSelectLang', { lang: lang.toUpperCase() })}
                aria-pressed={isTarget}
              >
                {lang.toUpperCase()}
              </button>
              <input
                ref={el => { inputRefs.current[lang] = el }}
                id={`${id}-${lang}`}
                className="fld mono"
                style={{ flex: 1 }}
                value={raw}
                onFocus={e => { setActiveLang(lang); recordCursor(lang, e.currentTarget) }}
                onClick={e => recordCursor(lang, e.currentTarget)}
                onKeyUp={e => recordCursor(lang, e.currentTarget)}
                onSelect={e => recordCursor(lang, e.currentTarget)}
                onChange={e => {
                  recordCursor(lang, e.currentTarget)
                  onChange({ ...value, [lang]: e.target.value })
                }}
                placeholder={t('fieldDetail.dateFormatPlaceholder')}
                aria-labelledby={`${id}-label ${id}-${lang}-tag`}
                aria-describedby={`${id}-${lang}-preview ${id}-hint`}
              />
              {raw && (
                <button
                  type="button"
                  className="btn sm ico gh"
                  onClick={() => clearLang(lang)}
                  title={t('fieldDetail.dateFormatClear', { lang: lang.toUpperCase() })}
                  aria-label={t('fieldDetail.dateFormatClear', { lang: lang.toUpperCase() })}
                >
                  ×
                </button>
              )}
            </div>
            <div id={`${id}-${lang}-preview`} aria-live="polite" className="dpb-preview">
              <span className="dpb-preview-lbl">{t('fieldDetail.dateFormatPreview')}</span>
              {DATE_FORMAT_SAMPLES.map(sample => (
                <span key={sample} className="dpb-preview-item">
                  {formatDateValue(sample, lang, pattern)}
                </span>
              ))}
            </div>
          </div>
        )
      })}

      <div className="dpb-panel" role="group" aria-label={t('fieldDetail.dateFormatBuilderLabel', { lang: targetLang.toUpperCase() })}>
        <div className="dpb-section">
          <span className="dpb-section-lbl">
            {t('fieldDetail.dateFormatPresets')}
            {languages.length > 1 && <span className="dpb-target-badge mono">{targetLang.toUpperCase()}</span>}
          </span>
          <div className="dpb-chips">
            {presets.map(preset => {
              const active = activeValue.trim() === preset
              return (
                <button
                  key={preset}
                  type="button"
                  className={`chip dpb-chip${active ? ' on' : ''}`}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => applyPreset(preset)}
                  title={preset}
                  aria-pressed={active}
                >
                  {formatDateValue(PRESET_SAMPLE, targetLang, preset)}
                </button>
              )
            })}
            <button
              type="button"
              className={`chip dpb-chip${activeValue.trim() === '' ? ' on' : ''}`}
              onMouseDown={e => e.preventDefault()}
              onClick={() => applyPreset('')}
              aria-pressed={activeValue.trim() === ''}
            >
              {t('fieldDetail.dateFormatPresetIso')}
            </button>
          </div>
        </div>

        <div className="dpb-section">
          <span className="dpb-section-lbl">{t('fieldDetail.dateFormatTokens')}</span>
          <div className="dpb-chips">
            {TOKEN_GROUPS.flatMap(group =>
              group.items.map(item => {
                const sample = formatDateParts(TOKEN_SAMPLE, item.token, targetLang)
                return (
                  <button
                    key={item.token}
                    type="button"
                    className="chip dpb-chip"
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => insertSnippet(item.token)}
                    title={`${t(`fieldDetail.${item.labelKey}`)} (${item.token})`}
                  >
                    <span>{t(`fieldDetail.${item.labelKey}`)}</span>
                    <span className="dpb-sample">{sample}</span>
                  </button>
                )
              }),
            )}
          </div>
        </div>

        <div className="dpb-section">
          <span className="dpb-section-lbl">{t('fieldDetail.dateFormatSeparators')}</span>
          <div className="dpb-chips">
            {SEPARATORS.map(sep => (
              <button
                key={sep.labelKey}
                type="button"
                className="chip dpb-chip dpb-sep mono"
                onMouseDown={e => e.preventDefault()}
                onClick={() => insertSnippet(sep.value)}
                title={t(`fieldDetail.${sep.labelKey}`)}
                aria-label={t(`fieldDetail.${sep.labelKey}`)}
              >
                {sep.display}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div id={`${id}-hint`} style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 6 }}>
        {t('fieldDetail.dateFormatHint')}
      </div>
    </div>
  )
}
