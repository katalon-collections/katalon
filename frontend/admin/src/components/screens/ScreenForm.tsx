// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { useState, useMemo, useEffect, useRef, useCallback, useId, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { users, objects, entities, places, occurrences, procedures, collections, storageLocations, schema, media, vocabularies, relations as relationsApi, search as searchApi, pids, subtypes, idno as idnoApi, formSections, formVariants, PORTAL_URL, PORTAL_ENABLED, ai, getTokenUser, VersionConflictError, authorizedFetch, workingSets, presence, locks, preservationApi, exportApi } from '../../api/client'
import type { MediaFile, ActivePresence, LockInfo, ExportFormatInfo, AttachmentRecordType, AttachmentRef } from '../../api/client'
import { AuthorityInput, GeoNamesMap, type AuthorityEntry } from '../AuthorityInput'
import { GeoInput, type GeoEntry } from '../GeoInput'
import { FileField } from '../FileField'
import { PlaceParentPicker } from './PlaceParentPicker'
import type { AiProvenance, AnyRecord, AuditEntry, FieldDefinition, FormSection, FormVariant, KatalonCollection, ProcedureStatus, RecordSubtype, RecordType, Relation, SearchResult, Snapshot, Status, VocabularyTerm, VocabularyTermNode, WorkingSet } from '../../types'
import { getLabel } from '../../types'
import { Alert, AlertCircle, Bookmark, Calendar, ChevD, ChevR, ListTree, Plus, Upload, X, Trash, Lightning, File, Music, Video, FileText, Box, Eye, Download } from '../ui/Icons'
import { useSupportedLanguages } from '../../hooks/useSupportedLanguages'
import { TranslatableInput } from '../ui/TranslatableInput'
import { RichTextEditor } from '../ui/RichTextEditor'
import { MediaLightbox } from '../MediaLightbox'
import { HelpPopover } from '../ui/HelpPopover'
import { AddToWorkingSetModal } from './AddToWorkingSetModal'
import { ConfirmModal } from '../ui/ConfirmModal'
import { RecordUsageLine } from '../RecordUsageLine'
import { resolveActiveVariant } from '../../lib/formVariants'
import { formatDateValue, isValidDateInput, normalizeDateInput, parseDateText } from '../../lib/dateInput'
import { fieldDatePattern } from '../../lib/dateFormat'
import { useRecordDelete } from '../../hooks/useRecordDelete'
import { fieldsForSubtype } from '../../lib/subtypeFields'

const INVALID_DATE_MESSAGE = 'Ungültiges Datum'

function isHttpUrlString(s: unknown): s is string {
  if (typeof s !== 'string' || !s.trim()) return false
  try {
    const url = new URL(s.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** External resolver link for a stored PID value, if one is derivable. */
function pidHref(value: string): string | undefined {
  if (value.startsWith('urn:')) return `https://nbn-resolving.org/${value}`
  if (value.startsWith('ark:')) return `https://n2t.net/${value}`
  if (isHttpUrlString(value)) return value
  return undefined
}

function DateInput({ id, ariaLabelledBy, value, onChange, onBlur, disabled, style, field }: {
  id?: string
  ariaLabelledBy?: string
  value: string
  /** Field whose `settings.date_format` is shown as a preview; typing stays free-form. */
  field?: { settings?: Record<string, unknown> }
  onChange: (value: string) => void
  onBlur?: () => void
  disabled?: boolean
  style?: CSSProperties
}) {
  const { t, i18n } = useTranslation('screenForm')
  const pickerRef = useRef<HTMLInputElement>(null)
  // Typed text while the field has focus; otherwise the stored value in display form.
  const [draft, setDraft] = useState<string | null>(null)
  const normalized = normalizeDateInput(value)
  const isPlainDate = /^\d{4}(-\d{2}(-\d{2})?)?$/.test(normalized) && !normalized.startsWith('0000')
  const pickerValue = /^\d{4}-\d{2}-\d{2}$/.test(normalized) && !normalized.startsWith('0000') ? normalized : ''
  const shown = formatDateValue(value, i18n.language)
  const pattern = fieldDatePattern(field, i18n.language)
  const preview = pattern && value && isValidDateInput(value) ? formatDateValue(value, i18n.language, pattern) : ''
  const previewId = id ? `${id}-preview` : undefined
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      <input id={id} aria-labelledby={ariaLabelledBy} className="fld" type="text"
        aria-describedby={preview && preview !== shown ? previewId : undefined}
        value={draft ?? shown}
        onChange={e => { setDraft(e.target.value); onChange(parseDateText(e.target.value)) }}
        onBlur={() => { setDraft(null); onBlur?.() }}
        placeholder={t('dateInput.placeholder')} disabled={disabled} style={{ flex: 1, ...style }} />
      <button type="button" className="btn sm ico gh" title={isPlainDate ? t('dateInput.pickerTitleEnabled') : t('dateInput.pickerTitleDisabled')}
        disabled={disabled || !isPlainDate} onClick={() => pickerRef.current?.showPicker()}>
        <Calendar size={14} />
      </button>
      <input ref={pickerRef} type="date" value={pickerValue} disabled={disabled}
        onChange={e => onChange(e.target.value)} aria-label={t('dateInput.pickerAriaLabel')}
        style={{ position: 'absolute', opacity: 0, width: 1, height: 1, pointerEvents: 'none' }} />
      {preview && preview !== shown && (
        <div id={previewId} style={{ flexBasis: '100%', fontSize: 12, color: 'var(--fg-3)' }}>
          {t('dateInput.preview', { value: preview })}
        </div>
      )}
    </div>
  )
}

function parseLocalizedNumber(raw: unknown): number | null {
  if (raw === '' || raw == null) return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null

  let s = raw.trim()
  if (!s) return null

  let sign = ''
  if (s.startsWith('-') || s.startsWith('+')) {
    sign = s[0] === '-' ? '-' : ''
    s = s.slice(1)
  }

  // Any remaining sign means invalid (e.g. "23-3")
  if (s.includes('-') || s.includes('+')) return null

  // Check scientific notation fallback (e.g. "1e-3")
  if (s.toLowerCase().includes('e') && !s.includes(',')) {
    const num = Number(sign + s)
    return Number.isFinite(num) ? num : null
  }

  // Must only contain digits, dots, commas
  if (!/^[\d.,]+$/.test(s)) return null

  const hasDot = s.includes('.')
  const hasComma = s.includes(',')

  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf('.')
    const lastComma = s.lastIndexOf(',')
    if (lastComma > lastDot) {
      // German notation: 10.000,65
      const parts = s.slice(0, lastComma).split('.')
      if (!parts[0] || parts[0].length > 3 || !/^\d+$/.test(parts[0])) return null
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].length !== 3 || !/^\d+$/.test(parts[i])) return null
      }
      const dec = s.slice(lastComma + 1)
      if (!/^\d+$/.test(dec)) return null
      const num = Number(sign + parts.join('') + '.' + dec)
      return Number.isFinite(num) ? num : null
    } else {
      // US notation: 10,000.65
      const parts = s.slice(0, lastDot).split(',')
      if (!parts[0] || parts[0].length > 3 || !/^\d+$/.test(parts[0])) return null
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].length !== 3 || !/^\d+$/.test(parts[i])) return null
      }
      const dec = s.slice(lastDot + 1)
      if (!/^\d+$/.test(dec)) return null
      const num = Number(sign + parts.join('') + '.' + dec)
      return Number.isFinite(num) ? num : null
    }
  } else if (hasComma) {
    const commaCount = (s.match(/,/g) || []).length
    if (commaCount === 1) {
      const [intPart, decPart] = s.split(',')
      if (!/^\d+$/.test(intPart) || !/^\d+$/.test(decPart)) return null
      const num = Number(sign + intPart + '.' + decPart)
      return Number.isFinite(num) ? num : null
    } else {
      const parts = s.split(',')
      if (!parts[0] || parts[0].length > 3 || !/^\d+$/.test(parts[0])) return null
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].length !== 3 || !/^\d+$/.test(parts[i])) return null
      }
      const num = Number(sign + parts.join(''))
      return Number.isFinite(num) ? num : null
    }
  } else if (hasDot) {
    const dotCount = (s.match(/\./g) || []).length
    if (dotCount === 1) {
      const [intPart, decPart] = s.split('.')
      if (!/^\d+$/.test(intPart) || !/^\d+$/.test(decPart)) return null
      const num = Number(sign + intPart + '.' + decPart)
      return Number.isFinite(num) ? num : null
    } else {
      const parts = s.split('.')
      if (!parts[0] || parts[0].length > 3 || !/^\d+$/.test(parts[0])) return null
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].length !== 3 || !/^\d+$/.test(parts[i])) return null
      }
      const num = Number(sign + parts.join(''))
      return Number.isFinite(num) ? num : null
    }
  } else {
    if (!/^\d+$/.test(s)) return null
    const num = Number(sign + s)
    return Number.isFinite(num) ? num : null
  }
}

function isValidNumberInput(raw: unknown): boolean {
  if (raw === '' || raw == null) return true
  return parseLocalizedNumber(raw) !== null
}

function NumberInput({
  id,
  ariaLabelledBy,
  value,
  onChange,
  onBlur,
  placeholder,
  disabled,
  style,
}: {
  id?: string
  ariaLabelledBy?: string
  value: unknown
  onChange: (value: string) => void
  onBlur?: () => void
  placeholder?: string
  disabled?: boolean
  style?: React.CSSProperties
}) {
  const strValue = value == null ? '' : String(value)

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (
      e.key === 'Backspace' ||
      e.key === 'Delete' ||
      e.key === 'Tab' ||
      e.key === 'Enter' ||
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown' ||
      e.key === 'Home' ||
      e.key === 'End' ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    ) {
      return
    }

    if (e.key === '-') {
      const input = e.currentTarget
      const start = input.selectionStart ?? 0
      const end = input.selectionEnd ?? 0
      if (start === 0 && (!input.value.startsWith('-') || end > 0)) {
        return
      }
      e.preventDefault()
      return
    }

    if (/^\d$/.test(e.key)) {
      return
    }

    if (e.key === '.' || e.key === ',') {
      return
    }

    e.preventDefault()
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text')
    const trimmed = text.trim()
    if (!/^-?[\d.,]+$/.test(trimmed)) {
      e.preventDefault()
      return
    }
    const input = e.currentTarget
    const start = input.selectionStart ?? 0
    const end = input.selectionEnd ?? 0
    const current = input.value
    const next = current.slice(0, start) + trimmed + current.slice(end)
    if (next.indexOf('-') > 0 || (next.match(/-/g) || []).length > 1) {
      e.preventDefault()
      return
    }
  }

  return (
    <input
      id={id}
      aria-labelledby={ariaLabelledBy}
      className="fld"
      type="text"
      inputMode="decimal"
      value={strValue}
      onChange={e => onChange(e.target.value)}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={onBlur}
      placeholder={placeholder}
      disabled={disabled}
      style={{ maxWidth: 200, ...style }}
    />
  )
}

const TITLE_FIELD_NAMES = ['label', 'title', 'titel', 'name', 'display_name', 'place_name', 'bezeichnung']

function extractTitle(m: Record<string, unknown>, fallback: string): string {
  for (const key of TITLE_FIELD_NAMES) {
    const val = m[key]
    if (!val) continue
    if (typeof val === 'string') return val
    if (Array.isArray(val) && val.length > 0) {
      const first = val[0]
      if (typeof first === 'string') return first
      if (first && typeof first === 'object') return String((first as Record<string, unknown>).value ?? (first as Record<string, unknown>).label ?? '') || fallback
    }
  }
  return fallback
}

function formatRecordLabel(m: Record<string, unknown>, idno: string | null | undefined, fallback: string): string {
  const label = extractTitle(m, '')
  if (!label) return idno || fallback
  return idno ? `${label} (${idno})` : label
}

function defaultsFor(fields: FieldDefinition[]): Record<string, unknown> {
  return Object.fromEntries(
    fields
      .filter(f => f.settings?.default_value !== undefined)
      .map(f => [f.name, f.settings.default_value]),
  )
}

function getFieldAiConfig(field: FieldDefinition): { enabled: boolean; mode: 'text' | 'vision'; prompt: string } | null {
  const aiConfig = field.settings?.ai_config as Record<string, unknown> | undefined
  if (!aiConfig?.enabled) return null
  return {
    enabled: true,
    mode: (aiConfig.mode as 'text' | 'vision' | undefined) ?? 'text',
    prompt: String(aiConfig.prompt ?? ''),
  }
}

type AiProposal = {
  field: FieldDefinition
  currentValue: unknown
  suggestedValue: unknown
  model: string
  group?: { name: string; index: number }
  translation?: { sourceLanguage: string; targetLanguage: string }
}

/** Disclosure badge for field values populated via the KI-Assistent (Katalon
 *  data-integrity requirement: AI involvement in a field value must be visible
 *  to catalogers, not just logged in the audit trail). */
function AiDisclosureBadge({ model, at }: { model: string; at: string }) {
  const { t, i18n } = useTranslation('screenForm')
  return (
    <span
      className="h"
      title={t('ai.generatedTooltip', { model, date: new Date(at).toLocaleString(i18n.language) })}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 6, color: 'var(--accent-ink)' }}
    >
      <Lightning size={11} /> {t('ai.generated')}
    </span>
  )
}

function aiValueToText(value: unknown): string {
  return Array.isArray(value) ? value.map(item => String(item)).join('\n') : String(value ?? '')
}

function aiTextToValue(field: FieldDefinition, value: string): unknown {
  const coerce = (item: string): string | number | boolean => {
    if (field.field_type === 'number') {
      const parsed = Number(item)
      return Number.isNaN(parsed) ? item : parsed
    }
    if (field.field_type === 'boolean') return item.trim().toLowerCase() === 'true'
    return item
  }
  return field.is_repeatable ? value.split('\n').map(item => item.trim()).filter(Boolean).map(coerce) : coerce(value)
}

function aiTextSimilarity(suggestion: string, value: string): number {
  const normalize = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, ' ').trim()
  const source = normalize(suggestion)
  const accepted = normalize(value)
  if (!source && !accepted) return 1
  if (!source || !accepted) return 0
  let previous = Array.from({ length: accepted.length + 1 }, (_, index) => index)
  for (let sourceIndex = 1; sourceIndex <= source.length; sourceIndex += 1) {
    const current = [sourceIndex]
    for (let acceptedIndex = 1; acceptedIndex <= accepted.length; acceptedIndex += 1) {
      current[acceptedIndex] = Math.min(
        previous[acceptedIndex] + 1,
        current[acceptedIndex - 1] + 1,
        previous[acceptedIndex - 1] + (source[sourceIndex - 1] === accepted[acceptedIndex - 1] ? 0 : 1),
      )
    }
    previous = current
  }
  return 1 - previous[accepted.length] / Math.max(source.length, accepted.length)
}

function retainsAiProvenance(field: FieldDefinition, suggestion: unknown, value: unknown): boolean {
  if (field.field_type === 'text' || field.field_type === 'richtext') {
    return aiTextSimilarity(aiValueToText(suggestion), aiValueToText(value)) > 0.7
  }
  return JSON.stringify(suggestion) === JSON.stringify(value)
}

function sanitizeMetadataForSave(
  rawValues: Record<string, unknown>,
  fields: FieldDefinition[],
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...rawValues }
  for (const f of fields) {
    if (f.field_type === 'number') {
      const v = result[f.name]
      if (f.is_repeatable && Array.isArray(v)) {
        result[f.name] = v
          .map(item => parseLocalizedNumber(item))
          .filter(item => item !== null)
      } else if (v === '' || v == null) {
        result[f.name] = null
      } else if (typeof v !== 'number') {
        const parsed = parseLocalizedNumber(v)
        result[f.name] = parsed !== null ? parsed : v
      }
    } else if (f.field_type === 'group' && Array.isArray(result[f.name])) {
      const arr = result[f.name] as Record<string, unknown>[]
      const groupSubFields = f.children ?? []
      const numSubFields = groupSubFields.filter(sf => sf.field_type === 'number')
      if (numSubFields.length > 0) {
        result[f.name] = arr.map(instance => {
          if (!instance || typeof instance !== 'object') return instance
          const cleanedInst = { ...instance }
          for (const sf of numSubFields) {
            const sv = cleanedInst[sf.name]
            if (sv === '' || sv == null) {
              cleanedInst[sf.name] = null
            } else if (typeof sv !== 'number') {
              const parsed = parseLocalizedNumber(sv)
              cleanedInst[sf.name] = parsed !== null ? parsed : sv
            }
          }
          return cleanedInst
        })
      }
    }
  }
  return result
}

function AiProposalDialog({ proposal, onCancel, onApply }: {
  proposal: AiProposal
  onCancel: () => void
  onApply: (value: unknown) => void
}) {
  const { t } = useTranslation('screenForm')
  const [suggestion, setSuggestion] = useState(() => aiValueToText(proposal.suggestedValue))
  const label = getLabel(proposal.field, proposal.field.name)
  const translation = proposal.translation
  return (
    <dialog open onCancel={event => { event.preventDefault(); onCancel() }} aria-labelledby="ai-proposal-title"
      style={{ position: 'fixed', inset: 0, margin: 'auto', width: 680, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 64px)', overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 0, background: 'var(--bg)', color: 'var(--fg)', boxShadow: '0 24px 80px rgba(0,0,0,.24)', zIndex: 25 }}>
      <div id="ai-proposal-title" style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-s)', fontWeight: 700 }}>
        {translation
          ? t('aiTranslationProposal.title', { label, source: translation.sourceLanguage.toUpperCase(), target: translation.targetLanguage.toUpperCase() })
          : t('ai.proposalTitle', { label })}
      </div>
      <div style={{ padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
        <label className="field" style={{ margin: 0 }}>
          <span className="lbl">{translation ? t('aiTranslationProposal.current', { target: translation.targetLanguage.toUpperCase() }) : t('ai.currentValue')}</span>
          <textarea className="fld" value={aiValueToText(proposal.currentValue)} readOnly rows={8} />
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span className="lbl">{translation ? t('aiTranslationProposal.suggestion', { source: translation.sourceLanguage.toUpperCase() }) : t('ai.suggestion')}</span>
          <textarea className="fld" value={suggestion} onChange={event => setSuggestion(event.target.value)} rows={8} autoFocus />
        </label>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--border-s)' }}>
        <button className="btn gh" onClick={onCancel}>{t('ai.discard')}</button>
        <button className="btn pri" onClick={() => onApply(aiTextToValue(proposal.field, suggestion))}>{t('ai.apply')}</button>
      </div>
    </dialog>
  )
}

const STATUSES: Status[] = ['draft', 'internal', 'public']
const STATUS_LABELS: Record<Status, string> = { draft: 'Entwurf', internal: 'Intern', public: 'Öffentlich' }
const MEDIA_LICENSES = [
  ['https://creativecommons.org/publicdomain/zero/1.0/', 'CC0 1.0'],
  ['https://creativecommons.org/publicdomain/mark/1.0/', 'Public Domain Mark 1.0'],
  ['https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'],
  ['https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0'],
  ['https://rightsstatements.org/vocab/InC/1.0/', 'In Copyright'],
] as const
const PROCEDURE_STATUSES: ProcedureStatus[] = ['draft', 'active', 'completed', 'cancelled']
const PROCEDURE_STATUS_LABELS: Record<ProcedureStatus, string> = { draft: 'Entwurf', active: 'Aktiv', completed: 'Abgeschlossen', cancelled: 'Abgebrochen' }
const PROCEDURE_COMPLETION_STATUS: Record<string, string | null> = {
  loan_out: 'active',
  loan_in: 'returned',
  acquisition: 'active',
  object_entry: 'active',
  deaccession: 'deaccessioned',
  conservation: null,
}
const COLLECTION_STATUSES = [
  { id: 'active', label: 'Aktiv' },
  { id: 'pending', label: 'In Bearbeitung' },
  { id: 'on_loan_out', label: 'Ausgeliehen' },
  { id: 'on_loan_in', label: 'Leihgabe' },
  { id: 'deaccessioned', label: 'Deakzessioniert' },
  { id: 'returned', label: 'Zurückgegeben' },
]

const PORTAL_PATH: Record<RecordType, string> = {
  object: 'objects', entity: 'entities', place: 'places', occurrence: 'occurrences', procedure: 'procedures', collection: 'collections', storage_location: 'storage-locations',
}

const TYPE_LABELS: Record<RecordType, string> = {
  object:     'Objekt',
  entity:     'Entität',
  place:      'Ort',
  occurrence: 'Occurrence',
  procedure:  'Vorgang',
  collection: 'Sammlung',
  storage_location: 'Lagerort',
}

const NEW_TYPE_LABELS: Record<RecordType, string> = {
  object:     'Neues Objekt',
  entity:     'Neue Entität',
  place:      'Neuer Ort',
  occurrence: 'Neue Occurrence',
  procedure:  'Neuer Vorgang',
  collection: 'Neue Sammlung',
  storage_location: 'Neuer Lagerort',
}

const TYPE_ROUTES: Record<string, string> = {
  object: 'form', entity: 'entities-form', place: 'places-form', occurrence: 'occurrences-form', procedure: 'procedures-form', collection: 'collections-form', storage_location: 'storage-locations', vocab: 'vocab',
}

function navigateToRecord(type: string, id: string) {
  const route = TYPE_ROUTES[type]
  if (!route) return
  window.history.pushState({ route, editId: id }, '', `#${route}/${id}`)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

function procedureSearchResult(proc: AnyRecord): SearchResult {
  const idno = (proc as { idno?: string | null }).idno ?? null
  const label = extractTitle(proc.metadata_ as Record<string, unknown>, '') || idno || proc.id.slice(0, 8) + '…'
  return {
    id: proc.id,
    record_type: 'procedure',
    title: label,
    idno,
    status: (proc as { status?: string | null }).status ?? null,
    score: null,
  }
}

function recordSearchResult(recordType: RecordType, record: AnyRecord): SearchResult {
  const idno = (record as { idno?: string | null }).idno ?? null
  const label = extractTitle(record.metadata_ as Record<string, unknown>, '') || idno || record.id.slice(0, 8) + '…'
  return {
    id: record.id,
    record_type: recordType,
    title: label,
    idno,
    status: (record as { status?: string | null }).status ?? null,
    score: null,
  }
}

export async function searchRecords(targetType: RecordType, q: string, targetSubtype?: string): Promise<SearchResult[]> {
  const trimmed = q.trim()
  if (targetType === 'storage_location') {
    return (await storageLocations.list({ q: trimmed || undefined, storage_location_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
  }
  if (targetType === 'procedure') {
    return (await procedures.list({ q: trimmed || undefined, procedure_type: targetSubtype, page_size: 20 })).items.map(procedureSearchResult)
  }
  if (targetType === 'collection') {
    return (await collections.list({ q: trimmed || undefined, collection_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
  }
  if (!trimmed) {
    switch (targetType) {
      case 'object':
        return (await objects.list({ object_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
      case 'entity':
        return (await entities.list({ entity_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
      case 'place':
        return (await places.list({ place_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
      case 'occurrence':
        return (await occurrences.list({ occurrence_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
    }
  }
  if (!targetSubtype) {
    try {
      const searchRes = await searchApi.query(trimmed, targetType, 20)
      if (searchRes.items.length > 0) return searchRes.items
    } catch {
      // Fallback to direct DB list endpoint below
    }
  }
  switch (targetType) {
    case 'object':
      return (await objects.list({ q: trimmed || undefined, object_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
    case 'entity':
      return (await entities.list({ q: trimmed || undefined, entity_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
    case 'place':
      return (await places.list({ q: trimmed || undefined, place_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
    case 'occurrence':
      return (await occurrences.list({ q: trimmed || undefined, occurrence_type: targetSubtype, page_size: 20 })).items.map(r => recordSearchResult(targetType, r))
  }
}

const SUBTYPE_KEY: Partial<Record<RecordType, string>> = {
  object:     'object_type',
  entity:     'entity_type',
  place:      'place_type',
  occurrence: 'occurrence_type',
  procedure:  'procedure_type',
  collection: 'collection_type',
  storage_location: 'storage_location_type',
}

export type VocabEntry = { id: string; label: string }
export type RelationEntry = { id: string; label: string; relation_type: string }
type VocabSuggestion = { term: VocabularyTerm; depth: number }

function orderVocabSuggestions(terms: VocabularyTerm[]): VocabSuggestion[] {
  const byId = new Map(terms.map(term => [term.id, term]))
  const children = new Map<string, VocabularyTerm[]>()
  const roots = terms.filter(term => !term.parent_id || !byId.has(term.parent_id))
  for (const term of terms) {
    if (term.parent_id && byId.has(term.parent_id)) {
      children.set(term.parent_id, [...(children.get(term.parent_id) ?? []), term])
    }
  }

  const suggestions: VocabSuggestion[] = []
  const visit = (term: VocabularyTerm, depth: number) => {
    suggestions.push({ term, depth })
    children.get(term.id)?.forEach(child => visit(child, depth + 1))
  }
  roots.forEach(term => visit(term, 0))
  return suggestions
}

type VocabPickerMode = 'search' | 'tree'

/** Lazily loads and caches the vocabulary tree (browse mode of the vocab pickers). */
function useVocabTree(vocabId: string) {
  const [roots, setRoots] = useState<VocabularyTermNode[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const load = useCallback(() => {
    if (!vocabId || roots !== null || loading) return
    setLoading(true)
    vocabularies.tree(vocabId)
      .then(setRoots)
      .catch(() => setRoots([]))
      .finally(() => setLoading(false))
  }, [vocabId, roots, loading])
  useEffect(() => {
    setRoots(null)
    setExpanded(new Set())
  }, [vocabId])
  const toggle = useCallback((id: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  return { roots, loading, load, expanded, toggle }
}

function VocabTreeRows({ nodes, depth, expanded, onToggle, onPick }: {
  nodes: VocabularyTermNode[]
  depth: number
  expanded: Set<string>
  onToggle: (id: string) => void
  onPick: (node: VocabularyTermNode) => void
}) {
  const { t } = useTranslation('screenForm')
  return (
    <>
      {nodes.map(node => (
        <div key={node.id}>
          <div className="authority-hit" style={{ display: 'flex', alignItems: 'center', gap: 2, paddingLeft: depth * 16, borderBottom: '1px solid var(--border)' }}>
            {node.children.length > 0 ? (
              <button
                type="button"
                onMouseDown={e => { e.preventDefault(); onToggle(node.id) }}
                aria-label={expanded.has(node.id) ? t('vocabPicker.collapse') : t('vocabPicker.expand')}
                aria-expanded={expanded.has(node.id)}
                style={{
                  background: 'none', border: 'none', cursor: 'pointer', padding: 4,
                  display: 'inline-flex', color: 'var(--fg-3)',
                  transform: expanded.has(node.id) ? 'rotate(90deg)' : 'none', transition: 'transform .12s',
                }}
              >
                <ChevR size={12} />
              </button>
            ) : (
              <span style={{ width: 20 }} />
            )}
            <button
              type="button"
              onMouseDown={e => { e.preventDefault(); onPick(node) }}
              style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: '6px 8px 6px 0' }}
            >
              <div style={{ fontWeight: 500, fontSize: 13 }}>{getLabel(node)}</div>
              <div style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--mono)', marginTop: 2 }}>{node.term}</div>
            </button>
          </div>
          {expanded.has(node.id) && node.children.length > 0 && (
            <VocabTreeRows nodes={node.children} depth={depth + 1} expanded={expanded} onToggle={onToggle} onPick={onPick} />
          )}
        </div>
      ))}
    </>
  )
}

function VocabPickerTabs({ mode, onModeChange }: {
  mode: VocabPickerMode
  onModeChange: (m: VocabPickerMode) => void
}) {
  const { t } = useTranslation('screenForm')
  return (
    <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', gap: 2, padding: 4, background: 'var(--panel)', borderBottom: '1px solid var(--border)' }}>
      {(['search', 'tree'] as const).map(m => (
        <button
          key={m}
          type="button"
          onMouseDown={e => { e.preventDefault(); onModeChange(m) }}
          style={{
            flex: 1, padding: '4px 8px', fontSize: 12, borderRadius: 4, border: 'none', cursor: 'pointer',
            background: mode === m ? 'var(--accent-50)' : 'none',
            color: mode === m ? 'var(--accent-ink)' : 'var(--fg-3)',
            fontWeight: mode === m ? 600 : 400,
          }}
        >
          {m === 'search' ? t('vocabPicker.searchTab') : t('vocabPicker.treeTab')}
        </button>
      ))}
    </div>
  )
}

function buildRightsHolder(name: string, uri: string): { name: string; uri?: string } | null {
  return name ? { name, ...(uri ? { uri } : {}) } : null
}

function mediaRightsFromInputs(root: ParentNode | null) {
  const value = (field: string) =>
    (root?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-media-rights="${field}"]`)?.value ?? '').trim()
  const licenseUri = value('license_uri')
  const rightsName = value('rights_holder_name')
  const rightsUri = value('rights_holder_uri')
  return {
    license_uri: licenseUri || null,
    rights_holder: buildRightsHolder(rightsName, rightsUri),
    credit_line: value('credit_line') || null,
  }
}

function VocabInput({ id, vocabId, value, onChange, disabled, autoFocus, onCancel }: {
  id?: string
  vocabId: string
  value: VocabEntry | null
  onChange: (v: VocabEntry | null) => void
  disabled?: boolean
  autoFocus?: boolean
  onCancel?: () => void
}) {
  const { t } = useTranslation('screenForm')
  const [q, setQ] = useState('')
  const [results, setResults] = useState<VocabSuggestion[]>([])
  const [ancestorPath, setAncestorPath] = useState('')
  const [deletedTerm, setDeletedTerm] = useState(false)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<VocabPickerMode>('search')
  const { roots, loading: treeLoading, load: loadTree, expanded, toggle: toggleExpand } = useVocabTree(vocabId)
  const [dropPos, setDropPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const inputRef = useRef<HTMLInputElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      const t = e.target as Node
      if (inputRef.current?.contains(t) || dropRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const updateDropPosition = useCallback(() => {
    if (!inputRef.current) return
    const r = inputRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom - 8
    const spaceAbove = r.top - 8
    const showBelow = spaceBelow >= 120 || spaceBelow >= spaceAbove
    setDropPos({
      top: showBelow ? r.bottom + 2 : r.top - Math.min(280, spaceAbove) - 2,
      left: r.left,
      width: r.width,
      maxHeight: showBelow ? Math.min(280, spaceBelow) : Math.min(280, spaceAbove),
    })
  }, [])

  useEffect(() => {
    if (!open) return
    updateDropPosition()
    window.addEventListener('resize', updateDropPosition)
    window.addEventListener('scroll', updateDropPosition, true)
    return () => {
      window.removeEventListener('resize', updateDropPosition)
      window.removeEventListener('scroll', updateDropPosition, true)
    }
  }, [open, updateDropPosition])

  useEffect(() => {
    clearTimeout(timer.current)
    if (!vocabId) { setResults([]); setOpen(false); return }
    if (mode === 'tree') return
    const isFocused = document.activeElement === inputRef.current
    if (!isFocused && !open) return
    timer.current = setTimeout(() => {
      setBusy(true)
      vocabularies.searchTerms(vocabId, q.trim())
        .then(r => {
          setResults(orderVocabSuggestions(r))
          updateDropPosition()
          if (document.activeElement === inputRef.current) {
            setOpen(r.length > 0)
          }
        })
        .catch(() => setResults([]))
        .finally(() => setBusy(false))
    }, 200)
    return () => clearTimeout(timer.current)
  }, [q, vocabId, open, mode, updateDropPosition])

  useEffect(() => {
    if (!value) {
      setAncestorPath('')
      setDeletedTerm(false)
      return
    }
    let current = true
    setDeletedTerm(false)
    vocabularies.ancestors(vocabId, value.id)
      .then(ancestors => {
        if (current) setAncestorPath(ancestors.map(term => getLabel(term)).join(' › '))
      })
      .catch(() => {
        if (current) {
          setAncestorPath('')
          setDeletedTerm(true)
        }
      })
    return () => { current = false }
  }, [value?.id, vocabId])

  function openSuggestions() {
    if (!vocabId) return
    updateDropPosition()
    setBusy(true)
    vocabularies.searchTerms(vocabId, q.trim())
      .then(r => {
        setResults(orderVocabSuggestions(r))
        updateDropPosition()
        if (document.activeElement === inputRef.current) {
          setOpen(r.length > 0)
        }
      })
      .catch(() => { setResults([]); setOpen(false) })
      .finally(() => setBusy(false))
  }
  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus()
      openSuggestions()
    }
  }, [autoFocus])

  function openTree() {
    if (!vocabId) return
    setMode('tree')
    updateDropPosition()
    loadTree()
    setOpen(true)
  }

  function handleActivate() {
    if (mode === 'tree') openTree()
    else openSuggestions()
  }

  function handleModeChange(m: VocabPickerMode) {
    setMode(m)
    if (m === 'tree') loadTree()
    else if (results.length === 0) openSuggestions()
  }

  function pick(term: Pick<VocabularyTerm, 'id' | 'label'>) {
    onChange({ id: term.id, label: getLabel(term) })
    setQ(''); setResults([]); setOpen(false)
  }

  if (value) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{
          display: 'inline-flex', alignItems: 'center', gap: 6,
          padding: '3px 8px', borderRadius: 4,
          background: 'var(--accent-50)', color: 'var(--accent-ink)', fontSize: 13,
        }}>
          {ancestorPath ? `${ancestorPath} › ${value.label}` : value.label}
        </span>
          {deletedTerm && <span style={{ fontSize: 11, color: 'var(--danger)' }}>{t('vocabPicker.deletedTerm')}</span>}
        {!disabled && (
          <button className="btn sm ico gh" onClick={() => onChange(null)} title="Entfernen">
            <X size={12} />
          </button>
        )}
      </div>
    )
  }

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          id={id}
          ref={inputRef}
          className="fld"
          style={{ flex: 1 }}
          value={q}
          onChange={e => { setQ(e.target.value); setMode('search') }}
          onFocus={handleActivate}
          onClick={handleActivate}
          onBlur={e => {
            if (dropRef.current?.contains(e.relatedTarget as Node)) return
            setOpen(false)
          }}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              setOpen(false)
              setResults([])
              onCancel?.()
            }
          }}
          autoFocus={autoFocus}
          placeholder={vocabId ? t('vocabPicker.searchPlaceholder') : t('vocabPicker.noVocabulary')}
          disabled={disabled || !vocabId}
        />
        <button
          type="button"
          className="btn sm ico gh"
          title={t('vocabPicker.browseTitle')}
          onMouseDown={e => { e.preventDefault(); openTree() }}
          disabled={disabled || !vocabId}
        >
          <ListTree size={14} />
        </button>
      </div>
      {busy && (
        <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: 'var(--fg-3)' }}>
          Suche…
        </div>
      )}
      {open && dropPos && (mode === 'tree' || results.length > 0) && (
        <div ref={dropRef} style={{
          position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999,
          background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6,
          boxShadow: '0 4px 16px rgba(0,0,0,.18)', maxHeight: dropPos.maxHeight, overflowY: 'auto',
        }}>
          <VocabPickerTabs mode={mode} onModeChange={handleModeChange} />
          {mode === 'search' ? results.map(({ term, depth }) => (
            <button
              key={term.id}
              onMouseDown={e => { e.preventDefault(); pick(term) }}
              style={{
                display: 'block', width: '100%', textAlign: 'left',
                padding: `8px 12px 8px ${12 + depth * 16}px`, border: 'none', borderBottom: '1px solid var(--border)',
                background: 'none', cursor: 'pointer',
              }}
              className="authority-hit"
            >
              <div style={{ fontWeight: 500, fontSize: 13 }}>{getLabel(term)}</div>
              <div style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--mono)', marginTop: 2 }}>{term.term}</div>
            </button>
          )) : roots === null ? (
            <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--fg-3)' }}>{treeLoading ? t('vocabPicker.loading') : ''}</div>
          ) : roots.length === 0 ? (
            <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--fg-3)' }}>{t('vocabPicker.empty')}</div>
          ) : (
            <VocabTreeRows nodes={roots} depth={0} expanded={expanded} onToggle={toggleExpand} onPick={pick} />
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Text input with optional vocabulary suggestions.
 * - Non-repeatable: use `value` + `onChange` (live update on each keystroke).
 * - Repeatable: use `onAdd` (fires with committed text, then clears the input).
 */
function VocabFreeInput({ id, vocabId, value, onChange, onAdd, disabled, placeholder, autoFocus, onCancel }: {
  id?: string
  vocabId: string
  value?: string
  onChange?: (v: string) => void
  onAdd?: (v: string) => void
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  onCancel?: () => void
}) {
  const { t } = useTranslation('screenForm')
  const [draft, setDraft] = useState(value ?? '')
  const [results, setResults] = useState<VocabSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<VocabPickerMode>('search')
  const { roots, loading: treeLoading, load: loadTree, expanded, toggle: toggleExpand } = useVocabTree(vocabId)
  const [dropPos, setDropPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const inputRef = useRef<HTMLInputElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)

  // Sync controlled value
  useEffect(() => { if (value !== undefined) setDraft(value) }, [value])

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      const t = e.target as Node
      if (inputRef.current?.contains(t) || dropRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const updateDropPosition = useCallback(() => {
    if (!inputRef.current) return
    const r = inputRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom - 8
    const spaceAbove = r.top - 8
    const showBelow = spaceBelow >= 120 || spaceBelow >= spaceAbove
    setDropPos({
      top: showBelow ? r.bottom + 2 : r.top - Math.min(280, spaceAbove) - 2,
      left: r.left, width: r.width,
      maxHeight: showBelow ? Math.min(280, spaceBelow) : Math.min(280, spaceAbove),
    })
  }, [])

  useEffect(() => {
    if (!open) return
    updateDropPosition()
    window.addEventListener('resize', updateDropPosition)
    window.addEventListener('scroll', updateDropPosition, true)
    return () => {
      window.removeEventListener('resize', updateDropPosition)
      window.removeEventListener('scroll', updateDropPosition, true)
    }
  }, [open, updateDropPosition])

  useEffect(() => {
    clearTimeout(timer.current)
    if (!vocabId) { setResults([]); setOpen(false); return }
    if (mode === 'tree') return
    const isFocused = document.activeElement === inputRef.current
    if (!isFocused && !open) return
    timer.current = setTimeout(() => {
      setBusy(true)
      vocabularies.searchTerms(vocabId, draft.trim())
        .then(r => {
          setResults(orderVocabSuggestions(r))
          updateDropPosition()
          if (document.activeElement === inputRef.current) {
            setOpen(r.length > 0)
          }
        })
        .catch(() => setResults([]))
        .finally(() => setBusy(false))
    }, 200)
    return () => clearTimeout(timer.current)
  }, [draft, vocabId, open, mode, updateDropPosition])

  function openSuggestions() {
    if (!vocabId) return
    updateDropPosition()
    setBusy(true)
    vocabularies.searchTerms(vocabId, draft.trim())
      .then(r => {
        setResults(orderVocabSuggestions(r))
        updateDropPosition()
        if (document.activeElement === inputRef.current) {
          setOpen(r.length > 0)
        }
      })
      .catch(() => { setResults([]); setOpen(false) })
      .finally(() => setBusy(false))
  }
  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus()
      openSuggestions()
    }
  }, [autoFocus])


  function openTree() {
    if (!vocabId) return
    setMode('tree')
    updateDropPosition()
    loadTree()
    setOpen(true)
  }

  function handleActivate() {
    if (mode === 'tree') openTree()
    else openSuggestions()
  }

  function handleModeChange(m: VocabPickerMode) {
    setMode(m)
    if (m === 'tree') loadTree()
    else if (results.length === 0) openSuggestions()
  }

  function commit(text: string) {
    if (!text.trim()) return
    if (onAdd) {
      onAdd(text.trim())
      setDraft('')
    } else {
      onChange?.(text)
    }
    setResults([]); setOpen(false)
  }

  function pick(term: Pick<VocabularyTerm, 'label'>) {
    commit(getLabel(term))
  }

  return (
    <div style={{ position: 'relative' }}>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          id={id}
          ref={inputRef}
          className="fld"
          style={{ flex: 1 }}
          value={draft}
          onChange={e => {
            setDraft(e.target.value)
            setMode('search')
            if (!onAdd) onChange?.(e.target.value)
          }}
          onFocus={handleActivate}
          onClick={handleActivate}
          onBlur={e => {
            if (dropRef.current?.contains(e.relatedTarget as Node)) return
            setOpen(false)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); commit(draft) }
            if (e.key === 'Escape') {
              setOpen(false)
              setResults([])
              onCancel?.()
            }
          }}
          autoFocus={autoFocus}
          placeholder={placeholder ?? (vocabId ? t('vocabPicker.searchOrEnterPlaceholder') : t('vocabPicker.freeTextPlaceholder'))}
          disabled={disabled}
        />
        <button
          type="button"
          className="btn sm ico gh"
          title={t('vocabPicker.browseTitle')}
          onMouseDown={e => { e.preventDefault(); openTree() }}
          disabled={disabled || !vocabId}
        >
          <ListTree size={14} />
        </button>
      </div>
      {busy && (
        <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: 'var(--fg-3)' }}>
          Suche…
        </div>
      )}
      {open && dropPos && (mode === 'tree' || results.length > 0) && (
        <div ref={dropRef} style={{
          position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999,
          background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6,
          boxShadow: '0 4px 16px rgba(0,0,0,.18)', maxHeight: dropPos.maxHeight, overflowY: 'auto',
        }}>
          <VocabPickerTabs mode={mode} onModeChange={handleModeChange} />
          {mode === 'search' ? results.map(({ term, depth }) => (
            <button
              key={term.id}
              onMouseDown={e => { e.preventDefault(); pick(term) }}
              style={{
                display: 'block', width: '100%', textAlign: 'left',
                padding: `8px 12px 8px ${12 + depth * 16}px`, border: 'none', borderBottom: '1px solid var(--border)',
                background: 'none', cursor: 'pointer',
              }}
              className="authority-hit"
            >
              <div style={{ fontWeight: 500, fontSize: 13 }}>{getLabel(term)}</div>
              <div style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--mono)', marginTop: 2 }}>{term.term}</div>
            </button>
          )) : roots === null ? (
            <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--fg-3)' }}>{treeLoading ? t('vocabPicker.loading') : ''}</div>
          ) : roots.length === 0 ? (
            <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--fg-3)' }}>{t('vocabPicker.empty')}</div>
          ) : (
            <VocabTreeRows nodes={roots} depth={0} expanded={expanded} onToggle={toggleExpand} onPick={pick} />
          )}
        </div>
      )}
    </div>
  )
}

function QuickCreateDialog({
  targetType,
  targetSubtype,
  context,
  initialLabel,
  onCreated,
  onClose,
  onReturnFocus,
}: {
  targetType: RecordType
  targetSubtype?: string
  context?: string
  initialLabel?: string
  onCreated: (record: AnyRecord) => void
  onClose: () => void
  onReturnFocus?: () => void
}) {
  const { t } = useTranslation('screenForm')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [dirty, setDirty] = useState(false)
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)

  useEffect(() => {
    dialogRef.current?.showModal()
  }, [])

  function close() {
    if (dirty) {
      setShowDiscardConfirm(true)
      return
    }
    forceClose()
  }

  function forceClose() {
    setShowDiscardConfirm(false)
    dialogRef.current?.close()
    onClose()
    requestAnimationFrame(() => onReturnFocus?.())
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      className="quick-create-dialog"
      aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); close() }}
    >
      <div className="quick-create-head">
        <div>
          <h2 id={titleId}>{NEW_TYPE_LABELS[targetType]} anlegen</h2>
          {context && <div className="quick-create-context">{context}</div>}
        </div>
        <button className="btn ico gh quick-create-close" onClick={close} aria-label="Schnellanlage schließen"><X size={16} /></button>
      </div>
      <div className="quick-create-notice"><AlertCircle size={15} /> Wird als Entwurf gespeichert</div>
      <ScreenForm
        recordType={targetType}
        recordId="new"
        quickCreate
        initialSubtype={targetSubtype}
        lockSubtype={Boolean(targetSubtype)}
        initialLabel={initialLabel}
        onDirtyChange={setDirty}
        onBack={close}
        onCreated={record => {
          setDirty(false)
          dialogRef.current?.close()
          onCreated(record)
          onClose()
          requestAnimationFrame(() => onReturnFocus?.())
        }}
      />
      {showDiscardConfirm && (
        <div className="batch-modal-backdrop" onClick={() => setShowDiscardConfirm(false)} role="dialog" aria-modal="true" style={{ zIndex: 10000 }}>
          <div className="batch-modal" onClick={e => e.stopPropagation()} style={{ width: 480 }}>
            <div className="batch-modal-header">
              <h2>{t('unsavedChangesModal.title')}</h2>
              <button type="button" className="btn sm ico gh" onClick={() => setShowDiscardConfirm(false)} aria-label="Schließen"><X size={16} /></button>
            </div>
            <div className="batch-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="batch-warning">
                <Alert size={18} />
                <div style={{ flex: 1 }}>
                  <p style={{ margin: 0, fontSize: 13, color: '#92400e' }}>
                    {t('unsavedChangesModal.prompt')}
                  </p>
                </div>
              </div>
            </div>
            <div className="batch-modal-footer">
              <button type="button" className="btn" onClick={() => setShowDiscardConfirm(false)}>
                {t('unsavedChangesModal.stay')}
              </button>
              <button type="button" className="btn danger" onClick={forceClose}>
                {t('unsavedChangesModal.discard')}
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
    , document.body,
  )
}

function RelationInput({
  id,
  targetType,
  targetSubtype,
  relTypeVocabId,
  fixedRelationType,
  fromType,
  onAdd,
  disabled,
  allowCreate = true,
}: {
  id?: string
  targetType: RecordType | ''
  targetSubtype?: string
  relTypeVocabId?: string
  fixedRelationType?: string
  fromType?: RecordType
  onAdd: (entry: RelationEntry) => void | Promise<void>
  disabled?: boolean
  allowCreate?: boolean
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState<SearchResult | null>(null)
  const [relType, setRelType] = useState('')
  const [relTypeTerms, setRelTypeTerms] = useState<VocabularyTerm[]>([])
  const [showDrop, setShowDrop] = useState(false)
  const [quickCreateOpen, setQuickCreateOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [dropPos, setDropPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const inputRef = useRef<HTMLInputElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const createButtonRef = useRef<HTMLButtonElement>(null)
  const restoreFocusAfterConfirm = useRef(false)

  function focusPicker() {
    pickerRef.current?.querySelector<HTMLElement>('button.btn.pri:not(:disabled), input:not(:disabled), select:not(:disabled), button:not(:disabled)')?.focus()
  }

  useEffect(() => {
    if (!relTypeVocabId) { setRelTypeTerms([]); return }
    vocabularies.listTerms(relTypeVocabId, { from_type: fromType, to_type: targetType || undefined })
      .then(setRelTypeTerms).catch(() => {})
  }, [relTypeVocabId, fromType, targetType])

  // Stale relType vermeiden: bei Wechsel der Typkombination Auswahl zurücksetzen (#292)
  useEffect(() => { setRelType('') }, [relTypeVocabId, fromType, targetType])

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (inputRef.current?.contains(e.target as Node) || dropRef.current?.contains(e.target as Node)) return
      setShowDrop(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const updateDropPosition = useCallback(() => {
    if (!inputRef.current) return
    const r = inputRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - r.bottom - 8
    const spaceAbove = r.top - 8
    const showBelow = spaceBelow >= 120 || spaceBelow >= spaceAbove
    setDropPos({
      top: showBelow ? r.bottom + 2 : r.top - Math.min(280, spaceAbove) - 2,
      left: r.left, width: r.width,
      maxHeight: showBelow ? Math.min(280, spaceBelow) : Math.min(280, spaceAbove),
    })
  }, [])

  useEffect(() => {
    if (!showDrop) return
    updateDropPosition()
    window.addEventListener('resize', updateDropPosition)
    window.addEventListener('scroll', updateDropPosition, true)
    return () => {
      window.removeEventListener('resize', updateDropPosition)
      window.removeEventListener('scroll', updateDropPosition, true)
    }
  }, [showDrop, updateDropPosition])

  useEffect(() => {
    if (!targetType) {
      setResults([])
      return
    }
    let active = true
    setSearching(true)
    searchRecords(targetType as RecordType, '', targetSubtype)
      .then(items => {
        if (active) setResults(items)
      })
      .catch(() => {
        if (active) setResults([])
      })
      .finally(() => {
        if (active) setSearching(false)
      })
    return () => { active = false }
  }, [targetType, targetSubtype])

  useEffect(() => {
    clearTimeout(timer.current)
    if (!targetType) return
    const isFocused = document.activeElement === inputRef.current
    if (!isFocused && !showDrop) return
    timer.current = setTimeout(() => {
      setSearching(true)
      searchRecords(targetType as RecordType, q.trim(), targetSubtype)
        .then(items => {
          setResults(items)
          updateDropPosition()
          if (document.activeElement === inputRef.current) {
            setShowDrop(true)
          }
        })
        .catch(() => setResults([]))
        .finally(() => setSearching(false))
    }, 250)
    return () => clearTimeout(timer.current)
  }, [q, targetType, targetSubtype, showDrop, updateDropPosition])

  function openSuggestions() {
    if (!targetType) return
    updateDropPosition()
    if (document.activeElement === inputRef.current) {
      setShowDrop(true)
    }
    if (results.length === 0 && !searching) {
      setSearching(true)
      searchRecords(targetType as RecordType, q.trim(), targetSubtype)
        .then(items => {
          setResults(items)
          updateDropPosition()
          if (document.activeElement === inputRef.current) {
            setShowDrop(true)
          }
        })
        .catch(() => {
          setResults([])
        })
        .finally(() => setSearching(false))
    }
  }

  function pickRecord(r: SearchResult) {
    setPicked(r)
    setQ('')
    setResults([])
    setShowDrop(false)
    setLinkError(null)
  }

  async function confirm(record = picked) {
    const relationType = fixedRelationType ?? relType.trim()
    if (!record || !relationType) return
    setConfirming(true)
    setLinkError(null)
    try {
      await onAdd({ id: record.id, label: record.title, relation_type: relationType })
      setPicked(null)
      if (!fixedRelationType) setRelType('')
      if (restoreFocusAfterConfirm.current) {
        restoreFocusAfterConfirm.current = false
        requestAnimationFrame(focusPicker)
      }
    } catch (e) {
      setPicked(record)
      setLinkError((e as Error).message)
      if (restoreFocusAfterConfirm.current) requestAnimationFrame(focusPicker)
    } finally {
      setConfirming(false)
    }
  }

  if (picked) {
    return (
      <div ref={pickerRef} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 13, color: 'var(--fg-2)', flex: 1 }}>{picked.title}</span>
          <button className="btn sm ico gh" onClick={() => setPicked(null)} title="Auswahl aufheben"><X size={12} /></button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {!fixedRelationType && relTypeTerms.length > 0 ? (
            <select className="fld" style={{ flex: 1 }} value={relType} onChange={e => setRelType(e.target.value)}>
              <option value="">– Relationstyp wählen –</option>
              {relTypeTerms.map(t => (
                <option key={t.id} value={t.term}>{getLabel(t, t.term)}</option>
              ))}
            </select>
          ) : !fixedRelationType && relTypeVocabId ? (
            <div className="help err" style={{ flex: 1 }}>Für diese Kombination ist kein Relationstyp konfiguriert.</div>
          ) : !fixedRelationType ? (
            <input className="fld" style={{ flex: 1 }} value={relType}
              onChange={e => setRelType(e.target.value)}
              placeholder="Relationstyp (z.B. depicts, created_by)"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirm() } }}
              autoFocus
            />
          ) : null}
          <button className="btn pri sm" onClick={() => confirm()} disabled={confirming || !(fixedRelationType ?? relType.trim())}>{confirming ? 'Verknüpft…' : linkError ? 'Erneut verknüpfen' : 'Verknüpfen'}</button>
          <button className="btn gh sm" onClick={() => { setPicked(null); setRelType('') }}>Abbrechen</button>
        </div>
        {linkError && <div className="help err">Zieldatensatz wurde angelegt oder ausgewählt, aber nicht verknüpft: {linkError}</div>}
      </div>
    )
  }

  return (
    <div ref={pickerRef} className="relation-picker">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        <div style={{ position: 'relative', flex: '1 1 280px' }}>
          <input
            id={id}
            ref={inputRef}
            className="fld"
            value={q}
            onChange={e => setQ(e.target.value)}
            onFocus={openSuggestions}
            onClick={openSuggestions}
            onBlur={e => {
              if (dropRef.current?.contains(e.relatedTarget as Node)) return
              setShowDrop(false)
            }}
            onKeyDown={e => { if (e.key === 'Escape') setShowDrop(false) }}
            placeholder={targetType ? `${TYPE_LABELS[targetType as RecordType] ?? targetType} suchen…` : 'Kein Ziel-Typ konfiguriert'}
            disabled={disabled || !targetType}
          />
          {searching && (
            <div style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: 'var(--fg-3)' }}>
              Suche…
            </div>
          )}
          {showDrop && dropPos && (
            <div ref={dropRef} style={{
              position: 'fixed', top: dropPos.top, left: dropPos.left, width: dropPos.width, zIndex: 9999,
              background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6,
              boxShadow: '0 4px 16px rgba(0,0,0,.18)', maxHeight: dropPos.maxHeight, overflowY: 'auto',
            }}>
              {results.length > 0 ? results.map(r => (
                <button
                  key={r.id}
                  onMouseDown={e => { e.preventDefault(); pickRecord(r) }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 12px', border: 'none', borderBottom: '1px solid var(--border)', background: 'none', cursor: 'pointer' }}
                  className="authority-hit"
                >
                  {(() => {
                    const match = r.title.match(/^(.*?)\s+\(([^)]+)\)$/)
                    const displayTitle = match ? match[1] : r.title
                    const displayId = r.idno || (match ? match[2] : null)
                    return (
                      <>
                        <div style={{ fontWeight: 500, fontSize: 13 }}>{displayTitle}</div>
                        <div style={{ fontSize: 10, color: 'var(--fg-3)', fontFamily: 'var(--mono)', marginTop: 2 }}>
                          {displayId && displayId !== displayTitle ? displayId : `${r.id.slice(0, 8)}…`}
                        </div>
                      </>
                    )
                  })()}
                </button>
              )) : (
                <div className="relation-empty">
                  {allowCreate && !disabled && targetType && getTokenUser()?.role !== 'viewer' && (
                    <button
                      ref={createButtonRef}
                      type="button"
                      className="relation-create-option"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => setQuickCreateOpen(true)}
                    >
                      {NEW_TYPE_LABELS[targetType as RecordType]} „{q.trim()}“ anlegen
                    </button>
                  )}
                  <div>Keine passenden {TYPE_LABELS[targetType as RecordType] ?? 'Datensätze'} gefunden.</div>
                </div>
              )}
            </div>
          )}
        </div>
        {!fixedRelationType && (relTypeTerms.length > 0 ? (
          <select className="fld" style={{ flex: '0 1 240px' }} value={relType} onChange={e => setRelType(e.target.value)} aria-label="Relationstyp">
            <option value="">– Relationstyp wählen –</option>
            {relTypeTerms.map(t => <option key={t.id} value={t.term}>{getLabel(t, t.term)}</option>)}
          </select>
        ) : relTypeVocabId ? (
          <div className="help err" style={{ flex: '0 1 240px' }}>Für diese Kombination ist kein Relationstyp konfiguriert.</div>
        ) : null)}
      </div>
      {quickCreateOpen && targetType && (
        <QuickCreateDialog
          targetType={targetType}
          targetSubtype={targetSubtype}
          initialLabel={q.trim()}
          onClose={() => setQuickCreateOpen(false)}
          onReturnFocus={() => {
            if (createButtonRef.current?.isConnected) createButtonRef.current.focus()
            else focusPicker()
          }}
          onCreated={record => {
            const result = recordSearchResult(targetType, record)
            restoreFocusAfterConfirm.current = true
            setPicked(result)
            void confirm(result)
          }}
        />
      )}
    </div>
  )
}

function getApi(recordType: RecordType) {
  switch (recordType) {
    case 'object':     return objects
    case 'entity':     return entities
    case 'place':      return places
    case 'occurrence': return occurrences
    case 'procedure':  return procedures
    case 'collection': return collections
    case 'storage_location': return storageLocations
  }
}

// --- Optimistic-locking conflict resolution (#272) ------------------------
type ConflictItem = { name: string; label: string; server: unknown; mine: unknown }
type ConflictState = {
  items: ConflictItem[]
  autoMerged: Record<string, unknown>   // fields resolved without asking the user
  serverVersion: number
  basePayload: Record<string, unknown>  // the payload B tried to save (scalars kept)
}

const valuesEqual = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Compact, human-readable rendering of a metadata field value for the diff. */
function formatConflictValue(v: unknown): string {
  if (v == null || v === '') return '(leer)'
  if (Array.isArray(v)) {
    return v.map(el => {
      if (el && typeof el === 'object') {
        const o = el as Record<string, unknown>
        return String(o.value ?? o.label ?? o.entity_id ?? JSON.stringify(o))
      }
      return String(el)
    }).join(', ')
  }
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function ConflictDialog({ conflict, saving, onCancel, onResolve }: {
  conflict: ConflictState
  saving: boolean
  onCancel: () => void
  onResolve: (mergedMetadata: Record<string, unknown>) => void
}) {
  const dialogId = useId()
  const [choices, setChoices] = useState<Record<string, 'server' | 'mine'>>(
    () => Object.fromEntries(conflict.items.map(it => [it.name, 'mine' as const])),
  )
  const apply = () => {
    const merged: Record<string, unknown> = { ...conflict.autoMerged }
    for (const it of conflict.items) {
      merged[it.name] = choices[it.name] === 'server' ? it.server : it.mine
    }
    onResolve(merged)
  }
  return (
    <dialog open style={{ position: 'fixed', inset: 0, margin: 'auto', width: 560, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 64px)', overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 0, background: 'var(--bg)', color: 'var(--fg)', boxShadow: '0 24px 80px rgba(0,0,0,.24)', zIndex: 25 }}>
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-s)', fontWeight: 700 }}>Bearbeitungskonflikt</div>
      <div style={{ padding: 16, fontSize: 13, lineHeight: 1.5 }}>
        <p style={{ marginTop: 0 }}>
          Jemand anderes hat diesen Datensatz gespeichert, während du ihn bearbeitet hast.
          Für die folgenden Felder gibt es unterschiedliche Werte. Wähle je Feld, welcher gelten soll.
          Deine übrigen Änderungen bleiben erhalten.
        </p>
        {conflict.items.map(it => {
          const groupLabelId = `${dialogId}-${it.name}`
          return (
            <div key={it.name} className="field" role="radiogroup" aria-labelledby={groupLabelId} style={{ borderTop: '1px solid var(--border-s)', paddingTop: 10, marginTop: 10 }}>
              <div id={groupLabelId} className="lbl" style={{ fontWeight: 600 }}>{it.label}</div>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', marginTop: 6 }}>
                <input type="radio" name={`c-${it.name}`} checked={choices[it.name] === 'server'} onChange={() => setChoices(c => ({ ...c, [it.name]: 'server' }))} />
                <span><span style={{ color: 'var(--muted)' }}>Aktuell gespeichert (andere Person):</span> {formatConflictValue(it.server)}</span>
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', marginTop: 4 }}>
                <input type="radio" name={`c-${it.name}`} checked={choices[it.name] === 'mine'} onChange={() => setChoices(c => ({ ...c, [it.name]: 'mine' }))} />
                <span><span style={{ color: 'var(--muted)' }}>Meine Änderung:</span> {formatConflictValue(it.mine)}</span>
              </label>
            </div>
          )
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--border-s)' }}>
        <button className="btn gh" onClick={onCancel} disabled={saving}>Abbrechen</button>
        <button className="btn pri" onClick={apply} disabled={saving}>Auswahl übernehmen &amp; speichern</button>
      </div>
    </dialog>
  )
}

interface Props {
  recordType: RecordType
  recordId?: string
  onBack?: () => void
  onSaved?: (id: string) => void
  onDirtyChange?: (dirty: boolean) => void
  // Context override for form-variant resolution (#275), e.g. from a workflow
  // or quick-add entry point. Not yet set by any caller in this issue's scope.
  variantHint?: string
  quickCreate?: boolean
  initialSubtype?: string
  lockSubtype?: boolean
  initialLabel?: string
  onCreated?: (record: AnyRecord) => void
  initialParentId?: string | null
}

function VideoThumb({ objectId, mediaId }: { objectId: string; mediaId: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null
    authorizedFetch(`/v1/objects/${objectId}/media/${mediaId}/file`)
      .then(res => { if (!res.ok) throw new Error(); return res.blob() })
      .then(blob => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [objectId, mediaId])

  if (!url) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Video size={20} style={{ color: 'var(--fg-3)' }} />
      </div>
    )
  }
  return <video src={url} muted preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
}

/** Thumbnails go through the auth-protected redirect endpoint, not a plain <img src> to Cantoloupe —
 * nginx gates /iiif/ behind the caller's identity, and a bare <img> tag can't send the bearer token. */
function ImageThumb({ objectId, mediaId, alt }: { objectId: string; mediaId: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null
    authorizedFetch(`/v1/objects/${objectId}/media/${mediaId}/thumbnail`)
      .then(res => { if (!res.ok) throw new Error(); return res.blob() })
      .then(blob => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {})
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [objectId, mediaId])

  if (!url) return null
  return <img src={url} alt={alt} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
}

export function ScreenForm({ recordType, recordId, onBack, onSaved, onDirtyChange, variantHint, quickCreate = false, initialSubtype, lockSubtype = false, initialLabel, onCreated, initialParentId }: Props) {
  const { t } = useTranslation('screenForm')
  const isNew = !recordId || recordId === 'new'
  const currentId = isNew ? null : recordId!
  const api = getApi(recordType)
  const snapshotsApi = recordType === 'object' ? objects.snapshots
    : recordType === 'entity' ? entities.snapshots
    : recordType === 'place' ? places.snapshots
    : recordType === 'occurrence' ? occurrences.snapshots
    : recordType === 'collection' ? collections.snapshots
    : null
  const label = TYPE_LABELS[recordType]
  const subtypeKey = SUBTYPE_KEY[recordType]
  const formId = useId()
  const subtypeInputId = `${formId}-subtype`
  const showIdno  = true
  const showMedia = recordType === 'object' && !quickCreate
  const showGeo   = recordType === 'place'
  const showProcedureFields = recordType === 'procedure'
  const showSnapshotsForRecord = recordType !== 'procedure'
  const showCollectionStatus = recordType === 'object'
  const showParentCollection = recordType === 'collection'
  const showParentPlace = recordType === 'place'
  const [parentId, setParentId] = useState<string | null>(initialParentId ?? null)
  const [availableParents, setAvailableParents] = useState<Array<{ id: string; title: string }>>([])
  const [availableCollections, setAvailableCollections] = useState<Array<{ id: string; title: string }>>([])
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('')
  const user = getTokenUser()
  const features = user?.features ?? []
  const { t: tList } = useTranslation('screenList')
  const [canDelete, setCanDelete] = useState(false)
  useEffect(() => {
    users.recordPermissions()
      .then(list => setCanDelete(list.some(p => p.record_type === recordType && p.action === 'delete')))
      .catch(() => setCanDelete(false))
  }, [recordType])
  // Storage locations have their own screen with its own delete flow.
  const listType = recordType === 'storage_location' ? null : recordType
  const { requestDelete, dialogs: deleteDialogs } = useRecordDelete(
    listType ?? 'object',
    tList(`typeSingular${(listType ?? 'object').replace(/^./, c => c.toUpperCase())}`),
    () => { onDirtyChange?.(false); onBack?.() },
  )
  const canExport = features.includes('export')
  const canEditLocked = user?.role === 'admin' || user?.role === 'superuser'
  const canManageContent = !user || user.role === 'viewer' ? false : features.includes('import') || user.role === 'admin' || user.role === 'superuser'

  const [allFields, setFields] = useState<FieldDefinition[]>([])
  const [sections, setSections] = useState<FormSection[]>([])
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null)
  const [variants, setVariants] = useState<FormVariant[]>([])
  const [activeVariantId, setActiveVariantId] = useState<string | null>(null)
  const [idno, setIdno]       = useState('')
  const [subtype, setSubtype] = useState('')
  const [lat, setLat]         = useState('')
  const [lon, setLon]         = useState('')
  const [status, setStatus]   = useState<Status | ProcedureStatus>('draft')
  const [loadedStatus, setLoadedStatus] = useState<Status | ProcedureStatus>('draft')
  const [collectionStatus, setCollectionStatus] = useState('active')
  const [publicWithoutPublicMembers, setPublicWithoutPublicMembers] = useState(false)
  const [schemaIncomplete, setSchemaIncomplete] = useState(false)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [referenceNumber, setReferenceNumber] = useState('')
  const [values, setValues]   = useState<Record<string, unknown>>({})
  const [aiProvenance, setAiProvenance] = useState<AiProvenance>({})
  const languages = useSupportedLanguages()
  // Optimistic locking (#272): version loaded with the record + the metadata as
  // loaded (base), so a save conflict can be resolved field-by-field.
  const [version, setVersion] = useState<number | null>(null)
  const [baseValues, setBaseValues] = useState<Record<string, unknown>>({})
  const fields = useMemo(() => fieldsForSubtype(allFields, subtype, baseValues), [allFields, subtype, baseValues])
  // Presence Lock (#371): heartbeat while an existing record is open for editing.
  const [otherEditors, setOtherEditors] = useState<ActivePresence[]>([])
  // Manual Exclusive Lock (#371, Phase 2): persistent lock set by the user.
  const [manualLock, setManualLock] = useState<LockInfo | null>(null)
  const [lockLoading, setLockLoading] = useState(false)
  const [showLockModal, setShowLockModal] = useState(false)
  const [lockReason, setLockReason] = useState('')
  const [lockExpires, setLockExpires] = useState('')
  const [lockModalError, setLockModalError] = useState<string | null>(null)
  useEffect(() => {
    if (isNew || !recordId) return
    let cancelled = false
    const tick = () => {
      presence.heartbeat(recordType, recordId).then(others => {
        if (!cancelled) setOtherEditors(others)
      }).catch(() => {})
    }
    tick()
    const interval = window.setInterval(tick, 25000)
    return () => {
      cancelled = true
      window.clearInterval(interval)
      setOtherEditors([])
      presence.release(recordType, recordId).catch(() => {})
    }
  }, [recordType, recordId, isNew])
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [showAudit, setShowAudit] = useState(false)
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [fieldWarnings, setFieldWarnings] = useState<Record<string, string>>({})
  const [showSnapshots, setShowSnapshots] = useState(false)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [snapLabel, setSnapLabel] = useState('')
  const [snapCreating, setSnapCreating] = useState(false)
  const [snapRestoring, setSnapRestoring] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [isDirty, setIsDirty] = useState(false)
  const [showDiscardModal, setShowDiscardModal] = useState(false)
  const [pendingRecordNav, setPendingRecordNav] = useState<{ type: string; id: string } | null>(null)
  const [confirmState, setConfirmState] = useState<{ message: string; confirmLabel: string; danger?: boolean; onConfirm: () => void | Promise<void> } | null>(null)
  useEffect(() => { onDirtyChange?.(isDirty) }, [isDirty])
  const [saving, setSaving]   = useState(false)
  const [error, setError]     = useState<string | null>(null)
  const [registeringPidField, setRegisteringPidField] = useState<string | null>(null)
  const [addingRepeatableField, setAddingRepeatableField] = useState<string | null>(null)
  const [title, setTitle]     = useState(isNew ? NEW_TYPE_LABELS[recordType] : '…')

  const [mediaFiles, setMediaFiles]     = useState<MediaFile[]>([])
  const [uploading, setUploading]       = useState(false)
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number; fraction: number; phase: 'sending' | 'processing' } | null>(null)
  const [uploadError, setUploadError]   = useState<string | null>(null)
  const [dragOver, setDragOver]         = useState(false)
  const [lightboxMedia, setLightboxMedia] = useState<MediaFile | null>(null)
  const [mediaTypeTerms, setMediaTypeTerms] = useState<VocabularyTerm[]>([])
  const [relTypeTerms, setRelTypeTerms] = useState<VocabularyTerm[]>([])
  const [relTypeVocabId, setRelTypeVocabId] = useState<string | undefined>()
  const [availableSubtypes, setAvailableSubtypes] = useState<RecordSubtype[]>([])
  const [subtypesLoaded, setSubtypesLoaded] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [savedId, setSavedId] = useState<string | null>(currentId)
  const [saveOk, setSaveOk]   = useState(false)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)

  const [assignedWorkingSets, setAssignedWorkingSets] = useState<WorkingSet[]>([])
  const [workingSetsDropdownOpen, setWorkingSetsDropdownOpen] = useState(false)
  const [addToWorkingSetOpen, setAddToWorkingSetOpen] = useState(false)
  const workingSetsDropdownRef = useRef<HTMLDivElement>(null)

  const loadAssignedWorkingSets = useCallback(async () => {
    if (isNew || !currentId) {
      setAssignedWorkingSets([])
      return
    }
    try {
      const sets = await workingSets.list({ record_id: currentId })
      setAssignedWorkingSets(sets)
    } catch {
      setAssignedWorkingSets([])
    }
  }, [isNew, currentId])

  useEffect(() => {
    loadAssignedWorkingSets()
  }, [loadAssignedWorkingSets])

  useEffect(() => {
    if (!workingSetsDropdownOpen) return
    function handleClickOutside(e: MouseEvent) {
      if (workingSetsDropdownRef.current && !workingSetsDropdownRef.current.contains(e.target as Node)) {
        setWorkingSetsDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [workingSetsDropdownOpen])

  const [availableExportFormats, setAvailableExportFormats] = useState<ExportFormatInfo[]>([])
  const [exportDropdownOpen, setExportDropdownOpen] = useState(false)
  const [exportingFormat, setExportingFormat] = useState<string | null>(null)
  const exportDropdownRef = useRef<HTMLDivElement>(null)

  const loadExportFormats = useCallback(async () => {
    if (isNew || !currentId || !canExport) {
      setAvailableExportFormats([])
      return
    }
    try {
      const formats = await exportApi.listFormats(recordType)
      setAvailableExportFormats(formats.filter((f) => f.kind !== 'flat'))
    } catch {
      setAvailableExportFormats([])
    }
  }, [isNew, currentId, recordType, canExport])

  useEffect(() => {
    loadExportFormats()
  }, [loadExportFormats])

  useEffect(() => {
    if (!exportDropdownOpen) return
    function handleClickOutside(e: MouseEvent) {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setExportDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [exportDropdownOpen])

  const handleSingleExport = async (formatKey: string) => {
    if (!currentId || exportingFormat) return
    setExportingFormat(formatKey)
    try {
      await exportApi.downloadSingle(recordType, currentId, formatKey)
      setExportDropdownOpen(false)
    } catch (err) {
      alert(err instanceof Error ? err.message : t('export.failed', { error: 'Unknown' }))
    } finally {
      setExportingFormat(null)
    }
  }

  const [rels, setRels]           = useState<Relation[]>([])
  const [relTitles, setRelTitles] = useState<Record<string, string>>({})
  const [objectStatuses, setObjectStatuses] = useState<Record<string, string>>({})
  const [addTargetType, setAddTargetType] = useState<RecordType>('object')
  const [addProcedureOpen, setAddProcedureOpen] = useState(false)
  const [genericAddOpen, setGenericAddOpen] = useState(false)
  const [completionDialog, setCompletionDialog] = useState<{ count: number; status: string } | null>(null)
  const [aiBusyField, setAiBusyField] = useState<string | null>(null)
  const [aiProposal, setAiProposal] = useState<AiProposal | null>(null)
  const [openRightsMediaId, setOpenRightsMediaId] = useState<string | null>(null)
  const [highlightedField, setHighlightedField] = useState<string | null>(null)
  const [hasStorageLocations, setHasStorageLocations] = useState(false)
  const [addLocationOpen, setAddLocationOpen] = useState(false)

  function jumpToField(name: string) {
    document.getElementById(`field-${name}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightedField(name)
    window.setTimeout(() => setHighlightedField(current => current === name ? null : current), 3000)
  }

  // Warn on browser tab close / reload
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (isDirty && !isNew) e.preventDefault() }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isDirty, isNew])

  const loadMedia = useCallback((id: string) => {
    media.list(id).then(setMediaFiles).catch(() => {})
  }, [])


  const loadSnapshots = useCallback((id: string) => {
    snapshotsApi?.list(id).then(setSnapshots).catch(() => {})
  }, [snapshotsApi])

  const loadAudit = useCallback((id: string) => {
    setAuditLoading(true)
    api.audit(id).then(setAuditEntries).catch(() => {}).finally(() => setAuditLoading(false))
  }, [api])

  const loadRelations = useCallback(async (id: string) => {
    try {
      const [fromRels, toRels] = await Promise.all([
        relationsApi.list({ from_type: recordType, from_id: id }),
        relationsApi.list({ to_type: recordType, to_id: id }),
      ])
      const loaded = [...fromRels, ...toRels]
      setRels(loaded)
      const titleMap: Record<string, string> = {}
      const objectIds: string[] = []
      for (const r of loaded) {
        const isFrom = r.from_id === id
        const targetType = isFrom ? r.to_type : r.from_type
        const targetId = isFrom ? r.to_id : r.from_id
        const label = isFrom ? r.to_label : r.from_label
        titleMap[`${targetType}/${targetId}`] = label ?? 'Nicht verfügbar'
        if (targetType === 'object') objectIds.push(targetId)
      }
      setRelTitles(titleMap)
      const statusMap: Record<string, string> = {}
      await Promise.all(objectIds.map(async targetId => {
        try {
          const rec = await objects.get(targetId)
          statusMap[targetId] = rec.collection_status ?? 'active'
        } catch {
          // target inaccessible — status badge just stays unset
        }
      }))
      setObjectStatuses(statusMap)
      if (recordType === 'object') {
        const colRel = fromRels.find(r => r.to_type === 'collection' && r.relation_type === 'member_of')
        setSelectedCollectionId(colRel ? colRel.to_id : '')
      }
    } catch {
      // silently ignore
    }
  }, [recordType])

  useEffect(() => {
    setLoading(true)
    setTitle(isNew ? NEW_TYPE_LABELS[recordType] : '…')
    setSavedId(currentId)
    setIdno('')
    setSubtype(initialSubtype ?? '')
    setSubtypesLoaded(false)
    setLat('')
    setLon('')
    setStartDate('')
    setEndDate('')
    setDueDate('')
    setReferenceNumber('')
    setStatus('draft')
    setLoadedStatus('draft')
    setCollectionStatus('active')
    setPublicWithoutPublicMembers(false)
    setSchemaIncomplete(false)
    setValues({})
    setMediaFiles([])
    setRels([])
    setRelTitles({})
    setObjectStatuses({})
    setAddProcedureOpen(false)
    setCompletionDialog(null)

    // Load available subtypes before resolving a new form's schema, so the
    // default and fixed subtype use the same schema key from the first load.
    const subtypeListP = subtypeKey
      ? subtypes.list(recordType)
      : Promise.resolve([] as RecordSubtype[])

    if (showParentCollection) {
      collections.list({ page_size: 100 }).then(res => {
        setAvailableParents(res.items.map(c => ({
          id: c.id,
          title: formatRecordLabel(c.metadata_ as Record<string, unknown>, c.idno, c.id.slice(0, 8) + '…'),
        })))
      }).catch(() => {})
    }

    if (recordType === 'object') {
      collections.list({ page_size: 100 }).then(res => {
        setAvailableCollections(res.items.map(c => ({
          id: c.id,
          title: formatRecordLabel(c.metadata_ as Record<string, unknown>, c.idno, c.id.slice(0, 8) + '…'),
        })))
      }).catch(() => {})
    }
    if (isNew && initialParentId) {
      setParentId(initialParentId)
    }

    const loadRecP = isNew ? Promise.resolve(null) : (api.get as (id: string) => Promise<AnyRecord>)(recordId!)

    Promise.all([loadRecP, subtypeListP])
      .then(async ([rec, items]) => {
        setAvailableSubtypes(items)
        setSubtypesLoaded(true)
        let recSubtype: string | undefined = isNew ? initialSubtype : undefined
        if (rec) {
          setStatus((rec as { status?: string }).status as Status)
          setLoadedStatus((rec as { status?: string }).status as Status)
          setPublicWithoutPublicMembers(
            (rec as { public_without_public_members?: boolean }).public_without_public_members ?? false
          )
          setSchemaIncomplete(Boolean(rec.schema_incomplete))
          setValues(rec.metadata_)
          setAiProvenance('ai_provenance' in rec ? rec.ai_provenance : {})
          setVersion(rec.version)
          setBaseValues(rec.metadata_ ?? {})
          const m = rec.metadata_ as Record<string, unknown>
          if (showIdno)  setIdno((rec as { idno?: string | null }).idno ?? '')
          if (subtypeKey) {
            recSubtype = String((rec as unknown as Record<string, unknown>)[subtypeKey] ?? '') || undefined
            setSubtype(recSubtype ?? '')
          }
          if (showGeo) {
            const p = rec as { lat?: number | null; lon?: number | null }
            setLat(p.lat != null ? String(p.lat) : '')
            setLon(p.lon != null ? String(p.lon) : '')
          }
          if (showCollectionStatus) {
            setCollectionStatus((rec as { collection_status?: string | null }).collection_status ?? 'active')
          }
          if (showParentCollection || showParentPlace) {
            setParentId((rec as { parent_id?: string | null }).parent_id ?? null)
          }
          if (showProcedureFields) {
            const p = rec as { start_date?: string | null; end_date?: string | null; due_date?: string | null; reference_number?: string | null }
            setStartDate(p.start_date ?? '')
            setEndDate(p.end_date ?? '')
            setDueDate(p.due_date ?? '')
            setReferenceNumber(p.reference_number ?? '')
          }
          setTitle(extractTitle(m, (rec as { idno?: string | null }).idno ?? rec.id))
        } else if (subtypeKey) {
          recSubtype = initialSubtype || items.find(item => item.is_default)?.name || (items.length === 1 ? items[0].name : undefined)
          setSubtype(recSubtype ?? '')
        }
        // Load manual lock info after record data
        if (rec && !isNew) {
          locks.get(recordType, rec.id).then(setManualLock).catch(() => {})
        }
        const fieldDefs = await schema.list(recordType, recSubtype)
        setFields(fieldDefs)
        if (!rec) {
          const scoped = fieldsForSubtype(fieldDefs, recSubtype ?? '')
          const defaults = defaultsFor(scoped)
          if (initialLabel) {
            const labelField = scoped.find(f => f.field_type === 'text' && TITLE_FIELD_NAMES.includes(f.name))
            if (labelField) defaults[labelField.name] = labelField.is_repeatable ? [initialLabel] : initialLabel
          }
          setValues(defaults)
        }

        const variantList = await formVariants.list(recordType, recSubtype).catch(() => [])
        setVariants(variantList)
        const resolved = resolveActiveVariant(variantList, user?.role ?? '', variantHint)
        setActiveVariantId(resolved?.id ?? null)
        const sectionList = await formSections.list(recordType, recSubtype).catch(() => [])
        setSections(sectionList)
        setActiveSectionId(sectionList[0]?.id ?? null)
      })
      .catch(e => setError(e.message))
      .finally(() => { setLoading(false); setIsDirty(false) })

    if (!isNew && currentId) loadRelations(currentId)
  }, [recordId, recordType, isNew, initialSubtype])

  useEffect(() => {
    if (!isNew) return
    idnoApi.next(recordType)
      .then(r => { if (r.next) setIdno(r.next) })
      .catch(() => {})
  }, [isNew, recordType])

  // Reload field definitions when subtype changes on new forms (values preserved in state)
  useEffect(() => {
    if (!isNew || !subtypeKey || !subtype) return
    schema.list(recordType, subtype).then(fieldDefs => {
      setFields(fieldDefs)
      setValues(prev => ({ ...defaultsFor(fieldsForSubtype(fieldDefs, subtype)), ...prev }))
    }).catch(() => {})
    formVariants.list(recordType, subtype).then(variantList => {
      setVariants(variantList)
      const resolved = resolveActiveVariant(variantList, user?.role ?? '', variantHint)
      setActiveVariantId(resolved?.id ?? null)
    }).catch(() => setVariants([]))
    formSections.list(recordType, subtype).then(sectionList => {
      setSections(sectionList)
      setActiveSectionId(sectionList[0]?.id ?? null)
    }).catch(() => { setSections([]); setActiveSectionId(null) })
  }, [isNew, subtype, recordType, subtypeKey])

  useEffect(() => {
    if (savedId && showMedia) loadMedia(savedId)
  }, [savedId, showMedia, loadMedia])

  // Poll until all pending uploads are processed by the Celery worker
  const hasPendingMedia = mediaFiles.some(f => f.status === 'pending')
  useEffect(() => {
    if (!savedId || !showMedia || !hasPendingMedia) return
    const timer = setInterval(() => {
      media.list(savedId).then(setMediaFiles).catch(() => {})
    }, 2500)
    return () => clearInterval(timer)
  }, [savedId, showMedia, hasPendingMedia])

  useEffect(() => {
    if (savedId && showSnapshotsForRecord) loadSnapshots(savedId)
  }, [savedId, showSnapshotsForRecord, loadSnapshots])

  useEffect(() => {
    if (!showMedia) return
    vocabularies.list()
      .then(vocabs => {
        const mt = vocabs.find(v => v.name === 'media_types')
        if (mt) return vocabularies.listTerms(mt.id)
        return []
      })
      .then(setMediaTypeTerms)
      .catch(() => {})
  }, [showMedia])

  useEffect(() => {
    vocabularies.list()
      .then(vocabs => {
        const rt = vocabs.find(v => v.name === 'relation_types')
        if (rt) {
          setRelTypeVocabId(rt.id)
          return vocabularies.listTerms(rt.id)
        }
        return []
      })
      .then(setRelTypeTerms)
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (recordType !== 'object') return
    storageLocations.list({ page_size: 1 }).then(page => setHasStorageLocations(page.total > 0)).catch(() => {})
  }, [recordType])

  async function handleAddObjectRelation(result: SearchResult) {
    if (!savedId) return
    const duplicate = rels.some(r => {
      const isFrom = r.from_id === savedId
      return (isFrom ? r.to_type : r.from_type) === 'object'
        && (isFrom ? r.to_id : r.from_id) === result.id
        && r.relation_type === 'concerns'
    })
    if (duplicate) throw new Error('Diese Beziehung besteht bereits.')
    const created = await relationsApi.create({
      from_type: recordType, from_id: savedId,
      to_type: 'object', to_id: result.id,
      relation_type: 'concerns',
    })
    setRels(prev => [...prev, created])
    setRelTitles(prev => ({ ...prev, [`object/${created.to_id}`]: result.title }))
    objects.get(result.id).then(obj => {
      setObjectStatuses(prev => ({ ...prev, [result.id]: obj.collection_status ?? 'active' }))
    }).catch(() => {})
  }

  async function handleAddProcedureRelation(selected: SearchResult) {
    if (!selected || !savedId) return
    const duplicate = rels.some(r => {
      const isFrom = r.from_id === savedId
      return (isFrom ? r.to_type : r.from_type) === 'procedure'
        && (isFrom ? r.to_id : r.from_id) === selected.id
        && r.relation_type === 'concerns'
    })
    if (duplicate) throw new Error('Diese Beziehung besteht bereits.')
    const created = await relationsApi.create({
      from_type: recordType, from_id: savedId,
      to_type: 'procedure', to_id: selected.id,
      relation_type: 'concerns',
    })
    setRels(prev => [...prev, created])
    setRelTitles(prev => ({ ...prev, [`procedure/${created.to_id}`]: selected.title }))
    setAddProcedureOpen(false)
  }

  async function handleAddGenericRelation(entry: RelationEntry) {
    if (!savedId) return
    const field = fields.find(f => f.field_type === 'relation'
      && f.settings?.target_type === addTargetType
      && f.settings?.fixed_relation_type === entry.relation_type)
    if (field) {
      throw new Error(`Diese Beziehung wird im Feld „${getLabel(field, field.name)}“ gepflegt.`)
    }
    const duplicate = rels.some(r => {
      const isFrom = r.from_id === savedId
      return (isFrom ? r.to_type : r.from_type) === addTargetType
        && (isFrom ? r.to_id : r.from_id) === entry.id
        && r.relation_type === entry.relation_type
    })
    if (duplicate) throw new Error('Diese Beziehung besteht bereits.')
    const created = await relationsApi.create({
      from_type: recordType,
      from_id: savedId,
      to_type: addTargetType,
      to_id: entry.id,
      relation_type: entry.relation_type,
    })
    setRels(prev => [...prev, created])
    setRelTitles(prev => ({ ...prev, [`${addTargetType}/${entry.id}`]: entry.label }))
    setGenericAddOpen(false)
  }

  async function handleAddLocationRelation(entry: RelationEntry) {
    if (!savedId) return
    const duplicate = rels.some(r => {
      const isFrom = r.from_id === savedId
      return (isFrom ? r.to_type : r.from_type) === 'storage_location'
        && (isFrom ? r.to_id : r.from_id) === entry.id
        && r.relation_type === entry.relation_type
    })
    if (duplicate) throw new Error('Diese Beziehung besteht bereits.')
    const created = await relationsApi.create({
      from_type: recordType,
      from_id: savedId,
      to_type: 'storage_location',
      to_id: entry.id,
      relation_type: entry.relation_type,
    })
    setRels(prev => [...prev, created])
    setRelTitles(prev => ({ ...prev, [`storage_location/${entry.id}`]: entry.label }))
    setAddLocationOpen(false)
  }

  async function handleDeleteRelation(id: string) {
    setConfirmState({
      message: 'Relation wirklich löschen?',
      confirmLabel: 'Löschen',
      danger: true,
      onConfirm: async () => {
        try {
          await relationsApi.delete(id)
          const rel = rels.find(r => r.id === id)
          setRels(prev => prev.filter(r => r.id !== id))
          if (rel) {
            const targetId = rel.from_id === savedId ? rel.to_id : rel.from_id
            setObjectStatuses(prev => { const next = { ...prev }; delete next[targetId]; return next })
          }
        } catch (e) { alert((e as Error).message) }
        finally { setConfirmState(null) }
      },
    })
  }

  async function handleLockToggle() {
    if (!currentId || lockLoading) return
    setLockLoading(true)
    try {
      if (manualLock) {
        if (manualLock.locked_by_email === user?.email) {
          await locks.release(recordType, currentId)
          setManualLock(null)
        } else if (user?.role === 'admin' || user?.role === 'superuser') {
          await locks.forceUnlock(recordType, currentId)
          setManualLock(null)
        }
      } else {
        setLockReason('')
        setLockExpires('')
        setLockModalError(null)
        setShowLockModal(true)
      }
    } catch (e) { setError((e as Error).message) }
    finally { setLockLoading(false) }
  }

  async function handleLockSubmit() {
    if (!currentId) return
    setLockLoading(true)
    setLockModalError(null)
    try {
      const lock = await locks.set(recordType, currentId, lockReason, lockExpires ? new Date(lockExpires + 'T23:59:59').toISOString() : undefined)
      setManualLock(lock)
      setShowLockModal(false)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Fehler beim Sperren'
      setLockModalError(msg)
    } finally {
      setLockLoading(false)
    }
  }

  // All user-triggered value mutations go through this wrapper to mark the form dirty
  const setValuesDirty: typeof setValues = (fn) => { setValues(fn); setIsDirty(true) }

  // Links to related records: ask before discarding unsaved changes. Modifier clicks
  // (new tab/window) are left to the browser since they don't leave this form.
  function handleRecordLinkClick(e: React.MouseEvent, type: string, id: string) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    if (isDirty) {
      setPendingRecordNav({ type, id })
      setShowDiscardModal(true)
      return
    }
    navigateToRecord(type, id)
  }

  function renderRecordLink(type: string, id: string, label: React.ReactNode, style?: CSSProperties) {
    const route = TYPE_ROUTES[type]
    // Quick-create runs inside a modal; navigating away would leave it orphaned.
    if (!route || quickCreate) return <span style={style}>{label}</span>
    return (
      <a
        href={`#${route}/${id}`}
        onClick={e => handleRecordLinkClick(e, type, id)}
        style={{ color: 'inherit', textDecoration: 'none', cursor: 'pointer', ...style }}
        onMouseEnter={e => (e.currentTarget.style.textDecoration = 'underline')}
        onMouseLeave={e => (e.currentTarget.style.textDecoration = 'none')}
      >
        {label}
      </a>
    )
  }

  /** Vocabulary chip text; for users who manage vocabularies it links to the term (e.g. to add a URI). */
  function renderVocabTermLabel(field: FieldDefinition, entry: VocabEntry): React.ReactNode {
    const vocabId = field.settings?.vocabulary_id as string | undefined
    if (!vocabId || !features.includes('vocab_terms') || quickCreate) return entry.label
    return (
      <a
        href={`#vocab/${vocabId}/${entry.id}`}
        onClick={e => handleRecordLinkClick(e, 'vocab', `${vocabId}/${entry.id}`)}
        title={t('vocabTermOpen')}
        style={{ color: 'inherit', textDecoration: 'none', cursor: 'pointer' }}
        onMouseEnter={e => (e.currentTarget.style.textDecoration = 'underline')}
        onMouseLeave={e => (e.currentTarget.style.textDecoration = 'none')}
      >
        {entry.label}
      </a>
    )
  }

  function closeDiscardModal() {
    setShowDiscardModal(false)
    setPendingRecordNav(null)
  }

  // Manual edits invalidate the KI-Assistent disclosure for that field path;
  // only the explicit AI-apply call sites re-add an entry (see markAiProvenance).
  function clearAiProvenance(path: string) {
    setAiProvenance(prev => {
      if (!(path in prev)) return prev
      const next = { ...prev }
      delete next[path]
      return next
    })
  }
  function markAiProvenance(path: string, model: string) {
    setAiProvenance(prev => ({ ...prev, [path]: { model, at: new Date().toISOString() } }))
  }
  function setField(name: string, value: unknown) { setValuesDirty(v => ({ ...v, [name]: value })); clearAiProvenance(name) }
  function addRepeat(name: string) {
    const cur = (values[name] as string[] | undefined) ?? []
    setValuesDirty(v => ({ ...v, [name]: [...cur, ''] }))
    clearAiProvenance(name)
  }
  function removeRepeat(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as string[]) ?? []).filter((_, i) => i !== idx) }))
    clearAiProvenance(name)
  }
  function updateRepeat(name: string, idx: number, val: string) {
    const cur = [...((values[name] as string[]) ?? [])]
    cur[idx] = val
    setValuesDirty(v => ({ ...v, [name]: cur }))
    clearAiProvenance(name)
  }
  function updateTranslatable(name: string, lang: string, val: string) {
    // A field can be toggled is_translatable after records already hold a legacy
    // plain-string value for it; the backend migrates existing records on that
    // toggle (#399), but defend here too so a stray non-object value can never be
    // spread into per-character keys instead of per-language ones.
    const current = values[name]
    const cur = { ...(current && typeof current === 'object' && !Array.isArray(current) ? (current as Record<string, string>) : {}) }
    cur[lang] = val
    setValuesDirty(v => ({ ...v, [name]: cur }))
    clearAiProvenance(name)
    clearAiProvenance(`${name}.${lang}`)
  }
  function removeTranslatable(name: string, lang: string) {
    const cur = { ...((values[name] as Record<string, string>) ?? {}) }
    delete cur[lang]
    setValuesDirty(v => ({ ...v, [name]: cur }))
    clearAiProvenance(name)
    clearAiProvenance(`${name}.${lang}`)
  }

  type PidEntry = { value: string; label: string }

  function addUrl(name: string) {
    const cur = (values[name] as PidEntry[] | undefined) ?? []
    setValuesDirty(v => ({ ...v, [name]: [...cur, { value: '', label: '' }] }))
  }
  function removeUrl(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as PidEntry[]) ?? []).filter((_, i) => i !== idx) }))
  }
  function updateUrl(name: string, idx: number, key: 'value' | 'label', val: string) {
    const cur = [...((values[name] as PidEntry[] | undefined) ?? [])]
    cur[idx] = { ...cur[idx], [key]: val }
    setValuesDirty(v => ({ ...v, [name]: cur }))
  }

  async function mintPid(fieldName: string, repeatable: boolean) {
    if (!savedId) return
    setRegisteringPidField(fieldName)
    try {
      const result = await pids.mint({
        record_type: recordType,
        record_id: savedId,
        field_name: fieldName,
      })
      if (repeatable) {
        const cur = (values[fieldName] as PidEntry[] | undefined) ?? []
        setField(fieldName, [...cur, result.value])
      } else {
        setField(fieldName, result.value)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setRegisteringPidField(null)
    }
  }

  function setAuthority(name: string, val: AuthorityEntry | null) {
    setValuesDirty(v => ({ ...v, [name]: val ?? undefined }))
  }
  function addAuthority(name: string, val: AuthorityEntry) {
    const cur = (values[name] as AuthorityEntry[] | undefined) ?? []
    setValuesDirty(v => ({ ...v, [name]: [...cur, val] }))
    setAddingRepeatableField(null)
  }
  function removeAuthority(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as AuthorityEntry[]) ?? []).filter((_, i) => i !== idx) }))
  }

  function setVocab(name: string, val: VocabEntry | null) {
    setValuesDirty(v => ({ ...v, [name]: val ?? undefined }))
  }
  function addFreeVocab(name: string, val: string) {
    if (!val.trim()) return
    const cur = (values[name] as string[] | undefined) ?? []
    setValuesDirty(v => ({ ...v, [name]: [...cur, val.trim()] }))
    setAddingRepeatableField(null)
  }
  function removeFreeVocab(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as string[]) ?? []).filter((_, i) => i !== idx) }))
  }

  function addVocab(name: string, val: VocabEntry) {
    const cur = (values[name] as VocabEntry[] | undefined) ?? []
    setValuesDirty(v => ({ ...v, [name]: [...cur, val] }))
    setAddingRepeatableField(null)
  }
  function removeVocab(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as VocabEntry[]) ?? []).filter((_, i) => i !== idx) }))
  }

  type GroupInstance = Record<string, unknown>
  function addGroupInstance(name: string) {
    const cur = (values[name] as GroupInstance[] | undefined) ?? []
    setValuesDirty(v => ({ ...v, [name]: [...cur, {}] }))
  }
  function removeGroupInstance(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as GroupInstance[]) ?? []).filter((_, i) => i !== idx) }))
  }
  function updateGroupSubField(name: string, idx: number, subName: string, val: unknown) {
    const cur = [...((values[name] as GroupInstance[]) ?? [])]
    cur[idx] = { ...cur[idx], [subName]: val }
    setValuesDirty(v => ({ ...v, [name]: cur }))
    clearAiProvenance(`${name}.${idx}.${subName}`)
  }
  function removeGroupSubFieldLegacyKey(groupName: string, idx: number, legacyKey: string) {
    const cur = [...((values[groupName] as GroupInstance[]) ?? [])]
    if (cur[idx]) {
      const nextInst = { ...cur[idx] }
      delete nextInst[legacyKey]
      cur[idx] = nextInst
      setValuesDirty(v => ({ ...v, [groupName]: cur }))
    }
  }

  function renderSubFieldInput(
    sf: FieldDefinition,
    val: unknown,
    onChange: (v: unknown) => void,
    disabled: boolean,
    inputId: string,
    labelId: string,
  ) {
    switch (sf.field_type) {
      case 'boolean':
        return (
          <label className="form-checkbox">
            <input type="checkbox" className="ck" checked={Boolean(val)} onChange={e => onChange(e.target.checked)} disabled={disabled} />
            <span style={{ fontSize: 13 }}>{sf.label.de || sf.name}</span>
          </label>
        )
      case 'number':
        return (
          <NumberInput
            id={inputId}
            value={val}
            onChange={onChange}
            disabled={disabled}
            placeholder={t('numberInput.placeholder')}
          />
        )
      case 'date':
        return <DateInput id={inputId} value={(val as string) ?? ''} onChange={onChange} disabled={disabled} field={sf} />
      case 'vocab':
        return (
          <VocabInput
            id={inputId}
            vocabId={(sf.settings?.vocabulary_id as string) ?? ''}
            value={(val as VocabEntry | undefined) ?? null}
            onChange={v => onChange(v ?? undefined)}
            disabled={disabled}
          />
        )
      case 'vocab_free':
        return (
          <VocabFreeInput
            id={inputId}
            vocabId={(sf.settings?.vocabulary_id as string) ?? ''}
            value={(val as string) ?? ''}
            onChange={v => onChange(v)}
            disabled={disabled}
          />
        )
      case 'relation':
        return val ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {renderRecordLink((sf.settings?.target_type as string) ?? '', (val as RelationEntry).id, (val as RelationEntry).label, { flex: 1 })}
            <button className="btn sm ico gh" onClick={() => onChange(undefined)} disabled={disabled} title={t('remove')} aria-label={t('remove')}><X size={10} /></button>
          </div>
        ) : (
          <RelationInput
            id={inputId}
            targetType={(sf.settings?.target_type as RecordType) ?? ''}
            targetSubtype={sf.settings?.target_subtype as string | undefined}
            relTypeVocabId={(sf.settings?.relation_type_vocab as string | undefined) ?? relTypeVocabId}
            fixedRelationType={sf.settings?.fixed_relation_type as string | undefined}
            fromType={recordType}
            onAdd={entry => onChange(entry)}
            disabled={disabled}
          />
        )
      case 'authority':
        return (
          <AuthorityInput
            id={inputId}
            source={(sf.settings?.source as string) ?? ''}
            value={(val as AuthorityEntry | undefined) ?? null}
            onChange={value => onChange(value ?? undefined)}
            disabled={disabled}
          />
        )
      case 'richtext':
        return <RichTextEditor ariaLabelledBy={labelId} value={(val as string) ?? ''} onChange={v => onChange(v)} placeholder={getLabel(sf, sf.name)} disabled={disabled} />
      case 'file':
        return (
          <FileField
            id={inputId}
            recordType={recordType as AttachmentRecordType}
            recordId={savedId}
            repeatable={sf.is_repeatable}
            value={val as AttachmentRef | AttachmentRef[] | undefined}
            onChange={onChange}
            disabled={disabled}
          />
        )
      case 'geo':
        return <GeoInput ariaLabelledBy={labelId} value={val as GeoEntry | undefined} onChange={onChange} disabled={disabled} />
      case 'url': {
        const entry = (val as PidEntry | undefined) ?? { value: '', label: '' }
        return (
          <div style={{ display: 'flex', gap: 6 }}>
            <input id={inputId} className="fld mono" type="url" value={entry.value} style={{ flex: 2 }}
              onChange={e => onChange({ ...entry, value: e.target.value })}
              placeholder="https://…" disabled={disabled} />
            <input className="fld" value={entry.label} style={{ flex: 1 }}
              aria-label={`${getLabel(sf, sf.name)} – ${t('url.linkLabel')}`}
              onChange={e => onChange({ ...entry, label: e.target.value })}
              placeholder={t('url.linkLabel')} disabled={disabled} />
          </div>
        )
      }
      default:
        return <input id={inputId} className="fld" value={(val as string) ?? ''} onChange={e => onChange(e.target.value)} disabled={disabled} placeholder={getLabel(sf, sf.name)} />
    }
  }

  function addRelationEntry(name: string, entry: RelationEntry) {
    const cur = (values[name] as RelationEntry[] | undefined) ?? []
    if (cur.some(item => item.id === entry.id && item.relation_type === entry.relation_type)) {
      throw new Error('Diese Beziehung besteht bereits.')
    }
    setValuesDirty(v => ({ ...v, [name]: [...cur, entry] }))
  }
  function removeRelationEntry(name: string, idx: number) {
    setValuesDirty(v => ({ ...v, [name]: ((v[name] as RelationEntry[]) ?? []).filter((_, i) => i !== idx) }))
  }

  function isEmptyValue(val: unknown): boolean {
    return val === null || val === undefined || val === '' ||
      (Array.isArray(val) && val.length === 0) ||
      (typeof val === 'object' && val !== null && Object.keys(val).length === 0)
  }

  function validateFields(): { errors: Record<string, string>; warnings: Record<string, string> } {
    const errors: Record<string, string> = {}
    const warnings: Record<string, string> = {}
    const addRequired = (key: string, message: string) => {
      if (isDraftStatus) warnings[key] = message
      else errors[key] = message
    }
    // idno is required for all record types
    if (!idno.trim()) {
      addRequired('__idno', 'ID-Nr. ist ein Pflichtfeld.')
    }
    // A fixed relation subtype is structural in quick-create, so drafts must not bypass it.
    const validConfiguredSubtype = availableSubtypes.some(item => item.name === subtype)
    if (quickCreate && lockSubtype && !validConfiguredSubtype) {
      errors.__subtype = t('subtypeInvalid')
    } else if (isNew && availableSubtypes.length > 0 && !validConfiguredSubtype) {
      errors.__subtype = t('subtypeRequired')
    }
    for (const f of fields) {
      if (f.name === 'idno') continue
      const val = values[f.name]

      // Required field check (all types)
      if (f.is_required && isEmptyValue(val)) {
        addRequired(f.name, `Feld '${getLabel(f, f.name)}' ist ein Pflichtfeld.`)
        continue
      }

      if (val === undefined || val === null || val === '') continue

      // Group field validation
      if (f.field_type === 'group') {
        const instances = (val as Record<string, unknown>[] | undefined) ?? []
        if (f.is_required && instances.length === 0) {
          addRequired(f.name, `Feld '${getLabel(f, f.name)}' muss mindestens einen Eintrag haben.`)
          continue
        }
        for (let idx = 0; idx < instances.length; idx++) {
          const instance = instances[idx]
          for (const sf of (f.children ?? [])) {
            const sv = instance[sf.name]
            if (sf.is_required && isEmptyValue(sv)) {
              addRequired(
                `${f.name}.${sf.name}:${idx}`,
                `Feld '${getLabel(sf, sf.name)}' (Eintrag ${idx + 1}) ist ein Pflichtfeld.`
              )
            }
            if (sv !== undefined && sv !== null && sv !== '' &&
                sf.field_type === 'text' && sf.settings?.validation_regex) {
              const regex = sf.settings.validation_regex as string
              try {
                if (!new RegExp(regex).test(String(sv))) {
                  errors[`${f.name}.${sf.name}:${idx}`] =
                    `Feld '${getLabel(sf, sf.name)}' (Eintrag ${idx + 1}): Eingabe entspricht nicht dem erwarteten Format.`
                }
              } catch {
                // invalid regex on backend, ignore
              }
            }
            if (sf.field_type === 'date' && typeof sv === 'string' && sv && !isValidDateInput(sv)) {
              errors[`${f.name}.${sf.name}:${idx}`] =
                `Feld '${getLabel(sf, sf.name)}' (Eintrag ${idx + 1}): Ungültiges Datum`
            }
            if (!isEmptyValue(sv) && sf.field_type === 'authority') {
              const entry = typeof sv === 'object' && sv !== null && !Array.isArray(sv)
                ? sv as Partial<AuthorityEntry>
                : null
              const key = `${f.name}.${sf.name}:${idx}`
              if (!entry?.source || !entry.external_id || !entry.label) {
                errors[key] = `Feld '${getLabel(sf, sf.name)}' (Eintrag ${idx + 1}) enthält keinen gültigen Normdateneintrag.`
              } else if (entry.source !== sf.settings?.source) {
                errors[key] = `Feld '${getLabel(sf, sf.name)}' (Eintrag ${idx + 1}) verwendet die falsche Normdaten-Quelle.`
              }
            }
          }
        }
        continue
      }

      // Repeatable fields: must be a non-empty list when required
      if (f.is_repeatable) {
        const arr = Array.isArray(val) ? val : []
        if (f.is_required && arr.length === 0) {
          addRequired(f.name, `Feld '${getLabel(f, f.name)}' muss mindestens einen Wert haben.`)
          continue
        }
        // Validate each item
        for (let i = 0; i < arr.length; i++) {
          const item = arr[i]
          if (f.field_type === 'date' && typeof item === 'string' && item) {
            if (!isValidDateInput(item)) {
              errors[f.name] = INVALID_DATE_MESSAGE
              break
            }
          }
          if (f.field_type === 'number' && item !== '' && item != null) {
            if (!isValidNumberInput(item)) {
              errors[f.name] = 'Ungültige Zahl. Erlaubt: Ganze Zahlen und Dezimalzahlen (z.B. 42 oder 10.000,65)'
              break
            }
          }
          if (f.field_type === 'text' && f.settings?.validation_regex && typeof item === 'string' && item) {
            const regex = f.settings.validation_regex as string
            try {
              if (!new RegExp(regex).test(item)) {
                errors[f.name] = 'Eingabe entspricht nicht dem erwarteten Format.'
                break
              }
            } catch {
              // invalid regex on backend, ignore
            }
          }
          if (f.field_type === 'url' && item && typeof item === 'object' && !Array.isArray(item) && (item as PidEntry).value) {
            if (!isHttpUrlString((item as PidEntry).value)) {
              errors[f.name] = 'Ungültige URL. Erlaubt sind vollständige http(s)-Adressen.'
              break
            }
          }
        }
        continue
      }

      // Non-repeatable field validation
      if (f.field_type === 'date') {
        const v = val as string
        if (v && !isValidDateInput(v)) {
          errors[f.name] = INVALID_DATE_MESSAGE
        }
      }
      if (f.field_type === 'number' && val !== '' && val != null) {
        if (!isValidNumberInput(val)) {
          errors[f.name] = 'Ungültige Zahl. Erlaubt: Ganze Zahlen und Dezimalzahlen (z.B. 42 oder 10.000,65)'
        }
      }
      if (f.field_type === 'text' && f.settings?.validation_regex) {
        const regex = f.settings.validation_regex as string
        const v = val as string
        if (v) {
          try {
            if (!new RegExp(regex).test(v)) {
              errors[f.name] = 'Eingabe entspricht nicht dem erwarteten Format.'
            }
          } catch {
            // invalid regex on backend, ignore
          }
        }
      }
      if (f.field_type === 'url' && val && typeof val === 'object' && !Array.isArray(val) && (val as PidEntry).value) {
        if (!isHttpUrlString((val as PidEntry).value)) {
          errors[f.name] = 'Ungültige URL. Erlaubt sind vollständige http(s)-Adressen.'
        }
      }
    }
    return { errors, warnings }
  }

  function validateSingleField(field: FieldDefinition): { level: 'error' | 'warning'; message: string } | null {
    if (field.name === 'idno') return null
    const val = values[field.name]
    if (field.is_required && isEmptyValue(val)) {
      return {
        level: isDraftStatus ? 'warning' : 'error',
        message: `Feld '${getLabel(field, field.name)}' ist ein Pflichtfeld.`,
      }
    }
    if (val === undefined || val === null || val === '') return null
    if (field.field_type === 'date') {
      const v = val as string
      if (v && !isValidDateInput(v)) {
        return { level: 'error', message: INVALID_DATE_MESSAGE }
      }
    }
    if (field.field_type === 'number') {
      if (!isValidNumberInput(val)) {
        return { level: 'error', message: 'Ungültige Zahl. Erlaubt: Ganze Zahlen und Dezimalzahlen (z.B. 42 oder 10.000,65)' }
      }
    }
    if (field.field_type === 'text' && field.settings?.validation_regex) {
      const regex = field.settings.validation_regex as string
      const v = val as string
      if (v) {
        try {
          if (!new RegExp(regex).test(v)) {
            return { level: 'error', message: 'Eingabe entspricht nicht dem erwarteten Format.' }
          }
        } catch {
          // ignore
        }
      }
    }
    if (field.field_type === 'url' && val && typeof val === 'object' && !Array.isArray(val) && (val as PidEntry).value) {
      if (!isHttpUrlString((val as PidEntry).value)) {
        return { level: 'error', message: 'Ungültige URL. Erlaubt sind vollständige http(s)-Adressen.' }
      }
    }
    return null
  }

  function handleFieldBlur(field: FieldDefinition) {
    const result = validateSingleField(field)
    setFieldErrors(prev => {
      const next = { ...prev }
      if (result?.level === 'error') next[field.name] = result.message
      else delete next[field.name]
      return next
    })
    setFieldWarnings(prev => {
      const next = { ...prev }
      if (result?.level === 'warning') next[field.name] = result.message
      else delete next[field.name]
      return next
    })
  }

  async function runAIForField(field: FieldDefinition) {
    const aiConfig = getFieldAiConfig(field)
    const targetId = savedId ?? currentId
    if (!aiConfig || !targetId) return
    const currentValue = values[field.name]
    setAiBusyField(field.name)
    setError(null)
    try {
      const result = await ai.complete({
        field_definition_id: field.id,
        record_type: recordType,
        record_id: targetId,
      })
      setAiProposal({ field, currentValue, suggestedValue: result.value, model: result.model })
      if (result.warning) {
        setError(t('ai.warning', { label: getLabel(field, field.name), warning: result.warning }))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAiBusyField(null)
    }
  }


  function applyAiTranslation(field: FieldDefinition, targetLanguage: string, value: unknown, model: string | null) {
    setValuesDirty(previous => ({
      ...previous,
      [field.name]: {
        ...((previous[field.name] as Record<string, string> | undefined) ?? {}),
        [targetLanguage]: String(value),
      },
    }))
    if (model) markAiProvenance(`${field.name}.${targetLanguage}`, model)
    clearAiProvenance(field.name)
    clearFieldFeedback(field.name)
  }

  async function runAITranslation(field: FieldDefinition, sourceLanguage: string, targetLanguage: string) {
    const targetId = savedId ?? currentId
    if (!targetId) return
    const valuesByLanguage = (values[field.name] as Record<string, string> | undefined) ?? {}
    const sourceValue = valuesByLanguage[sourceLanguage] ?? ''
    if (!sourceValue.trim()) return
    setAiBusyField(`${field.name}.${targetLanguage}`)
    setError(null)
    try {
      const result = await ai.translate({
        field_definition_id: field.id,
        record_type: recordType,
        record_id: targetId,
        source_language: sourceLanguage,
        target_language: targetLanguage,
        source_value: sourceValue,
      })
      const currentValue = valuesByLanguage[targetLanguage] ?? ''
      setAiProposal({
        field,
        currentValue,
        suggestedValue: result.value,
        model: result.model,
        translation: { sourceLanguage, targetLanguage },
      })
      if (result.warning) {
        setError(t('ai.warning', { label: getLabel(field, field.name), warning: result.warning }))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAiBusyField(null)
    }
  }

  async function runAIForGroupSubField(group: FieldDefinition, field: FieldDefinition, groupIndex: number) {
    const aiConfig = getFieldAiConfig(field)
    const targetId = savedId ?? currentId
    if (!aiConfig || !targetId) return
    const instance = ((values[group.name] as GroupInstance[] | undefined) ?? [])[groupIndex]
    const currentValue = instance?.[field.name]
    const busyKey = `${group.name}:${groupIndex}:${field.name}`
    setAiBusyField(busyKey)
    setError(null)
    try {
      const result = await ai.complete({
        field_definition_id: field.id,
        record_type: recordType,
        record_id: targetId,
        group_index: groupIndex,
        group_instance: instance,
      })
      setAiProposal({ field, currentValue, suggestedValue: result.value, model: result.model, group: { name: group.name, index: groupIndex } })
      if (result.warning) {
        setError(t('ai.warning', { label: getLabel(field, field.name), warning: result.warning }))
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setAiBusyField(null)
    }
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    setSaveNotice(null)
    const validation = validateFields()
    if (Object.keys(validation.errors).length > 0) {
      console.log('[Katalon] Validierungsfehler beim Speichern:', validation.errors)
      setFieldErrors(validation.errors)
      setFieldWarnings(validation.warnings)
      selectSectionForField(Object.keys(validation.errors)[0].split(/[.:]/)[0])
      setSaving(false)
      setError('Bitte korrigieren Sie die markierten Felder.')
      return
    }
    setFieldErrors({})
    setFieldWarnings(validation.warnings)
    try {
      const cleanMetadata = sanitizeMetadataForSave(values, fields)
      const completingProcedure = showProcedureFields && !isNew && loadedStatus !== 'completed' && status === 'completed'
      const payload: Record<string, unknown> = {
        status: quickCreate ? 'draft' : completingProcedure ? loadedStatus : status,
        metadata_: cleanMetadata,
        ai_provenance: aiProvenance,
      }
      if (showIdno)   payload.idno = idno || null
      if (subtypeKey) payload[subtypeKey] = subtype
      if (showCollectionStatus) payload.collection_status = collectionStatus
      if (showParentCollection || showParentPlace) payload.parent_id = parentId || null
      if (showGeo) {
        payload.lat = lat ? parseFloat(lat) : null
        payload.lon = lon ? parseFloat(lon) : null
      }
      if (showProcedureFields) {
        payload.start_date = startDate || null
        payload.end_date = endDate || null
        payload.due_date = dueDate || null
        payload.reference_number = referenceNumber || null
      }
      async function syncCollectionMembership(objectId: string) {
        if (recordType !== 'object') return
        const existing = rels.find(r => r.from_id === objectId && r.to_type === 'collection' && r.relation_type === 'member_of')
        const existingTarget = existing?.to_id ?? null
        const desired = selectedCollectionId || null
        if (existingTarget === desired) return
        if (existing) await relationsApi.delete(existing.id)
        if (desired) {
          const created = await relationsApi.create({
            from_type: 'object', from_id: objectId,
            to_type: 'collection', to_id: desired,
            relation_type: 'member_of',
          })
          setRels(prev => [...prev.filter(r => r.id !== existing?.id), created])
        } else {
          setRels(prev => prev.filter(r => r.id !== existing?.id))
        }
      }


      if (isNew) {
        const created = await (api.create as (d: typeof payload) => Promise<AnyRecord>)(payload)
        if (quickCreate) {
          onCreated?.(created)
          return
        }
        setSavedId(created.id)
        setLoadedStatus((created as { status?: string }).status as Status)
        setSchemaIncomplete(Boolean(created.schema_incomplete))
        onSaved?.(created.id)
        if (showMedia) loadMedia(created.id)
        await syncCollectionMembership(created.id)
        setIsDirty(false)
        setSaveOk(true)
        setSaveNotice(
          Object.keys(validation.warnings).length > 0
            ? 'Entwurf gespeichert mit Validierungshinweisen.'
            : `${label} gespeichert.${showMedia ? ' Bilder können jetzt hochgeladen werden.' : ''}`
        )
        setTimeout(() => setSaveOk(false), 3000)
      } else {
        try {
          const updated = await (api.update as (id: string, d: typeof payload, v?: number) => Promise<AnyRecord>)(recordId!, payload, version ?? undefined)
          setVersion(updated.version)
          setSchemaIncomplete(Boolean(updated.schema_incomplete))
          setBaseValues(payload.metadata_ as Record<string, unknown>)
        } catch (e) {
          if (e instanceof VersionConflictError) {
            await resolveConflict(payload)
            return
          }
          throw e
        }
        await syncCollectionMembership(recordId!)
        if (completingProcedure) {
          const objectCount = rels.filter(r => {
            const targetType = r.from_id === recordId ? r.to_type : r.from_type
            return targetType === 'object'
          }).length
          const suggested = PROCEDURE_COMPLETION_STATUS[subtype] ?? null
          if (objectCount > 0 && suggested) {
            setCompletionDialog({ count: objectCount, status: suggested })
          } else {
            await completeProcedure(null)
          }
        } else {
          setLoadedStatus(status)
        }
        setIsDirty(false)
        setSaveOk(true)
        setSaveNotice(
          Object.keys(validation.warnings).length > 0
            ? 'Entwurf gespeichert mit Validierungshinweisen.'
            : 'Änderungen gespeichert.'
        )
        setTimeout(() => setSaveOk(false), 3000)
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // Save hit a 409: fetch the current server state and do a 3-way merge
  // (base = as loaded, server = A's change, mine = B's edits) per metadata field.
  // Only genuine both-sides-changed fields are shown to the user.
  async function resolveConflict(payload: Record<string, unknown>) {
    const server = await (api.get as (id: string) => Promise<AnyRecord>)(recordId!)
    const serverMeta = (server.metadata_ ?? {}) as Record<string, unknown>
    const merged: Record<string, unknown> = {}
    const items: ConflictItem[] = []
    const names = new Set<string>([
      ...Object.keys(baseValues),
      ...Object.keys(serverMeta),
      ...Object.keys(values),
    ])
    for (const name of names) {
      const base = baseValues[name]
      const srv = serverMeta[name]
      const mine = values[name]
      if (valuesEqual(mine, srv)) { merged[name] = mine; continue }   // both agree
      if (valuesEqual(mine, base)) { merged[name] = srv; continue }   // only A changed
      if (valuesEqual(srv, base)) { merged[name] = mine; continue }   // only B changed
      const f = fields.find(fd => fd.name === name)
      items.push({ name, label: f ? getLabel(f.label) : name, server: srv, mine })
    }
    if (items.length === 0) {
      await commitMerge(payload, merged, server.version)
      return
    }
    setConflict({ items, autoMerged: merged, serverVersion: server.version, basePayload: payload })
  }

  async function commitMerge(
    payload: Record<string, unknown>,
    mergedMetadata: Record<string, unknown>,
    serverVersion: number,
  ) {
    setSaving(true)
    setError(null)
    try {
      const cleanMerged = sanitizeMetadataForSave(mergedMetadata, fields)
      const finalPayload = { ...payload, metadata_: cleanMerged }
      const updated = await (api.update as (id: string, d: typeof finalPayload, v?: number) => Promise<AnyRecord>)(recordId!, finalPayload, serverVersion)
      setValues(cleanMerged)
      setBaseValues(cleanMerged)
      setVersion(updated.version)
      setLoadedStatus((updated as { status?: string }).status as Status)
      setSchemaIncomplete(Boolean(updated.schema_incomplete))
      setConflict(null)
      setIsDirty(false)
      setSaveOk(true)
      setSaveNotice('Konflikt gelöst – Änderungen gespeichert.')
      setTimeout(() => setSaveOk(false), 3000)
    } catch (e) {
      if (e instanceof VersionConflictError) {
        // Yet another save landed in between — recompute against the newest state.
        await resolveConflict(payload)
        return
      }
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function completeProcedure(collectionStatus: string | null) {
    if (!recordId) return
    setSaving(true)
    setError(null)
    try {
      await procedures.complete(recordId, collectionStatus)
      setStatus('completed')
      setLoadedStatus('completed')
      setCompletionDialog(null)
      setIsDirty(false)
      setSaveOk(true)
      setTimeout(() => setSaveOk(false), 3000)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function handleUpload(files: File[]) {
    if (!savedId || files.length === 0) return
    setUploading(true)
    setUploadError(null)
    const errors: string[] = []
    for (let i = 0; i < files.length; i++) {
      setUploadProgress({ done: i, total: files.length, fraction: 0, phase: 'sending' })
      try {
        const uploaded = await media.upload(savedId, files[i], fraction =>
          setUploadProgress({ done: i, total: files.length, fraction, phase: fraction >= 1 ? 'processing' : 'sending' }))
        setMediaFiles(prev => [...prev, uploaded])
      } catch (e) {
        errors.push(`${files[i].name}: ${(e as Error).message}`)
      }
    }
    setUploadProgress(null)
    setUploading(false)
    if (errors.length > 0) setUploadError(errors.join('; '))
  }

  async function handleMediaRights(mediaId: string, data: { license_uri?: string | null; rights_holder?: { name: string; uri?: string } | null; credit_line?: string | null }) {
    if (!savedId) return
    try {
      const updated = await media.patch(savedId, mediaId, data)
      setMediaFiles(prev => prev.map(f => f.id === mediaId ? updated : f))
    } catch (e) {
      alert((e as Error).message)
    }
  }

  async function handleDeleteMedia(mediaId: string) {
    if (!savedId) return
    setConfirmState({
      message: 'Medium wirklich löschen?',
      confirmLabel: 'Löschen',
      danger: true,
      onConfirm: async () => {
        try {
          await media.delete(savedId, mediaId)
          setMediaFiles(prev => prev.filter(f => f.id !== mediaId))
        } catch (e) {
          alert((e as Error).message)
        } finally {
          setConfirmState(null)
        }
      },
    })
  }

  async function handleDownloadPreservationBag() {
    if (!savedId) return
    try {
      await preservationApi.downloadBag(savedId)
    } catch (e) {
      alert((e as Error).message)
    }
  }

  async function handleSetPrimary(mediaId: string) {
    if (!savedId) return
    try {
      await media.patch(savedId, mediaId, { is_primary: true })
      setMediaFiles(prev => prev.map(f => ({ ...f, is_primary: f.id === mediaId })))
    } catch (e) {
      alert((e as Error).message)
    }
  }

  async function handleToggleMediaPublic(mediaId: string, isPublic: boolean) {
    if (!savedId) return
    try {
      const updated = await media.patch(savedId, mediaId, { is_public: isPublic })
      setMediaFiles(prev => prev.map(f => f.id === mediaId ? { ...f, is_public: updated.is_public } : f))
    } catch (e) {
      alert((e as Error).message)
    }
  }

  async function handleSetMediaType(mediaId: string, mediaType: string | null) {
    if (!savedId) return
    try {
      const updated = await media.patch(savedId, mediaId, { media_type: mediaType })
      setMediaFiles(prev => prev.map(f => f.id === mediaId ? { ...f, media_type: updated.media_type } : f))
    } catch (e) {
      alert((e as Error).message)
    }
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) handleUpload(files)
    e.target.value = ''
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length > 0) handleUpload(files)
  }

  if (loading) {
    return (
      <div className="scroll">
        <div className="empty" style={{ paddingTop: 80 }}>Lade…</div>
      </div>
    )
  }

  const hasSavedId   = Boolean(savedId)
  const justCreated  = isNew && hasSavedId
  const showTwoCol   = !quickCreate && (showMedia || !isNew)
  const objectRels = showProcedureFields ? rels.filter(r => (r.from_id === savedId ? r.to_type : r.from_type) === 'object') : []
  const procedureRels = showCollectionStatus ? rels.filter(r => (r.from_id === savedId ? r.to_type : r.from_type) === 'procedure') : []
  const showStorageLocationCard = recordType === 'object' && hasStorageLocations
  const storageLocationRels = showStorageLocationCard ? rels.filter(r => (r.from_id === savedId ? r.to_type : r.from_type) === 'storage_location') : []
  const otherRels = rels.filter(r => {
    const otherType = r.from_id === savedId ? r.to_type : r.from_type
    if (showProcedureFields && otherType === 'object') return false
    if (showCollectionStatus && otherType === 'procedure') return false
    if (showStorageLocationCard && otherType === 'storage_location') return false
    return true
  })
  const schemaRels = otherRels.filter(r => r.is_schema_derived)
  const freeRels = otherRels.filter(r => !r.is_schema_derived)
  const statusOptions = recordType === 'procedure' ? PROCEDURE_STATUSES : STATUSES
  const statusLabels: Record<string, string> = recordType === 'procedure' ? PROCEDURE_STATUS_LABELS : STATUS_LABELS
  const isDraftStatus = status === 'draft'

  function clearFieldFeedback(name: string) {
    setFieldErrors(prev => {
      if (!(name in prev)) return prev
      const next = { ...prev }
      delete next[name]
      return next
    })
    setFieldWarnings(prev => {
      if (!(name in prev)) return prev
      const next = { ...prev }
      delete next[name]
      return next
    })
  }

  function getFeedbackStyle(name: string) {
    if (fieldErrors[name]) return { borderColor: '#dc2626', background: '#fef2f2' }
    if (fieldWarnings[name]) return { borderColor: '#f59e0b', background: '#fffbeb' }
    return undefined
  }

  function renderRelation(r: Relation, schemaBound = false) {
    const typeLabel: Record<string, string> = { object: 'Objekt', entity: 'Entität', place: 'Ort', occurrence: 'Occurrence', procedure: 'Vorgang', collection: 'Sammlung', storage_location: 'Lagerort' }
    const relTypeTerm = relTypeTerms.find(t => t.term === r.relation_type)
    const isFrom = r.from_id === savedId
    const relTypeLabel = relTypeTerm
      ? (isFrom ? getLabel(relTypeTerm, r.relation_type) : (relTypeTerm.inverse_label?.de ?? relTypeTerm.inverse_label?.en ?? getLabel(relTypeTerm, r.relation_type)))
      : r.relation_type
    const targetType = isFrom ? r.to_type : r.from_type
    const targetId = isFrom ? r.to_id : r.from_id
    const targetKey = `${targetType}/${targetId}`
    const sourceField = r.metadata_?.source_field as string | undefined
    const sourceLabel = sourceField ? getLabel(fields.find(f => f.name === sourceField), sourceField) : undefined
    return (
      <div key={r.id}>
        <div style={{ display: 'grid', gridTemplateColumns: schemaBound ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr) auto', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--border-s)', fontSize: 12 }}>
          <span style={{ color: 'var(--fg-2)' }} title={r.relation_type}>
            {!isFrom && <span style={{ color: 'var(--accent)', marginRight: 4 }}>←</span>}
            {relTypeLabel}
            {schemaBound && sourceLabel && sourceField && (isFrom ? (
              <button
                type="button"
                onClick={() => jumpToField(sourceField)}
                style={{ display: 'block', padding: 0, border: 0, background: 'none', fontSize: 11, color: 'var(--accent)', textDecoration: 'underline' }}
              >
                Zum Feld: {sourceLabel}
              </button>
            ) : (
              <span style={{ display: 'block', fontSize: 10, color: 'var(--fg-4)' }}>
                Feld im verknüpften Datensatz: {sourceLabel}
              </span>
            ))}
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${targetType}: ${targetId}`}>
            <span style={{ fontSize: 10, color: 'var(--fg-4)', marginRight: 4 }}>{typeLabel[targetType] ?? targetType}</span>
            <a href={`#${TYPE_ROUTES[targetType] ?? targetType}/${targetId}`} onClick={e => handleRecordLinkClick(e, targetType, targetId)} style={{ color: 'inherit', textDecoration: 'none', cursor: 'pointer' }} onMouseEnter={e => (e.currentTarget.style.textDecoration = 'underline')} onMouseLeave={e => (e.currentTarget.style.textDecoration = 'none')}>
              {relTitles[targetKey] ?? '…'}
            </a>
          </span>
          {!schemaBound && canManageContent && (
            <button className="btn sm ico gh dn" title="Beziehung löschen" onClick={() => handleDeleteRelation(r.id)}><Trash size={11} /></button>
          )}
        </div>
      </div>
    )
  }

  // Form variants (#275): a variant filters+reorders the already-loaded field
  // definitions; no variant selected falls back to the full schema (fields as-is).
  const activeVariant = variants.find(v => v.id === activeVariantId) ?? null
  const displayFields = (activeVariant
    ? activeVariant.field_names.map(name => fields.find(f => f.name === name)).filter((f): f is FieldDefinition => f != null)
    : fields
  // "label"/"idno" are the system fields, always pinned in the Stammdaten card (see below) —
  // they must not also show up among the customizable Metadaten sections/fields.
  ).filter(f => f.name !== 'label' && f.name !== 'idno')

  const assignedFieldNames = new Set<string>()
  const sectionFields = sections.map(section => ({
    section,
    fields: section.field_names
      .map(name => displayFields.find(field => field.name === name))
      .filter((field): field is FieldDefinition => field != null && !assignedFieldNames.has(field.name))
      .map(field => { assignedFieldNames.add(field.name); return field }),
  })).filter(({ fields: sectionFields }) => sectionFields.length > 0)
  const unassignedFields = displayFields.filter(field => !assignedFieldNames.has(field.name))
  const activeSection = sectionFields.find(({ section }) => section.id === activeSectionId)
  const visibleFields = activeSection ? activeSection.fields : unassignedFields
  const knownFieldNames = new Set(fields.map(field => field.name))
  const legacyEntries = Object.entries(values).filter(([name]) => !knownFieldNames.has(name))

  function sectionErrorCount(fieldNames: string[]) {
    return Object.keys(fieldErrors).filter(key => fieldNames.includes(key.split(/[.:]/)[0])).length
  }

  function selectSectionForField(fieldName: string) {
    const section = sectionFields.find(({ fields: sectionFields }) => sectionFields.some(field => field.name === fieldName))
    setActiveSectionId(section?.section.id ?? null)
  }

  function selectVariant(variantId: string | null) {
    setActiveVariantId(variantId)
  }

  return (
    <div className={quickCreate ? 'quick-create-form' : undefined} style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div className={`record-toolbar${quickCreate ? ' quick-create-toolbar' : ''}`}>
        {!quickCreate && <div className="record-title">{title}</div>}
        {!quickCreate && !isNew && recordId && <RecordUsageLine recordType={recordType} recordId={recordId} />}
        <div className="record-actions">
          {!quickCreate && <div className="record-status" role="group" aria-label="Status" data-tour="record-status">
            {statusOptions.map(s => (
              <button key={s} onClick={() => { setStatus(s); setIsDirty(true) }}
                aria-pressed={status === s}
                disabled={justCreated}
                style={{ background: status === s ? 'var(--accent)' : '#fff',
                  color: status === s ? '#fff' : 'var(--fg-2)',
                  borderLeft: s !== 'draft' ? '1px solid var(--border-s)' : undefined }}>
                {statusLabels[s]}
              </button>
            ))}
          </div>}
          {PORTAL_ENABLED && !isNew && recordType !== 'procedure' && loadedStatus === 'public' && (
            <a
              className="btn gh"
              href={`${PORTAL_URL}/${PORTAL_PATH[recordType]}/${recordId}`}
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: 'none' }}
            >
              Im Portal ansehen ↗
            </a>
          )}
          {!isNew && currentId && (
            <div ref={workingSetsDropdownRef} style={{ position: 'relative' }}>
              {assignedWorkingSets.length === 0 ? (
                <button
                  type="button"
                  className="btn gh"
                  onClick={() => setAddToWorkingSetOpen(true)}
                  title={t('workingSets.add')}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <Bookmark size={14} />
                  <span>{t('workingSets.add')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn gh"
                  onClick={() => setWorkingSetsDropdownOpen((prev) => !prev)}
                  title={t('workingSets.inWorkingSets', { count: assignedWorkingSets.length })}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    borderColor: '#bfdbfe',
                    fontWeight: 500,
                  }}
                >
                  <Bookmark size={14} style={{ fill: 'currentColor' }} />
                  <span>
                    {assignedWorkingSets.length === 1
                      ? t('workingSets.inWorkingSets_one')
                      : t('workingSets.inWorkingSets', { count: assignedWorkingSets.length })}
                  </span>
                  <span style={{ fontSize: 10, marginLeft: 2 }}>▾</span>
                </button>
              )}

              {workingSetsDropdownOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    right: 0,
                    zIndex: 200,
                    width: 280,
                    background: 'var(--panel, #fff)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                    padding: '8px 0',
                    fontSize: 13,
                  }}
                >
                  <div
                    style={{
                      padding: '6px 14px 4px',
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--fg-3)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    {t('workingSets.containedTitle')}
                  </div>
                  {assignedWorkingSets.map((ws) => (
                    <a
                      key={ws.id}
                      href={`#working-sets/${ws.id}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '7px 14px',
                        color: 'var(--fg)',
                        textDecoration: 'none',
                      }}
                      className="link-hover"
                    >
                      <span
                        style={{
                          fontWeight: 500,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ws.name}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          color: 'var(--fg-4)',
                          marginLeft: 8,
                          flexShrink: 0,
                        }}
                      >
                        {t('workingSets.openSet')} ↗
                      </span>
                    </a>
                  ))}
                  <div
                    style={{
                      borderTop: '1px solid var(--border)',
                      marginTop: 6,
                      paddingTop: 6,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setWorkingSetsDropdownOpen(false)
                        setAddToWorkingSetOpen(true)
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        background: 'none',
                        border: 'none',
                        padding: '6px 14px',
                        color: '#2563eb',
                        cursor: 'pointer',
                        fontSize: 12.5,
                        fontWeight: 500,
                      }}
                    >
                      {t('workingSets.addToAnother')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {!isNew && currentId && features.includes('export') && availableExportFormats.length > 0 && (
            <div ref={exportDropdownRef} style={{ position: 'relative' }}>
              <button
                type="button"
                className="btn gh"
                onClick={() => setExportDropdownOpen((prev) => !prev)}
                title={t('export.buttonTitle')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                disabled={exportingFormat !== null}
              >
                <Download size={14} />
                <span>{exportingFormat ? t('export.exporting') : t('export.button')}</span>
                <span style={{ fontSize: 10, marginLeft: 2 }}>▾</span>
              </button>

              {exportDropdownOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 6px)',
                    right: 0,
                    zIndex: 200,
                    width: 220,
                    background: 'var(--panel, #fff)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
                    padding: '6px 0',
                    fontSize: 13,
                  }}
                >
                  <div
                    style={{
                      padding: '4px 12px 6px',
                      fontSize: 11,
                      fontWeight: 600,
                      color: 'var(--fg-3)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    {t('export.formatsTitle')}
                  </div>
                  {availableExportFormats.map((fmt) => (
                    <button
                      key={fmt.key}
                      type="button"
                      onClick={() => handleSingleExport(fmt.key)}
                      disabled={exportingFormat !== null}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        background: 'none',
                        border: 'none',
                        padding: '7px 12px',
                        color: 'var(--fg)',
                        cursor: 'pointer',
                        fontSize: 12.5,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                      className="link-hover"
                    >
                      <span style={{ fontWeight: 500 }}>{fmt.label}</span>
                      <span style={{ fontSize: 10, color: 'var(--fg-4)', textTransform: 'uppercase' }}>
                        {fmt.kind}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!isNew && currentId && features.includes('manual_lock') && (
            !manualLock || manualLock.locked_by_email === user?.email || user?.role === 'admin' || user?.role === 'superuser'
              ? <button className="btn gh" onClick={handleLockToggle} disabled={lockLoading} style={{ minWidth: 90 }}>
                  {lockLoading ? '…' : manualLock ? 'Sperre aufheben' : 'Sperren'}
                </button>
              : null
          )}
          {listType && currentId && !isNew && !quickCreate && canDelete && (
            <button className="btn gh dn" onClick={() => requestDelete(currentId)} disabled={saving}>
              <Trash size={13} /> {tList('deleteRowTitle')}
            </button>
          )}
          <button className="btn gh" onClick={() => {
            if (quickCreate) { onBack?.(); return }
            if (isDirty) {
              setShowDiscardModal(true)
              return
            }
            onBack?.()
          }} disabled={saving}>
            {quickCreate ? 'Abbrechen' : justCreated ? 'Zur Liste' : 'Verwerfen'}
          </button>
          {!justCreated && (
            <button className="btn pri" onClick={handleSave} disabled={saving || !subtypesLoaded}>
              {saving ? 'Speichert…' : quickCreate ? 'Entwurf anlegen und verknüpfen' : 'Speichern'}
            </button>
          )}
        </div>
      </div>

      {otherEditors.length > 0 && (
        <div className="record-notice" style={{ background: '#fffbeb', borderBottom: '1px solid #fcd34d', color: '#92400e' }}>
          {t('presence.editingBy', { names: otherEditors.map(p => p.user_email).join(', ') })}
        </div>
      )}

      {recordType === 'collection' && publicWithoutPublicMembers && (
        <div className="record-notice" style={{ background: '#fffbeb', borderBottom: '1px solid #fcd34d', color: '#92400e' }}>
          {t('collection.publicWithoutPublicMembers')}
        </div>
      )}

      {schemaIncomplete && (
        <div className="record-notice" role="status" style={{ background: '#fff7ed', borderBottom: '1px solid #fdba74', color: '#9a3412' }}>
          {t('schemaIncomplete.notice')}
        </div>
      )}

      {manualLock && (
        <div className="record-notice" style={{ background: '#f3e8ff', borderBottom: '1px solid #d8b4fe', color: '#6b21a8' }}>
          {manualLock.locked_by_email === user?.email
            ? t('locks.youLocked', { reason: manualLock.reason || t('locks.noReason') })
            : t('locks.lockedBy', { name: manualLock.locked_by_email, reason: manualLock.reason || t('locks.noReason') })}
          {manualLock.expires_at && <span style={{ marginLeft: 8, fontSize: 11, opacity: 0.7 }}>{t('locks.expiresAt', { date: new Date(manualLock.expires_at).toLocaleString() })}</span>}
        </div>
      )}

      {error && (
        <div className="record-notice" style={{ background: '#fef2f2', borderBottom: '1px solid #fecaca', color: '#b91c1c', whiteSpace: 'pre-line' }}>
          {error}
          {Object.keys(fieldErrors).length > 0 && (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
              {Object.values(fieldErrors).map((msg, i) => <li key={i}>{msg}</li>)}
            </ul>
          )}
        </div>
      )}

      {completionDialog && (
        <dialog open style={{ position: 'fixed', inset: 0, margin: 'auto', width: 420, maxWidth: 'calc(100vw - 32px)', border: '1px solid var(--border)', borderRadius: 8, padding: 0, background: 'var(--bg)', color: 'var(--fg)', boxShadow: '0 24px 80px rgba(0,0,0,.24)', zIndex: 20 }}>
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-s)', fontWeight: 700 }}>Vorgang abschließen</div>
          <div style={{ padding: 16, fontSize: 13, lineHeight: 1.5 }}>
            {completionDialog.count} verknüpfte Objekt(e) gefunden. Sammlungsstatus auf <span className="mono">{completionDialog.status}</span> setzen?
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--border-s)' }}>
            <button className="btn gh" onClick={() => completeProcedure(null)} disabled={saving}>Ohne Statuswechsel</button>
            <button className="btn pri" onClick={() => completeProcedure(completionDialog.status)} disabled={saving}>Status setzen</button>
          </div>
        </dialog>
      )}

      {aiProposal && (
        <AiProposalDialog
          proposal={aiProposal}
          onCancel={() => setAiProposal(null)}
          onApply={value => {
            const keepProvenance = retainsAiProvenance(aiProposal.field, aiProposal.suggestedValue, value)
            if (aiProposal.group) {
              updateGroupSubField(aiProposal.group.name, aiProposal.group.index, aiProposal.field.name, value)
              const path = `${aiProposal.group.name}.${aiProposal.group.index}.${aiProposal.field.name}`
              if (keepProvenance) markAiProvenance(path, aiProposal.model)
              else clearAiProvenance(path)
            } else if (aiProposal.translation) {
              const { field, translation, model } = aiProposal
              applyAiTranslation(field, translation.targetLanguage, value, keepProvenance ? model : '')
              if (!keepProvenance) clearAiProvenance(`${field.name}.${translation.targetLanguage}`)
            } else {
              setValuesDirty(previous => ({ ...previous, [aiProposal.field.name]: value }))
              if (keepProvenance) markAiProvenance(aiProposal.field.name, aiProposal.model)
              else clearAiProvenance(aiProposal.field.name)
              clearFieldFeedback(aiProposal.field.name)
            }
            setAiProposal(null)
          }}
        />
      )}

      {conflict && (
        <ConflictDialog
          conflict={conflict}
          saving={saving}
          onCancel={() => setConflict(null)}
          onResolve={merged => commitMerge(conflict.basePayload, merged, conflict.serverVersion)}
        />
      )}

      {justCreated && (
        <div className="record-notice" style={{ background: '#f0fdf4', borderBottom: '1px solid #bbf7d0', color: '#166534' }}>
          {label} gespeichert.{showMedia ? ' Bilder können jetzt hochgeladen werden.' : ''}
        </div>
      )}
      {saveOk && (
        <div className="record-notice" style={{ background: saveNotice?.includes('Validierungshinweisen') ? '#fffbeb' : '#f0fdf4', borderBottom: saveNotice?.includes('Validierungshinweisen') ? '1px solid #fcd34d' : '1px solid #bbf7d0', color: saveNotice?.includes('Validierungshinweisen') ? '#92400e' : '#166534' }}>
          {saveNotice ?? 'Änderungen gespeichert.'}
        </div>
      )}

      <div className="scroll">
        <div className={showTwoCol ? 'form-grid' : 'form-single'}>
          <div>
            {variants.length > 0 && (
              <label className="field" style={{ display: 'block', maxWidth: 300, margin: '0 0 14px' }}>
                <span className="lbl">{t('variants.label')}</span>
                <select className="fld" value={activeVariantId ?? ''} onChange={event => selectVariant(event.target.value || null)}>
                  <option value="">{t('variants.complete')}</option>
                  {variants.map(variant => <option key={variant.id} value={variant.id}>{getLabel(variant, variant.name)}</option>)}
                </select>
              </label>
            )}

            <div className="card">
              <div className="hd">{t('cards.system')}</div>
              <div className="bd">
                {showIdno && (() => {
                  const idnoField = fields.find(f => f.name === 'idno')
                  const idnoInputId = `${formId}-idno`
                  return (
                  <div className="field">
                    <label className="lbl" htmlFor={idnoInputId}>{getLabel(idnoField, 'ID-Nr.')} <span className="req">*</span></label>
                    <input
                      id={idnoInputId}
                      className="fld mono"
                      value={idno}
                      onChange={e => { setIdno(e.target.value); setIsDirty(true) }}
                      onBlur={() => {
                        if (!idno.trim()) {
                          if (isDraftStatus) setFieldWarnings(err => ({ ...err, __idno: 'ID-Nr. ist ein Pflichtfeld.' }))
                          else setFieldErrors(err => ({ ...err, __idno: 'ID-Nr. ist ein Pflichtfeld.' }))
                        } else {
                          clearFieldFeedback('__idno')
                        }
                      }}
                      placeholder="z.B. FOT.1958.0412"
                      disabled={justCreated}
                      style={getFeedbackStyle('__idno')}
                    />
                    {(fieldErrors['__idno'] || fieldWarnings['__idno']) && (
                      <div style={{ fontSize: 11, color: fieldErrors['__idno'] ? '#dc2626' : '#92400e', marginTop: 4 }}>
                        {fieldErrors['__idno'] ?? fieldWarnings['__idno']}
                      </div>
                    )}
                  </div>
                )
                })()}

                {(() => {
                  const labelField = fields.find(f => f.name === 'label')
                  if (!labelField) return null
                  const labelVal = values.label
                  const labelInputId = `${formId}-label`
                  const labelHeadingId = `${formId}-label-lbl`
                  return (
                    <div className="field">
                      <div className="lbl">
                        <label id={labelHeadingId} htmlFor={labelInputId}>
                          {getLabel(labelField, 'Label')} <span className="req">*</span>
                        </label>
                        {getLabel({ label: labelField.help_text }) && (
                          <HelpPopover content={<div>{getLabel({ label: labelField.help_text })}</div>} ariaLabel={t('helpTextAriaLabel') || 'Hilfe zu diesem Feld'} />
                        )}
                      </div>
                      {labelField.is_translatable ? (
                        <TranslatableInput
                          id={labelInputId}
                          ariaLabelledBy={labelHeadingId}
                          languages={languages}
                          value={(labelVal as Record<string, string> | undefined) ?? {}}
                          onChange={(lang, v) => updateTranslatable('label', lang, v)}
                          onRemove={lang => removeTranslatable('label', lang)}
                          richtext={false}
                          labels={labelField.label}
                          placeholder={getLabel(labelField, 'Label')}
                          disabled={justCreated}
                          style={getFeedbackStyle('label')}
                        />
                      ) : (
                        <input
                          id={labelInputId}
                          className="fld"
                          value={(labelVal as string | undefined) ?? ''}
                          onChange={e => {
                            const v = e.target.value
                            setValues(prev => ({ ...prev, label: v }))
                            setIsDirty(true)
                          }}
                          onBlur={() => {
                            if (isEmptyValue(values.label)) {
                              const message = `Feld '${getLabel(labelField, 'Label')}' ist ein Pflichtfeld.`
                              if (isDraftStatus) setFieldWarnings(err => ({ ...err, label: message }))
                              else setFieldErrors(err => ({ ...err, label: message }))
                            } else {
                              clearFieldFeedback('label')
                            }
                          }}
                          disabled={justCreated}
                          style={getFeedbackStyle('label')}
                        />
                      )}
                      {(fieldErrors['label'] || fieldWarnings['label']) && (
                        <div style={{ fontSize: 11, color: fieldErrors['label'] ? '#dc2626' : '#92400e', marginTop: 4 }}>
                          {fieldErrors['label'] ?? fieldWarnings['label']}
                        </div>
                      )}
                    </div>
                  )
                })()}

                {subtypeKey && availableSubtypes.length > 0 && (
                  <div className="field">
                    <label className="lbl" htmlFor={subtypeInputId}>{t(`subtypeLabel.${recordType}`)} {isNew ? <span aria-hidden="true">*</span> : <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>({t('subtypeOptional')})</span>}</label>
                    <select
                      className="fld"
                      id={subtypeInputId}
                      required={isNew}
                      aria-invalid={Boolean(fieldErrors.__subtype)}
                      value={subtype}
                      onChange={e => { setSubtype(e.target.value); setIsDirty(true); clearFieldFeedback('__subtype') }}
                      disabled={justCreated || lockSubtype}
                      style={getFeedbackStyle('__subtype')}
                    >
                      <option value="" disabled={isNew}>{t('subtypeChoose', { type: t(`subtypeLabel.${recordType}`) })}</option>
                      {!isNew && subtype && !availableSubtypes.some(s => s.name === subtype) && <option value={subtype}>{subtype}</option>}
                      {availableSubtypes.map(s => (
                        <option key={s.id} value={s.name}>{getLabel(s, s.name)}</option>
                      ))}
                    </select>
                    {recordType === 'procedure' && availableSubtypes.find(s => s.name === subtype)?.description.trim() && (
                      <div style={{ color: 'var(--fg-3)', fontSize: 12, lineHeight: 1.4, marginTop: 4 }}>
                        {availableSubtypes.find(s => s.name === subtype)?.description}
                      </div>
                    )}
                    {(fieldErrors['__subtype'] || fieldWarnings['__subtype']) && (
                      <div style={{ fontSize: 11, color: fieldErrors['__subtype'] ? '#dc2626' : '#92400e', marginTop: 4 }}>
                        {fieldErrors['__subtype'] ?? fieldWarnings['__subtype']}
                      </div>
                    )}
                  </div>
                )}

                {showCollectionStatus && (
                  <div className="field">
                    <label className="lbl" htmlFor={`${formId}-collection-status`}>Bestandsstatus</label>
                    <select
                      id={`${formId}-collection-status`}
                      className="fld"
                      value={collectionStatus}
                      onChange={e => { setCollectionStatus(e.target.value); setIsDirty(true) }}
                      disabled={justCreated}
                    >
                      {COLLECTION_STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </div>
                )}

                {showParentCollection && (
                  <div className="field">
                    <label className="lbl" htmlFor={`${formId}-parent-collection`}>Übergeordnete Sammlung <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>(optional)</span></label>
                    <select
                      id={`${formId}-parent-collection`}
                      className="fld"
                      value={parentId ?? ''}
                      onChange={e => { setParentId(e.target.value || null); setIsDirty(true) }}
                      disabled={justCreated}
                    >
                      <option value="">– Keine (oberste Ebene) –</option>
                      {availableParents
                        .filter(p => p.id !== currentId)
                        .map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                  </div>
                )}

                {showParentPlace && (
                  <div className="field">
                    {parentId ? (
                      <div className="lbl">{t('placeParentLabel')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>({t('subtypeOptional')})</span></div>
                    ) : (
                      <label className="lbl" htmlFor={`${formId}-parent-place`}>{t('placeParentLabel')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>({t('subtypeOptional')})</span></label>
                    )}
                    <PlaceParentPicker
                      id={`${formId}-parent-place`}
                      value={parentId}
                      excludeId={currentId}
                      disabled={justCreated}
                      renderSelected={(id, title) => renderRecordLink('place', id, title)}
                      onChange={id => { setParentId(id); setIsDirty(true) }}
                    />
                  </div>
                )}

                {showGeo && (
                  <div className="field">
                    <div id={`${formId}-geo-lbl`} className="lbl">Koordinaten</div>
                    <GeoInput
                      ariaLabelledBy={`${formId}-geo-lbl`}
                      showAccuracy={false}
                      value={lat !== '' && lon !== '' && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)) ? { lat: Number(lat), lon: Number(lon) } : undefined}
                      onChange={v => {
                        setLat(v ? String(v.lat) : '')
                        setLon(v ? String(v.lon) : '')
                        setIsDirty(true)
                      }}
                      disabled={justCreated}
                    />
                  </div>
                )}

                {showProcedureFields && (
                  <>
                    <div className="field">
                      <label className="lbl" htmlFor={`${formId}-reference-number`}>Referenznummer</label>
                      <input id={`${formId}-reference-number`} className="fld mono" value={referenceNumber} onChange={e => { setReferenceNumber(e.target.value); setIsDirty(true) }} disabled={justCreated} />
                    </div>
                    <div className="field">
                      <div id={`${formId}-dates-lbl`} className="lbl">Daten</div>
                      <div className="fg-3" role="group" aria-labelledby={`${formId}-dates-lbl`}>
                        <input className="fld mono" type="date" value={startDate} onChange={e => { setStartDate(e.target.value); setIsDirty(true) }} disabled={justCreated} title="Startdatum" aria-label="Startdatum" />
                        <input className="fld mono" type="date" value={dueDate} onChange={e => { setDueDate(e.target.value); setIsDirty(true) }} disabled={justCreated} title="Fälligkeitsdatum" aria-label="Fälligkeitsdatum" />
                        <input className="fld mono" type="date" value={endDate} onChange={e => { setEndDate(e.target.value); setIsDirty(true) }} disabled={justCreated} title="Enddatum" aria-label="Enddatum" />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="card">
              <div className="hd">{t('cards.metadata')}</div>
              <div className="bd">
                {sectionFields.length > 0 && (
                  <div className="tabs" style={{ marginBottom: 12 }} role="tablist" aria-label={t('sections.label')}>
                    {unassignedFields.length > 0 && (
                      <button className={`tab${activeSection === undefined ? ' active' : ''}`} onClick={() => setActiveSectionId(null)} role="tab" aria-selected={activeSection === undefined}>
                        {t('sections.general')}{sectionErrorCount(unassignedFields.map(field => field.name)) > 0 ? ` · ${sectionErrorCount(unassignedFields.map(field => field.name))}` : ''}
                      </button>
                    )}
                    {sectionFields.map(({ section, fields: sectionFields }) => {
                      const count = sectionErrorCount(sectionFields.map(field => field.name))
                      return (
                        <button key={section.id} className={`tab${activeSection?.section.id === section.id ? ' active' : ''}`} onClick={() => setActiveSectionId(section.id)} role="tab" aria-selected={activeSection?.section.id === section.id}>
                          {getLabel(section, section.id)}{count > 0 ? ` · ${count}` : ''}
                        </button>
                      )
                    })}
                  </div>
                )}

                {visibleFields.map(f => {
                  const val = values[f.name]
                  const repeatable = f.is_repeatable
                  const vals = repeatable ? ((val as string[] | undefined) ?? []) : undefined

                  const pidEntries = f.field_type === 'pid' && repeatable
                    ? ((val as PidEntry[] | undefined) ?? [])
                    : undefined
                  const pidSingle = f.field_type === 'pid' && !repeatable
                    ? ((val as PidEntry | undefined) ?? { value: '', label: '' })
                    : undefined

                  const fieldInputId = `${formId}-input-${f.name}`
                  const fieldLabelId = `${formId}-lbl-${f.name}`
                  const hasDirectInput = f.is_translatable
                    ? f.field_type !== 'richtext'
                    : f.field_type === 'vocab'
                      ? (repeatable ? (((val as VocabEntry[] | undefined) ?? []).length === 0 || addingRepeatableField === f.name) : !val)
                      : f.field_type === 'vocab_free'
                        ? (repeatable ? (((val as string[] | undefined) ?? []).length === 0 || addingRepeatableField === f.name) : true)
                        : f.field_type === 'authority'
                          ? (repeatable ? (((val as AuthorityEntry[] | undefined) ?? []).length === 0 || addingRepeatableField === f.name) : !val)
                          : f.field_type === 'relation'
                            ? (repeatable ? (((val as RelationEntry[] | undefined) ?? []).length === 0 || addingRepeatableField === f.name) : !val)
                            : f.field_type === 'file'
                              ? savedId != null
                              : f.field_type === 'url'
                                ? (repeatable ? ((val as PidEntry[] | undefined) ?? []).length > 0 : true)
                                : f.field_type === 'group' || f.field_type === 'pid' || f.field_type === 'geo' || f.field_type === 'boolean' || f.field_type === 'richtext'
                                  ? false
                                  : (repeatable ? (vals?.length ?? 0) > 0 : true)

                  return (
                    <fieldset id={`field-${f.name}`} aria-labelledby={hasDirectInput ? undefined : fieldLabelId} key={f.id} className="field" disabled={Boolean(f.settings?.is_locked) && !canEditLocked} style={{ border: 0, padding: '6px 8px', margin: '0 -8px', borderRadius: 4, transition: 'background .2s', background: highlightedField === f.name ? 'rgba(30, 58, 138, .10)' : undefined }}>
                      <div className="lbl" title={repeatable ? (t('repeatable.hint') || 'Wiederholbares Feld') : undefined}>
                        {hasDirectInput ? (
                          <label id={fieldLabelId} htmlFor={fieldInputId}>
                            {getLabel(f, f.name)}
                            {f.is_required && <span className="req"> *</span>}
                          </label>
                        ) : (
                          <span id={fieldLabelId}>
                            {getLabel(f, f.name)}
                            {f.is_required && <span className="req"> *</span>}
                          </span>
                        )}
                        {getLabel({ label: f.help_text }) && (
                          <HelpPopover content={<div>{getLabel({ label: f.help_text })}</div>} ariaLabel={t('helpTextAriaLabel') || 'Hilfe zu diesem Feld'} />
                        )}
                        {Boolean(f.settings?.is_locked) && <span className="h">{canEditLocked ? 'gesperrt · Admin-Bearbeitung' : 'gesperrt'}</span>}
                        {aiProvenance[f.name] && <AiDisclosureBadge {...aiProvenance[f.name]} />}
                        {getFieldAiConfig(f) && !f.is_translatable && (
                          <button
                            type="button"
                            className="btn sm gh"
                            style={{ marginLeft: 8, padding: '2px 8px', height: 24 }}
                            onClick={() => runAIForField(f)}
                            disabled={justCreated || !savedId || aiBusyField !== null}
                            title={!savedId ? t('ai.saveFirst') : undefined}
                          >
                            <Lightning size={12} /> {aiBusyField === f.name ? t('ai.running') : aiProvenance[f.name] ? t('ai.regenerate') : t('ai.generate')}
                          </button>
                        )}
                      </div>

                      {f.is_translatable ? (
                        <TranslatableInput
                          id={fieldInputId}
                          ariaLabelledBy={fieldLabelId}
                          languages={languages}
                          value={(val as Record<string, string> | undefined) ?? {}}
                          onChange={(lang, v) => updateTranslatable(f.name, lang, v)}
                          onRemove={lang => removeTranslatable(f.name, lang)}
                          richtext={f.field_type === 'richtext'}
                          labels={f.label}
                          placeholder={getLabel(f, f.name)}
                          disabled={justCreated}
                          style={getFeedbackStyle(f.name)}
                          translationEnabled={Boolean((f.settings?.ai_translation as Record<string, unknown> | undefined)?.enabled)}
                          translationDisabled={justCreated || !savedId || aiBusyField !== null}
                          translationBusyLanguage={aiBusyField?.startsWith(`${f.name}.`) ? aiBusyField.slice(f.name.length + 1) : null}
                          onTranslate={(sourceLanguage, targetLanguage) => runAITranslation(f, sourceLanguage, targetLanguage)}
                          aiProvenance={aiProvenance}
                          provenancePrefix={f.name}
                        />
                      ) : f.field_type === 'vocab' ? (
                        repeatable ? (
                          ((val as VocabEntry[] | undefined) ?? []).length === 0 ? (
                            <VocabInput
                              id={fieldInputId}
                              vocabId={(f.settings?.vocabulary_id as string) ?? ''}
                              value={null}
                              onChange={v => { if (v) addVocab(f.name, v) }}
                              disabled={justCreated}
                            />
                          ) : (
                            <>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                                {((val as VocabEntry[] | undefined) ?? []).map((entry, i) => (
                                  <span key={i} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 5,
                                    padding: '3px 8px', borderRadius: 4,
                                    background: 'var(--accent-50)', color: 'var(--accent-ink)', fontSize: 13,
                                  }}>
                                    {renderVocabTermLabel(f, entry)}
                                    <button
                                      type="button"
                                      className="btn sm ico gh"
                                      style={{ marginLeft: 2, padding: 0 }}
                                      onClick={() => removeVocab(f.name, i)}
                                      disabled={justCreated}
                                      title="Entfernen"
                                    >
                                      <X size={10} />
                                    </button>
                                  </span>
                                ))}
                                {addingRepeatableField !== f.name && !justCreated && (
                                  <button
                                    type="button"
                                    className="btn sm gh"
                                    style={{ height: 26, padding: '0 8px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                    onClick={() => setAddingRepeatableField(f.name)}
                                    disabled={justCreated}
                                  >
                                    <Plus size={12} /> {t('repeatable.add')}
                                  </button>
                                )}
                              </div>
                              {addingRepeatableField === f.name && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                                  <div style={{ flex: 1 }}>
                                    <VocabInput
                                      id={fieldInputId}
                                      vocabId={(f.settings?.vocabulary_id as string) ?? ''}
                                      value={null}
                                      onChange={v => { if (v) addVocab(f.name, v) }}
                                      disabled={justCreated}
                                      autoFocus
                                      onCancel={() => setAddingRepeatableField(null)}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    className="btn sm ico gh"
                                    onClick={() => setAddingRepeatableField(null)}
                                    title={t('repeatable.cancel')}
                                    aria-label={t('repeatable.cancel')}
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              )}
                            </>
                          )
                        ) : (
                          <VocabInput
                            id={fieldInputId}
                            vocabId={(f.settings?.vocabulary_id as string) ?? ''}
                            value={(val as VocabEntry | undefined) ?? null}
                            onChange={v => setVocab(f.name, v)}
                            disabled={justCreated}
                          />
                        )
                      ) : f.field_type === 'vocab_free' ? (
                        repeatable ? (
                          ((val as string[] | undefined) ?? []).length === 0 ? (
                            <VocabFreeInput
                              id={fieldInputId}
                              vocabId={(f.settings?.vocabulary_id as string) ?? ''}
                              onAdd={v => addFreeVocab(f.name, v)}
                              disabled={justCreated}
                              placeholder="Eingeben und Enter drücken oder Vorschlag wählen"
                            />
                          ) : (
                            <>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                                {((val as string[] | undefined) ?? []).map((entry, i) => (
                                  <span key={i} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 5,
                                    padding: '3px 8px', borderRadius: 4,
                                    background: 'var(--accent-50)', color: 'var(--accent-ink)', fontSize: 13,
                                  }}>
                                    {entry}
                                    <button
                                      type="button"
                                      className="btn sm ico gh"
                                      style={{ marginLeft: 2, padding: 0 }}
                                      onClick={() => removeFreeVocab(f.name, i)}
                                      disabled={justCreated}
                                      title="Entfernen"
                                    >
                                      <X size={10} />
                                    </button>
                                  </span>
                                ))}
                                {addingRepeatableField !== f.name && !justCreated && (
                                  <button
                                    type="button"
                                    className="btn sm gh"
                                    style={{ height: 26, padding: '0 8px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                    onClick={() => setAddingRepeatableField(f.name)}
                                    disabled={justCreated}
                                  >
                                    <Plus size={12} /> {t('repeatable.add')}
                                  </button>
                                )}
                              </div>
                              {addingRepeatableField === f.name && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                                  <div style={{ flex: 1 }}>
                                    <VocabFreeInput
                                      id={fieldInputId}
                                      vocabId={(f.settings?.vocabulary_id as string) ?? ''}
                                      onAdd={v => addFreeVocab(f.name, v)}
                                      disabled={justCreated}
                                      placeholder="Eingeben und Enter drücken oder Vorschlag wählen"
                                      autoFocus
                                      onCancel={() => setAddingRepeatableField(null)}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    className="btn sm ico gh"
                                    onClick={() => setAddingRepeatableField(null)}
                                    title={t('repeatable.cancel')}
                                    aria-label={t('repeatable.cancel')}
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              )}
                            </>
                          )
                        ) : (
                          <VocabFreeInput
                            id={fieldInputId}
                            vocabId={(f.settings?.vocabulary_id as string) ?? ''}
                            value={(val as string | undefined) ?? ''}
                            onChange={v => setValues(prev => ({ ...prev, [f.name]: v }))}
                            disabled={justCreated}
                          />
                        )
                      ) : f.field_type === 'authority' ? (
                        repeatable ? (
                          ((val as AuthorityEntry[] | undefined) ?? []).length === 0 ? (
                            <AuthorityInput
                              id={fieldInputId}
                              source={(f.settings?.source as string) ?? 'gnd'}
                              value={null}
                              onChange={v => { if (v) addAuthority(f.name, v) }}
                              disabled={justCreated}
                            />
                          ) : (
                            <>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                                {((val as AuthorityEntry[] | undefined) ?? []).map((entry, i) => (
                                  <span key={i} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 5,
                                    padding: '3px 8px', borderRadius: 4,
                                    background: 'var(--accent-50)', color: 'var(--accent-ink)', fontSize: 13,
                                  }}>
                                    {entry.label}
                                    <span style={{ fontSize: 10, opacity: 0.6, fontFamily: 'var(--mono)' }}>
                                      {entry.external_id}
                                    </span>
                                    <button
                                      type="button"
                                      className="btn sm ico gh"
                                      style={{ marginLeft: 2, padding: 0 }}
                                      onClick={() => removeAuthority(f.name, i)}
                                      disabled={justCreated}
                                      title="Entfernen"
                                    >
                                      <X size={10} />
                                    </button>
                                  </span>
                                ))}
                                {addingRepeatableField !== f.name && !justCreated && (
                                  <button
                                    type="button"
                                    className="btn sm gh"
                                    style={{ height: 26, padding: '0 8px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                                    onClick={() => setAddingRepeatableField(f.name)}
                                    disabled={justCreated}
                                  >
                                    <Plus size={12} /> {t('repeatable.add')}
                                  </button>
                                )}
                              </div>
                              {((val as AuthorityEntry[] | undefined) ?? []).map((entry, i) => (
                                <GeoNamesMap key={`${entry.external_id}-${i}`} value={entry} />
                              ))}
                              {addingRepeatableField === f.name && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                                  <div style={{ flex: 1 }}>
                                    <AuthorityInput
                                      id={fieldInputId}
                                      source={(f.settings?.source as string) ?? 'gnd'}
                                      value={null}
                                      onChange={v => { if (v) addAuthority(f.name, v) }}
                                      disabled={justCreated}
                                      autoFocus
                                      onCancel={() => setAddingRepeatableField(null)}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    className="btn sm ico gh"
                                    onClick={() => setAddingRepeatableField(null)}
                                    title={t('repeatable.cancel')}
                                    aria-label={t('repeatable.cancel')}
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              )}
                            </>
                          )
                        ) : (
                          <AuthorityInput
                            id={fieldInputId}
                            source={(f.settings?.source as string) ?? 'gnd'}
                            value={(val as AuthorityEntry | undefined) ?? null}
                            onChange={v => setAuthority(f.name, v)}
                            disabled={justCreated}
                          />
                        )
                      ) : f.field_type === 'relation' ? (
                        repeatable ? (
                          ((val as RelationEntry[] | undefined) ?? []).length === 0 ? (
                            <RelationInput
                              id={fieldInputId}
                              targetType={(f.settings?.target_type as RecordType) ?? ''}
                              targetSubtype={f.settings?.target_subtype as string | undefined}
                              relTypeVocabId={(f.settings?.relation_type_vocab as string | undefined) ?? relTypeVocabId}
                              fixedRelationType={f.settings?.fixed_relation_type as string | undefined}
                              fromType={recordType}
                              onAdd={entry => addRelationEntry(f.name, entry)}
                              disabled={justCreated}
                            />
                          ) : (
                            <>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 6 }}>
                                {((val as RelationEntry[] | undefined) ?? []).map((entry, i) => (
                                  <div key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 8px', borderRadius: 999, background: 'var(--accent-50)', color: 'var(--accent-ink)', fontSize: 13 }}>
                                    {renderRecordLink((f.settings?.target_type as string) ?? '', entry.id, entry.label, { flex: 1 })}
                                    <span style={{ fontSize: 11, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>{entry.relation_type}</span>
                                    <button type="button" className="btn sm ico gh" onClick={() => removeRelationEntry(f.name, i)} disabled={justCreated} aria-label="Beziehung entfernen" title="Beziehung entfernen"><X size={10} /></button>
                                  </div>
                                ))}
                              </div>
                              {addingRepeatableField === f.name ? (
                                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, marginTop: 4 }}>
                                  <div style={{ flex: 1 }}>
                                    <RelationInput
                                      id={fieldInputId}
                                      targetType={(f.settings?.target_type as RecordType) ?? ''}
                                      targetSubtype={f.settings?.target_subtype as string | undefined}
                                      relTypeVocabId={(f.settings?.relation_type_vocab as string | undefined) ?? relTypeVocabId}
                                      fixedRelationType={f.settings?.fixed_relation_type as string | undefined}
                                      fromType={recordType}
                                      onAdd={async entry => {
                                        await addRelationEntry(f.name, entry)
                                        setAddingRepeatableField(null)
                                      }}
                                      disabled={justCreated}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    className="btn sm ico gh"
                                    onClick={() => setAddingRepeatableField(null)}
                                    title={t('repeatable.cancel')}
                                    aria-label={t('repeatable.cancel')}
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              ) : (
                                !justCreated && (
                                  <button
                                    type="button"
                                    className="btn sm gh"
                                    style={{ alignSelf: 'flex-start', marginTop: 4 }}
                                    onClick={() => setAddingRepeatableField(f.name)}
                                    disabled={justCreated}
                                  >
                                    <Plus size={12} /> {t('repeatable.addRelationship')}
                                  </button>
                                )
                              )}
                            </>
                          )
                        ) : (
                          <>
                            {val && (
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 6, padding: '3px 8px', borderRadius: 999, background: 'var(--accent-50)', color: 'var(--accent-ink)', fontSize: 13 }}>
                                {renderRecordLink((f.settings?.target_type as string) ?? '', (val as RelationEntry).id, (val as RelationEntry).label, { flex: 1 })}
                                <span style={{ fontSize: 11, color: 'var(--fg-3)', fontFamily: 'var(--mono)' }}>{(val as RelationEntry).relation_type}</span>
                                <button className="btn sm ico gh" onClick={() => setField(f.name, undefined)} disabled={justCreated} aria-label="Beziehung entfernen" title="Beziehung entfernen"><X size={10} /></button>
                              </div>
                            )}
                            {!val && (
                              <RelationInput
                                id={fieldInputId}
                                targetType={(f.settings?.target_type as RecordType) ?? ''}
                                targetSubtype={f.settings?.target_subtype as string | undefined}
                                relTypeVocabId={(f.settings?.relation_type_vocab as string | undefined) ?? relTypeVocabId}
                                fixedRelationType={f.settings?.fixed_relation_type as string | undefined}
                                fromType={recordType}
                                onAdd={entry => setField(f.name, entry)}
                                disabled={justCreated}
                              />
                            )}
                          </>
                        )
                      ) : f.field_type === 'group' ? (
                        <div>
                          {((val as Record<string, unknown>[] | undefined) ?? []).map((instance, i) => (
                            <div key={i} className="group-instance">
                              <button className="btn sm ico gh dn group-instance-remove" onClick={() => removeGroupInstance(f.name, i)} disabled={justCreated} title={t('remove')} aria-label={t('remove')}><X size={12} /></button>
                              <div className="group-instance-grid">
                              {(f.children ?? []).map(sf => {
                                const subInputId = `${formId}-group-${f.name}-${i}-${sf.name}`
                                const subLabelId = `${formId}-group-lbl-${f.name}-${i}-${sf.name}`
                                const subVal = instance[sf.name]
                                const subHasDirectInput = sf.field_type === 'boolean' || sf.field_type === 'richtext' || sf.field_type === 'geo'
                                  ? false
                                  : sf.field_type === 'vocab' || sf.field_type === 'authority' || sf.field_type === 'relation'
                                    ? !subVal
                                    : sf.field_type === 'file'
                                      ? savedId != null
                                      : true
                                return (
                                <div key={sf.id} className={`group-subfield${sf.field_type === 'richtext' ? ' wide' : ''}`}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5 }}>
                                    <div className="lbl" style={{ marginBottom: 0, flex: 1 }}>
                                      {subHasDirectInput ? (
                                        <label id={subLabelId} htmlFor={subInputId}>
                                          {getLabel(sf, sf.name)}
                                          {sf.is_required && <span className="req"> *</span>}
                                        </label>
                                      ) : (
                                        <span id={subLabelId}>
                                          {getLabel(sf, sf.name)}
                                          {sf.is_required && <span className="req"> *</span>}
                                        </span>
                                      )}
                                      {getLabel({ label: sf.help_text }) && (
                                        <HelpPopover content={<div>{getLabel({ label: sf.help_text })}</div>} ariaLabel={t('helpTextAriaLabel') || 'Hilfe zu diesem Feld'} />
                                      )}
                                    </div>
                                    {aiProvenance[`${f.name}.${i}.${sf.name}`] && <AiDisclosureBadge {...aiProvenance[`${f.name}.${i}.${sf.name}`]} />}
                                    {getFieldAiConfig(sf) && (
                                      <button
                                        type="button"
                                        className="btn sm gh"
                                        onClick={() => runAIForGroupSubField(f, sf, i)}
                                        disabled={justCreated || !savedId || aiBusyField !== null}
                                        title={!savedId ? t('ai.saveFirst') : undefined}
                                      >
                                        <Lightning size={12} /> {aiBusyField === `${f.name}:${i}:${sf.name}` ? t('ai.running') : aiProvenance[`${f.name}.${i}.${sf.name}`] ? t('ai.regenerate') : t('ai.generate')}
                                      </button>
                                    )}
                                  </div>
                                  {renderSubFieldInput(sf, subVal, v => updateGroupSubField(f.name, i, sf.name, v), justCreated, subInputId, subLabelId)}
                                </div>
                                )
                              })}
                              </div>
                              {(() => {
                                const activeSubFieldNames = new Set((f.children ?? []).map(sf => sf.name))
                                const legacyKeys = Object.entries(instance || {}).filter(
                                  ([k, v]) => !activeSubFieldNames.has(k) && k !== 'id' && v !== undefined
                                )
                                if (legacyKeys.length === 0) return null
                                return (
                                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px dashed var(--border-s)' }}>
                                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--fg-3)', marginBottom: 4 }}>
                                      {t('legacy.heading')}
                                    </div>
                                    {legacyKeys.map(([legacyKey, legacyVal]) => (
                                      <div key={legacyKey} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 4, fontSize: 12 }}>
                                        <code style={{ overflow: 'hidden', textOverflow: 'ellipsis', background: 'var(--bg-s)', padding: '2px 6px', borderRadius: 4 }}>
                                          {legacyKey}: {typeof legacyVal === 'object' ? JSON.stringify(legacyVal) : String(legacyVal)}
                                        </code>
                                        <button
                                          type="button"
                                          className="btn sm gh dn"
                                          style={{ fontSize: 11, padding: '2px 6px', height: 'auto' }}
                                          onClick={() => removeGroupSubFieldLegacyKey(f.name, i, legacyKey)}
                                          disabled={justCreated}
                                        >
                                          {t('legacy.remove')}
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )
                              })()}
                              {(f.children ?? []).length === 0 && (
                                <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>Keine Sub-Felder definiert.</div>
                              )}
                            </div>
                          ))}
                          {(() => {
                            const groupInstances = (val as Record<string, unknown>[] | undefined) ?? []
                            const maxCount = f.settings?.max_count as number | undefined
                            const limitReached = typeof maxCount === 'number' && groupInstances.length >= maxCount
                            return (
                              <button className="btn sm gh" onClick={() => addGroupInstance(f.name)} disabled={justCreated || limitReached}>
                                <Plus size={12} /> Eintrag hinzufügen{limitReached ? ` (max. ${maxCount})` : ''}
                              </button>
                            )
                          })()}
                        </div>
                      ) : f.field_type === 'pid' ? (
                        (() => {
                          const provider = (f.settings?.pid_provider as string) ?? 'dnb_urn'
                          const isArk = provider === 'ark'
                          const mintLabel = isArk ? t('pid.mintArk') : t('pid.mintUrn')
                          const mintPending = isArk ? t('pid.mintArkPending') : t('pid.mintUrnPending')
                          const mintHint = !savedId ? t('pid.mintHint') : undefined
                          const href = (v: string) => pidHref(v)
                          return (
                        <div style={{ display: 'grid', gap: 6 }}>
                          {(!repeatable && pidSingle && pidSingle.value) ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0' }}>
                              <span style={{ fontFamily: 'var(--mono)', fontSize: 12, flex: 1, overflowWrap: 'anywhere' }}>
                                {href(pidSingle.value) ? (
                                  <a href={href(pidSingle.value)} target="_blank" rel="noreferrer">{pidSingle.value}</a>
                                ) : pidSingle.value}
                              </span>
                              <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>{t('pid.systemManaged')}</span>
                            </div>
                          ) : (
                            <div>
                              <button
                                className="btn sm gh"
                                onClick={() => mintPid(f.name, repeatable)}
                                disabled={justCreated || !savedId || registeringPidField === f.name}
                                title={mintHint}
                              >
                                {registeringPidField === f.name ? mintPending : mintLabel}
                              </button>
                            </div>
                          )}
                          {repeatable && (pidEntries ?? []).length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {(pidEntries ?? []).map((entry, i) => (
                                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 0' }}>
                                  <span style={{ fontFamily: 'var(--mono)', fontSize: 12, flex: 1, overflowWrap: 'anywhere' }}>
                                    {href(entry.value) ? (
                                      <a href={href(entry.value)} target="_blank" rel="noreferrer">{entry.value}</a>
                                    ) : entry.value}
                                  </span>
                                  {entry.label && <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>{entry.label}</span>}
                                </div>
                              ))}
                              <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>{t('pid.systemManaged')}</span>
                            </div>
                          )}
                          {repeatable && (
                            <div>
                              <button
                                className="btn sm gh"
                                onClick={() => mintPid(f.name, repeatable)}
                                disabled={justCreated || !savedId || registeringPidField === f.name}
                                title={mintHint}
                              >
                                {registeringPidField === f.name ? mintPending : mintLabel}
                              </button>
                            </div>
                          )}
                        </div>
                          )
                        })()
                      ) : f.field_type === 'file' ? (
                        <FileField
                          id={fieldInputId}
                          recordType={recordType as AttachmentRecordType}
                          recordId={savedId}
                          repeatable={repeatable}
                          value={val as AttachmentRef | AttachmentRef[] | undefined}
                          onChange={v => setField(f.name, v)}
                          disabled={justCreated}
                        />
                      ) : f.field_type === 'geo' ? (
                        repeatable ? (
                          <>
                            {((val as GeoEntry[] | undefined) ?? []).map((entry, i) => (
                              <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                                <div style={{ flex: 1 }}>
                                  <GeoInput ariaLabelledBy={fieldLabelId} value={entry} disabled={justCreated}
                                    onChange={v => {
                                      const cur = [...((val as GeoEntry[] | undefined) ?? [])]
                                      cur[i] = v as GeoEntry
                                      setField(f.name, cur)
                                    }} />
                                </div>
                                <button className="btn sm ico gh" onClick={() => setField(f.name, ((val as GeoEntry[]) ?? []).filter((_, j) => j !== i))} disabled={justCreated}><X size={12} /></button>
                              </div>
                            ))}
                            <button className="btn sm gh" onClick={() => setField(f.name, [...((val as GeoEntry[] | undefined) ?? []), undefined])} disabled={justCreated}>
                              <Plus size={12} /> {t('geo.add')}
                            </button>
                          </>
                        ) : (
                          <GeoInput ariaLabelledBy={fieldLabelId} value={val as GeoEntry | undefined} onChange={v => setField(f.name, v)} disabled={justCreated} />
                        )
                      ) : f.field_type === 'url' ? (
                        repeatable ? (
                          <>
                            {(() => {
                              const urlEntries = ((val as PidEntry[] | undefined) ?? [])
                              const maxCount = f.settings?.max_count as number | undefined
                              const limitReached = typeof maxCount === 'number' && urlEntries.length >= maxCount
                              return (
                                <>
                                  {urlEntries.map((entry, i) => (
                                    <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                                      <input
                                        id={i === 0 ? fieldInputId : `${fieldInputId}-${i}`}
                                        aria-labelledby={i > 0 ? fieldLabelId : undefined}
                                        className="fld mono" value={entry.value}
                                        type="url"
                                        onChange={e => updateUrl(f.name, i, 'value', e.target.value)}
                                        placeholder="https://…"
                                        disabled={justCreated} style={{ flex: 2 }} />
                                      <input className="fld" value={entry.label}
                                        aria-label={`${getLabel(f, f.name)} – ${t('url.linkLabel')}`}
                                        onChange={e => updateUrl(f.name, i, 'label', e.target.value)}
                                        placeholder={t('url.linkLabel')}
                                        disabled={justCreated} style={{ flex: 1 }} />
                                      <button className="btn sm ico gh" onClick={() => removeUrl(f.name, i)} disabled={justCreated}><X size={12} /></button>
                                    </div>
                                  ))}
                                  <button className="btn sm gh" onClick={() => addUrl(f.name)} disabled={justCreated || limitReached}>
                                    <Plus size={12} /> {t('url.add')}{limitReached ? ` (max. ${maxCount})` : ''}
                                  </button>
                                </>
                              )
                            })()}
                          </>
                        ) : (
                          (() => {
                            const entry = ((val as PidEntry | undefined) ?? { value: '', label: '' })
                            return (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <input id={fieldInputId} className="fld mono" value={entry.value}
                              type="url"
                              onChange={e => setField(f.name, { ...entry, value: e.target.value })}
                              placeholder="https://…"
                              disabled={justCreated} style={{ flex: 2 }} />
                            <input className="fld" value={entry.label}
                              aria-label={`${getLabel(f, f.name)} – ${t('url.linkLabel')}`}
                              onChange={e => setField(f.name, { ...entry, label: e.target.value })}
                              placeholder={t('url.linkLabel')}
                              disabled={justCreated} style={{ flex: 1 }} />
                          </div>
                            )
                          })()
                        )
                      ) : repeatable ? (
                        <>
                          {(vals ?? []).map((v, i) => (
                            <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                              {f.field_type === 'date' ? (
                                <DateInput
                                  id={i === 0 ? fieldInputId : `${fieldInputId}-${i}`}
                                  ariaLabelledBy={i > 0 ? fieldLabelId : undefined}
                                  value={String(v)}
                                  onChange={value => updateRepeat(f.name, i, value)}
                                  disabled={justCreated}
                                  field={f}
                                />
                              ) : f.field_type === 'number' ? (
                                <NumberInput
                                  id={i === 0 ? fieldInputId : `${fieldInputId}-${i}`}
                                  ariaLabelledBy={i > 0 ? fieldLabelId : undefined}
                                  value={v}
                                  onChange={value => updateRepeat(f.name, i, value)}
                                  placeholder={t('numberInput.placeholder')}
                                  disabled={justCreated}
                                />
                              ) : (
                                <input
                                  id={i === 0 ? fieldInputId : `${fieldInputId}-${i}`}
                                  aria-labelledby={i > 0 ? fieldLabelId : undefined}
                                  className="fld" value={v}
                                  onChange={e => updateRepeat(f.name, i, e.target.value)}
                                  placeholder={getLabel(f, f.name)}
                                  disabled={justCreated} />
                              )}
                              <button className="btn sm ico gh" onClick={() => removeRepeat(f.name, i)} disabled={justCreated}><X size={12} /></button>
                            </div>
                          ))}
                          {(() => {
                            const maxCount = f.settings?.max_count as number | undefined
                            const limitReached = typeof maxCount === 'number' && (vals?.length ?? 0) >= maxCount
                            return (
                              <button className="btn sm gh" onClick={() => addRepeat(f.name)} disabled={justCreated || limitReached}>
                                <Plus size={12} /> Weiteren Wert{limitReached ? ` (max. ${maxCount})` : ''}
                              </button>
                            )
                          })()}
                        </>
                      ) : f.field_type === 'boolean' ? (
                        <label className="form-checkbox">
                          <input type="checkbox" className="ck"
                            checked={Boolean(val)}
                            onChange={e => setField(f.name, e.target.checked)}
                            disabled={justCreated} />
                          <span style={{ fontSize: 13 }}>{f.label.de}</span>
                        </label>
                      ) : f.field_type === 'date' ? (
                        <DateInput id={fieldInputId} value={(val as string) ?? ''}
                          onChange={value => {
                            setField(f.name, value)
                            clearFieldFeedback(f.name)
                          }}
                          onBlur={() => handleFieldBlur(f)}
                          disabled={justCreated}
                          field={f}
                          style={getFeedbackStyle(f.name)} />
                      ) : f.field_type === 'number' ? (
                        <NumberInput
                          id={fieldInputId}
                          value={val}
                          onChange={value => {
                            setField(f.name, value)
                            clearFieldFeedback(f.name)
                          }}
                          onBlur={() => handleFieldBlur(f)}
                          placeholder={t('numberInput.placeholder')}
                          disabled={justCreated}
                          style={getFeedbackStyle(f.name)}
                        />
                      ) : f.field_type === 'richtext' ? (
                        <RichTextEditor
                          ariaLabelledBy={fieldLabelId}
                          value={(val as string) ?? ''}
                          onChange={v => { setField(f.name, v); clearFieldFeedback(f.name) }}
                          placeholder={getLabel(f, f.name)}
                          disabled={justCreated}
                          style={getFeedbackStyle(f.name)} />
                      ) : (
                        <input id={fieldInputId} className="fld"
                          value={(val as string) ?? ''}
                          onChange={e => {
                            setField(f.name, e.target.value)
                            clearFieldFeedback(f.name)
                          }}
                          onBlur={() => handleFieldBlur(f)}
                          placeholder={getLabel(f, f.name)}
                          disabled={justCreated}
                          style={getFeedbackStyle(f.name)} />
                      )}
                      {(fieldErrors[f.name] || fieldWarnings[f.name]) && (
                        <div style={{ fontSize: 11, color: fieldErrors[f.name] ? '#dc2626' : '#92400e', marginTop: 4 }}>
                          {fieldErrors[f.name] ?? fieldWarnings[f.name]}
                        </div>
                      )}
                    </fieldset>
                  )
                })}
                {legacyEntries.length > 0 && (
                  <section aria-label={t('legacy.heading')} style={{ marginTop: 16, borderTop: '1px solid var(--border-s)', paddingTop: 12 }}>
                    <div className="lbl">{t('legacy.heading')}</div>
                    {legacyEntries.map(([name, value]) => (
                      <div key={name} className="fg-2" style={{ alignItems: 'center', marginTop: 6 }}>
                        <code style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{name}: {JSON.stringify(value)}</code>
                        <button type="button" className="btn sm gh dn" onClick={() => {
                          setValues(current => {
                            const next = { ...current }
                            delete next[name]
                            return next
                          })
                          setIsDirty(true)
                        }}>{t('legacy.remove')}</button>
                      </div>
                    ))}
                  </section>
                )}

                {displayFields.length === 0 && !showIdno && !subtypeKey && !showGeo && (
                  <div className="empty">Keine Felder definiert. Schema unter Konfiguration → Schemata anlegen.</div>
                )}
                {displayFields.length === 0 && (showIdno || subtypeKey || showGeo) && (
                  <div style={{ fontSize: 12, color: 'var(--fg-3)', paddingTop: 4 }}>
                    Keine weiteren dynamischen Felder. Schema unter Konfiguration → Schemata anlegen.
                  </div>
                )}
              </div>
            </div>
          </div>

          {showTwoCol && (
            <div className="form-side">
              {recordType === 'object' && availableCollections.length > 0 && (
                <div className="card collection-card" style={{ marginBottom: 14 }}>
                  <div className="hd">Sammlung</div>
                  <div className="bd">
                    <div className="field">
                      <label className="lbl" htmlFor={`${formId}-collection`}>Sammlung <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>(optional)</span></label>
                      <select
                        id={`${formId}-collection`}
                        className="fld"
                        value={selectedCollectionId}
                        onChange={e => { setSelectedCollectionId(e.target.value); setIsDirty(true) }}
                        disabled={justCreated}
                      >
                        <option value="">– Keine –</option>
                        {availableCollections.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {showMedia && (
                <div className="card media-card" style={{ marginBottom: 14 }} data-tour="media-section">
                  <div className="hd">
                    <span>Medien</span>
                    {mediaFiles.length > 0 && <span className="sub">{mediaFiles.length} Datei{mediaFiles.length !== 1 ? 'en' : ''}</span>}
                    <span className="grow" />
                    {recordType === 'object' && savedId && features.includes('export') && (
                      <span className="right">
                        <button
                          type="button"
                          className="btn sm ico gh"
                          onClick={handleDownloadPreservationBag}
                          title={t('preservation.bagTitle')}
                        >
                          <Download size={12} />
                        </button>
                      </span>
                    )}
                  </div>
                  <div className="bd">
                    {mediaFiles.length > 0 && (
                      <div style={{ marginBottom: 12, display: 'grid', gap: 10 }}>
                        {mediaFiles.map(f => (
                          <div key={f.id} style={{ position: 'relative', borderRadius: 6, overflow: 'hidden', border: '1px solid var(--border-s)', background: 'var(--bg-s)' }}>
                            <button type="button" onClick={() => setLightboxMedia(f)} style={{ display: 'block', width: '100%', overflow: 'hidden', padding: 0, border: 0, cursor: 'zoom-in', background: 'transparent', ...(f.category !== 'audio' ? { aspectRatio: '1' } : {}) }}>
                              {f.status === 'error' ? (
                                <div style={{ width: '100%', aspectRatio: '1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                                  <AlertCircle size={18} style={{ color: '#dc2626' }} />
                                  <span style={{ fontSize: 9, color: '#dc2626' }}>Fehler</span>
                                </div>
                              ) : f.status === 'pending' ? (
                                <div style={{ width: '100%', aspectRatio: '1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                                  <div style={{ width: 18, height: 18, border: '2px solid var(--border-s)', borderTopColor: 'var(--fg-3)', borderRadius: '50%', animation: 'spin .7s linear infinite' }} />
                                  <span style={{ fontSize: 9, color: 'var(--fg-3)' }}>Verarbeite…</span>
                                </div>
                              ) : f._links?.thumbnail ? (
                                <ImageThumb objectId={savedId!} mediaId={f.id} alt={f.filename} />
                              ) : f.category === 'video' ? (
                                <div style={{ width: '100%', aspectRatio: '1' }}>
                                  <VideoThumb objectId={savedId!} mediaId={f.id} />
                                </div>
                              ) : f.category === 'audio' ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px' }}>
                                  <Music size={16} style={{ color: 'var(--fg-3)' }} />
                                  <span style={{ fontSize: 10, color: 'var(--fg-3)' }}>Audio</span>
                                </div>
                              ) : f.category === 'pdf' ? (
                                <div style={{ width: '100%', aspectRatio: '1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                                  <FileText size={20} style={{ color: 'var(--fg-3)' }} />
                                  <span style={{ fontSize: 9, color: 'var(--fg-3)' }}>PDF</span>
                                </div>
                              ) : f.category === 'model' ? (
                                <div style={{ width: '100%', aspectRatio: '1', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                                  <Box size={20} style={{ color: 'var(--fg-3)' }} />
                                  <span style={{ fontSize: 9, color: 'var(--fg-3)' }}>3D</span>
                                </div>
                              ) : (
                                <div style={{ width: '100%', aspectRatio: '1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <File size={20} style={{ color: 'var(--fg-3)' }} />
                                </div>
                              )}
                            </button>
                            <div style={{ padding: '6px 8px', display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'space-between' }}>
                              <span style={{ fontSize: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title={f.filename}>{f.filename}</span>
                              <button
                                className={`btn sm${f.is_primary ? ' pri' : ' gh'}`}
                                style={{ fontSize: 10, padding: '1px 4px', flexShrink: 0 }}
                                onClick={() => handleSetPrimary(f.id)}
                                title={f.is_primary ? 'Primärbild' : 'Als Primärbild setzen'}
                                disabled={f.is_primary}
                              >
                                {f.is_primary ? '★' : '☆'}
                              </button>
                              <button
                                className={`btn sm ico${f.is_public ? ' gh' : ' dn'}`}
                                style={{ padding: '1px 4px', flexShrink: 0 }}
                                onClick={() => handleToggleMediaPublic(f.id, !f.is_public)}
                                title={f.is_public ? 'Öffentlich sichtbar – zum Verbergen im Portal klicken' : 'Im Portal verborgen – zum Freigeben klicken'}
                              >
                                <Eye size={10} style={f.is_public ? undefined : { opacity: 0.35 }} />
                              </button>
                              <button className="btn sm ico gh dn" style={{ padding: '1px 4px' }} onClick={() => handleDeleteMedia(f.id)} title="Löschen"><Trash size={10} /></button>
                            </div>
                            <select
                              className="fld"
                              style={{ fontSize: 10, padding: '2px 4px', height: 22, borderRadius: 0, border: '0 solid var(--border-s)', borderTopWidth: 1 }}
                              value={f.media_type ?? ''}
                              onChange={e => handleSetMediaType(f.id, e.target.value || null)}
                            >
                              <option value="">Typ: –</option>
                              {mediaTypeTerms.map(t => (
                                <option key={t.id} value={t.term}>Typ: {getLabel(t, t.term)}</option>
                              ))}
                            </select>
                            <div style={{ borderTop: '1px solid var(--border-s)' }}>
                              <button type="button" onClick={() => setOpenRightsMediaId(current => current === f.id ? null : f.id)} style={{ width: '100%', padding: '5px 8px', border: 0, background: 'none', textAlign: 'left', fontSize: 10, color: 'var(--fg)' }}>
                                {t('mediaRightsToggle')} {openRightsMediaId === f.id ? '⌃' : '⌄'}
                              </button>
                              {(f.license_uri || f.rights_holder?.name) && <div style={{ padding: '0 8px 5px', fontSize: 10, color: 'var(--fg)' }}>{[f.license_uri, f.rights_holder?.name].filter(Boolean).join(' · ')}</div>}
                              {openRightsMediaId === f.id && <div style={{ padding: '0 6px 6px', display: 'grid', gap: 4 }}>
                                <input className="fld" style={{ fontSize: 10, padding: '3px 5px' }} defaultValue={f.license_uri ?? ''} data-media-rights="license_uri" list="media-license-options" placeholder={t('mediaLicenseUriPlaceholder')} aria-label={t('mediaLicenseUriPlaceholder')} onBlur={e => handleMediaRights(f.id, mediaRightsFromInputs(e.currentTarget.parentElement))} />
                                <input className="fld" style={{ fontSize: 10, padding: '3px 5px' }} defaultValue={f.rights_holder?.name ?? ''} data-media-rights="rights_holder_name" placeholder={t('mediaRightsHolderPlaceholder')} aria-label={t('mediaRightsHolderPlaceholder')} onBlur={e => handleMediaRights(f.id, mediaRightsFromInputs(e.currentTarget.parentElement))} />
                                <input className="fld" style={{ fontSize: 10, padding: '3px 5px' }} defaultValue={f.rights_holder?.uri ?? ''} data-media-rights="rights_holder_uri" placeholder={t('mediaRightsHolderUriPlaceholder')} aria-label={t('mediaRightsHolderUriPlaceholder')} onBlur={e => handleMediaRights(f.id, mediaRightsFromInputs(e.currentTarget.parentElement))} />
                                <textarea className="fld" rows={2} style={{ fontSize: 10, padding: '3px 5px', resize: 'vertical' }} defaultValue={f.credit_line ?? ''} data-media-rights="credit_line" placeholder={t('mediaCreditLinePlaceholder')} aria-label={t('mediaCreditLinePlaceholder')} title={t('mediaCreditLineHelp')} onBlur={e => handleMediaRights(f.id, mediaRightsFromInputs(e.currentTarget.parentElement))} />
                              </div>}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {hasSavedId ? (
                      <>
                      <datalist id="media-license-options">
                        {MEDIA_LICENSES.map(([uri, label]) => <option key={uri} value={uri}>{label}</option>)}
                      </datalist>
                      <div
                        className="dz"
                        style={{ padding: '20px 16px', opacity: uploading ? 0.5 : 1, border: dragOver ? '2px dashed var(--accent)' : undefined }}
                        onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={onDrop}
                      >
                        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}>
                          {uploading
                            ? <div style={{ width: 24, height: 24, border: '2px solid var(--border-s)', borderTopColor: 'var(--fg-3)', borderRadius: '50%', animation: 'spin .7s linear infinite' }} />
                            : <Upload size={24} style={{ color: 'var(--fg-4)' }} />}
                        </div>
                        {uploading && uploadProgress ? (
                          <div>
                            <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>
                              {uploadProgress.phase === 'processing'
                                ? 'Verarbeite…'
                                : `Hochladen${uploadProgress.total > 1 ? ` (${uploadProgress.done + 1}/${uploadProgress.total})` : ''} ${Math.round(uploadProgress.fraction * 100)}%`}
                            </div>
                            <div style={{ marginTop: 6, height: 4, borderRadius: 2, background: 'var(--border-s)', overflow: 'hidden' }}>
                              <div style={uploadProgress.phase === 'processing'
                                ? { height: '100%', borderRadius: 2, background: 'var(--accent)', animation: 'progress-pulse 1.1s ease-in-out infinite' }
                                : {
                                  height: '100%', borderRadius: 2, background: 'var(--accent)',
                                  width: `${((uploadProgress.done + uploadProgress.fraction) / uploadProgress.total) * 100}%`,
                                  transition: 'width .15s ease',
                                }} />
                            </div>
                          </div>
                        ) : (
                          <>
                            <div style={{ fontSize: 12 }}>{t('mediaDropHint')}</div>
                            <label className="upload-control">
                              &nbsp;{t('mediaSelect')}
                              <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }} accept="image/jpeg,image/png,image/tiff,image/webp,application/pdf,audio/mpeg,audio/wav,audio/ogg,video/mp4,video/webm,model/gltf-binary,.glb" onChange={onFileChange} />
                            </label>
                          </>
                        )}
                        {uploadError && <div style={{ fontSize: 11, color: '#dc2626', marginTop: 6 }}>{uploadError}</div>}
                      </div>
                      </>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--fg-3)', textAlign: 'center', padding: '16px 0' }}>
                        {t('mediaSaveFirst')}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {showCollectionStatus && !isNew && (
                <div className="card procedure-card" style={{ marginBottom: 14, overflow: addProcedureOpen ? 'visible' : undefined }}>
                  <div className="hd">
                    <span>Verknüpfte Vorgänge</span>
                    {procedureRels.length > 0 && <span className="sub">{procedureRels.length}</span>}
                    <div className="grow" />
                    {!addProcedureOpen && hasSavedId && (
                      <button
                        className="btn sm gh"
                        onClick={() => {
                          setAddTargetType('procedure')
                          setAddProcedureOpen(true)
                        }}
                      >
                        <Plus size={12} /> Hinzufügen
                      </button>
                    )}
                  </div>
                  <div className="bd">
                    {procedureRels.length > 0 ? (
                      <div style={{ marginBottom: addProcedureOpen ? 12 : 0 }}>
                        {procedureRels.map(r => {
                          const targetId = r.from_id === savedId ? r.to_id : r.from_id
                          return (
                            <div key={r.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--border-s)', fontSize: 12 }}>
                              <a
                                href={`#procedures-form/${targetId}`}
                                onClick={e => handleRecordLinkClick(e, 'procedure', targetId)}
                                style={{ color: 'inherit', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                title={targetId}
                              >
                                {relTitles[`procedure/${targetId}`] ?? targetId.slice(0, 8) + '…'}
                              </a>
                              <button className="btn sm ico gh dn" onClick={() => handleDeleteRelation(r.id)}><Trash size={11} /></button>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="empty" style={{ padding: addProcedureOpen ? '0 0 12px' : '8px 0' }}>Noch keine Vorgänge verknüpft.</div>
                    )}
                    {addProcedureOpen && (
                      <div style={{ borderTop: procedureRels.length > 0 ? '1px solid var(--border-s)' : undefined, paddingTop: procedureRels.length > 0 ? 12 : 0 }}>
                        <RelationInput
                          targetType="procedure"
                          fixedRelationType="concerns"
                          onAdd={entry => handleAddProcedureRelation({ id: entry.id, title: entry.label, record_type: 'procedure', status: 'draft', score: null })}
                        />
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="btn gh sm" onClick={() => setAddProcedureOpen(false)}>
                            Abbrechen
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {showStorageLocationCard && !isNew && (
                <div className="card storage-card" style={{ marginBottom: 14, overflow: addLocationOpen ? 'visible' : undefined }}>
                  <div className="hd">
                    <span>Zugeordnete Lagerorte</span>
                    {storageLocationRels.length > 0 && <span className="sub">{storageLocationRels.length}</span>}
                    <div className="grow" />
                    {!addLocationOpen && hasSavedId && canManageContent && (
                      <button className="btn sm gh" onClick={() => setAddLocationOpen(true)}>
                        <Plus size={12} /> Hinzufügen
                      </button>
                    )}
                  </div>
                  <div className="bd">
                    {storageLocationRels.length > 0 ? (
                      <div style={{ marginBottom: addLocationOpen ? 12 : 0 }}>
                        {storageLocationRels.map(r => renderRelation(r))}
                      </div>
                    ) : (
                      <div className="empty" style={{ padding: addLocationOpen ? '0 0 12px' : '8px 0' }}>Noch keinem Lagerort zugeordnet.</div>
                    )}
                    {addLocationOpen && (
                      <div style={{ borderTop: storageLocationRels.length > 0 ? '1px solid var(--border-s)' : undefined, paddingTop: storageLocationRels.length > 0 ? 12 : 0 }}>
                        <RelationInput
                          targetType="storage_location"
                          relTypeVocabId={relTypeVocabId}
                          fromType={recordType}
                          onAdd={handleAddLocationRelation}
                        />
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button className="btn gh sm" onClick={() => setAddLocationOpen(false)}>
                            Abbrechen
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {showProcedureFields && !isNew && (
                <div className="card" style={{ marginBottom: 14 }}>
                  <div className="hd">
                    <span>Objekte im Vorgang</span>
                    {objectRels.length > 0 && <span className="sub">{objectRels.length}</span>}
                  </div>
                  <div className="bd">
                    {objectRels.length > 0 ? (
                      <div style={{ marginBottom: 12 }}>
                        {objectRels.map(r => {
                          const targetId = r.from_id === savedId ? r.to_id : r.from_id
                          return (
                            <div key={r.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid var(--border-s)', fontSize: 12 }}>
                              <a
                                href={`#form/${targetId}`}
                                onClick={e => handleRecordLinkClick(e, 'object', targetId)}
                                style={{ color: 'inherit', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                                title={targetId}
                              >
                                {relTitles[`object/${targetId}`] ?? targetId.slice(0, 8) + '…'}
                              </a>
                              <span className="mono" style={{ fontSize: 10, color: 'var(--fg-3)' }}>{objectStatuses[targetId] || '–'}</span>
                              <button className="btn sm ico gh dn" onClick={() => handleDeleteRelation(r.id)}><Trash size={11} /></button>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="empty" style={{ padding: '8px 0 14px' }}>Noch keine Objekte verknüpft.</div>
                    )}
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="lbl" htmlFor={`${formId}-rel-add-object`}>Objekt hinzufügen</label>
                      <RelationInput
                        id={`${formId}-rel-add-object`}
                        targetType="object"
                        fixedRelationType="concerns"
                        onAdd={entry => handleAddObjectRelation({ id: entry.id, title: entry.label, record_type: 'object', status: 'draft', score: null })}
                      />
                    </div>
                  </div>
                </div>
              )}

              {!isNew && (
                <div className="card relations-card" style={{ marginBottom: 14 }} data-tour="relations-section">
                  <div className="hd">
                    <span>Beziehungen</span>
                    {otherRels.length > 0 && <span className="sub">{otherRels.length}</span>}
                  </div>
                  <div className="bd">
                    {canManageContent && !genericAddOpen && savedId && (
                      <button className="btn sm gh" style={{ marginBottom: 12 }} onClick={() => setGenericAddOpen(true)}><Plus size={12} /> Freie Beziehung zu anderen Haupttypen hinzufügen</button>
                    )}
                    {schemaRels.length > 0 && (
                      <section style={{ marginBottom: freeRels.length ? 14 : 0 }}>
                        <div className="lbl">Feldgebundene Beziehungen</div>
                        <div className="help" style={{ marginBottom: 6 }}>Diese Beziehungen werden in den entsprechenden Formularfeldern gepflegt.</div>
                        {schemaRels.map(r => renderRelation(r, true))}
                      </section>
                    )}
                    {freeRels.length > 0 && (
                      <section>
                        {schemaRels.length > 0 && <div className="lbl">Weitere Beziehungen</div>}
                        {freeRels.map(r => renderRelation(r))}
                      </section>
                    )}
                    {otherRels.length === 0 && (
                      <div className="empty" style={{ padding: '16px 0' }}>Noch keine Relationen.</div>
                    )}
                    {genericAddOpen && (
                      <div className="generic-relation-picker">
                        <label className="lbl" htmlFor={`${formId}-rel-target-type`}>1&nbsp; Zieltyp</label>
                        <select
                          id={`${formId}-rel-target-type`}
                          className="fld"
                          value={addTargetType}
                          onChange={e => setAddTargetType(e.target.value as RecordType)}
                        >
                          {(Object.keys(TYPE_LABELS) as RecordType[]).map(type => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
                        </select>
                        <label className="lbl" htmlFor={`${formId}-rel-generic`} style={{ marginTop: 10 }}>2–3&nbsp; Relationstyp und Datensatz</label>
                        <RelationInput
                          id={`${formId}-rel-generic`}
                          key={addTargetType}
                          targetType={addTargetType}
                          relTypeVocabId={relTypeVocabId}
                          fromType={recordType}
                          onAdd={handleAddGenericRelation}
                        />
                        <button className="btn gh sm" onClick={() => setGenericAddOpen(false)}>Abbrechen</button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {!isNew && savedId && showSnapshotsForRecord && (
                <div className="card versions-card">
                  <div
                    className="hd"
                    style={{ cursor: 'pointer' }}
                    role="button"
                    tabIndex={0}
                    aria-expanded={showSnapshots}
                    onClick={() => setShowSnapshots(s => !s)}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowSnapshots(s => !s) } }}
                  >
                    <span>Versionen ({snapshots.length})</span>
                    <div className="grow" />
                    <ChevD size={14} style={{ transform: showSnapshots ? undefined : 'rotate(-90deg)', transition: 'transform .15s' }} />
                  </div>
                  {showSnapshots && (
                    <div className="bd" style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          style={{ flex: 1, fontSize: 12, padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 4, background: 'var(--bg)', color: 'var(--fg)' }}
                          placeholder="Bezeichnung (z.B. 'vor Bearbeitung')"
                          value={snapLabel}
                          onChange={e => setSnapLabel(e.target.value)}
                        />
                        <button
                          style={{ fontSize: 12, padding: '4px 10px', background: 'var(--accent)', color: '#fff', border: 0, borderRadius: 4, cursor: 'pointer' }}
                          disabled={snapCreating || !snapLabel.trim()}
                          onClick={async () => {
                            if (!snapLabel.trim() || !savedId) return
                            setSnapCreating(true)
                            try {
                              if (!snapshotsApi) return
                              const snap = await snapshotsApi.create(savedId, snapLabel.trim())
                              setSnapshots(s => [snap, ...s])
                              setSnapLabel('')
                            } finally {
                              setSnapCreating(false)
                            }
                          }}
                        >
                          {snapCreating ? '…' : 'Speichern'}
                        </button>
                      </div>
                      {snapshots.length === 0 && (
                        <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>Noch keine Versionen.</div>
                      )}
                      {snapshots.map(snap => (
                        <div key={snap.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600 }}>{snap.label}</div>
                            <div style={{ color: 'var(--fg-3)' }}>{new Date(snap.created_at).toLocaleString('de')}</div>
                          </div>
                          <button
                            style={{ fontSize: 11, padding: '3px 8px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer' }}
                            disabled={snapRestoring === snap.id}
                            onClick={() => {
                              if (!savedId) return
                              setConfirmState({
                                message: `Version „${snap.label}" wiederherstellen?`,
                                confirmLabel: 'Wiederherstellen',
                                onConfirm: async () => {
                                  setSnapRestoring(snap.id)
                                  try {
                                    if (!snapshotsApi) return
                                    const restored = await snapshotsApi.restore(savedId, snap.id, version ?? undefined)
                                    setStatus(restored.status as Status)
                                    setIdno(restored.idno ?? '')
                                    setValues(restored.metadata_ as Record<string, unknown>)
                                    setAiProvenance({})
                                    setVersion(restored.version)
                                    setSchemaIncomplete(Boolean(restored.schema_incomplete))
                                    if (showCollectionStatus) {
                                      setCollectionStatus((restored as { collection_status?: string | null }).collection_status ?? 'active')
                                    }
                                    if (showParentCollection && 'parent_id' in restored) {
                                      setParentId((restored as KatalonCollection).parent_id ?? null)
                                    }
                                    setBaseValues(restored.metadata_ as Record<string, unknown>)
                                    setIsDirty(false)
                                  } catch (e) {
                                    setError((e as Error).message)
                                  } finally {
                                    setSnapRestoring(null)
                                    setConfirmState(null)
                                  }
                                },
                              })
                            }}
                          >
                            {snapRestoring === snap.id ? '…' : 'Wiederherstellen'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!isNew && (
                <div className="card audit-card">
                  <div
                    className="hd"
                    style={{ cursor: 'pointer' }}
                    role="button"
                    tabIndex={0}
                    aria-expanded={showAudit}
                    onClick={() => {
                      if (!showAudit && savedId) loadAudit(savedId)
                      setShowAudit(a => !a)
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        if (!showAudit && savedId) loadAudit(savedId)
                        setShowAudit(a => !a)
                      }
                    }}
                  >
                    <span>Audit-Log</span>
                    <div className="grow" />
                    <ChevD size={14} style={{ transform: showAudit ? undefined : 'rotate(-90deg)', transition: 'transform .15s' }} />
                  </div>
                  {showAudit && (
                    <div className="bd" style={{ padding: '8px 0' }}>
                      {auditLoading && <div style={{ padding: '6px 16px', fontSize: 12, color: 'var(--fg-3)' }}>Lade…</div>}
                      {!auditLoading && auditEntries.length === 0 && (
                        <div style={{ padding: '6px 16px', fontSize: 12, color: 'var(--fg-3)' }}>Keine Einträge.</div>
                      )}
                      {!auditLoading && auditEntries.map(evt => (
                        <div key={evt.id} style={{ padding: '6px 16px', fontSize: 12, borderBottom: '1px solid var(--border)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ fontWeight: 600 }}>{evt.action}</span>
                            <span style={{ color: 'var(--fg-3)' }}>{new Date(evt.created_at).toLocaleString('de-CH')}</span>
                          </div>
                          <div style={{ color: 'var(--fg-2)' }}>von {evt.user_name ?? evt.user_id ?? '–'}</div>
                          {(() => {
                            const cf = evt.changed_fields as { old?: Record<string, unknown>; new?: Record<string, unknown> } | undefined
                            const newVals = cf?.new
                            if (!newVals || Object.keys(newVals).length === 0) return null
                            const oldVals = cf?.old ?? {}
                            return (
                              <div style={{ marginTop: 4, display: 'grid', gap: 2 }}>
                                {Object.keys(newVals).map(field => (
                                  <div key={field} style={{ color: 'var(--fg-2)' }}>
                                    <span style={{ fontWeight: 600 }}>{field}</span>
                                    {field in oldVals && (
                                      <>: <span style={{ textDecoration: 'line-through', color: 'var(--fg-3)' }}>{String(oldVals[field] ?? '–')}</span> → </>
                                    )}
                                    {!(field in oldVals) && ': '}
                                    <span>{String(newVals[field] ?? '–')}</span>
                                  </div>
                                ))}
                              </div>
                            )
                          })()}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {lightboxMedia && savedId && (
        <MediaLightbox objectId={savedId} media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
      )}
      {addToWorkingSetOpen && currentId && (
        <AddToWorkingSetModal
          recordType={recordType}
          recordIds={[currentId]}
          onClose={() => setAddToWorkingSetOpen(false)}
          onSuccess={() => {
            setAddToWorkingSetOpen(false)
            loadAssignedWorkingSets()
          }}
        />
      )}
      {showLockModal && (
        <div className="batch-modal-backdrop" onClick={() => setShowLockModal(false)} role="dialog" aria-modal="true">
          <div className="batch-modal" style={{ width: 480 }} onClick={e => e.stopPropagation()}>
            <div className="batch-modal-header">
              <h2>Datensatz sperren</h2>
              <button type="button" className="btn ico gh" onClick={() => setShowLockModal(false)} aria-label="Schließen"><X size={16} /></button>
            </div>
            <div className="batch-modal-body">
              {lockModalError && (
                <div style={{ marginBottom: 16, padding: 10, background: '#fee2e2', color: '#991b1b', borderRadius: 6, fontSize: 13 }}>
                  {lockModalError}
                </div>
              )}
              <div style={{ marginBottom: 16 }}>
                <label htmlFor={`${formId}-lock-reason`} style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4, color: 'var(--fg-2)' }}>Grund (optional)</label>
                <textarea id={`${formId}-lock-reason`} className="fld" rows={3} value={lockReason} onChange={e => setLockReason(e.target.value)} placeholder="z.B. Übernahme aus Altbestand, warte auf Rückmeldung…" style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical' }} />
              </div>
              <div>
                <label htmlFor={`${formId}-lock-expires`} style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4, color: 'var(--fg-2)' }}>Ablaufdatum (optional)</label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input id={`${formId}-lock-expires`} className="fld" type="date" value={lockExpires} onChange={e => setLockExpires(e.target.value)} min={new Date().toISOString().split('T')[0]} style={{ flex: 1, boxSizing: 'border-box' }} />
                  {lockExpires && (
                    <button type="button" className="btn ico gh" onClick={() => setLockExpires('')} aria-label="Datum entfernen" style={{ flexShrink: 0 }}><X size={14} /></button>
                  )}
                </div>
              </div>
            </div>
            <div className="batch-modal-footer">
              <button type="button" className="btn gh" onClick={() => setShowLockModal(false)} disabled={lockLoading}>Abbrechen</button>
              <button type="button" className="btn pri" onClick={handleLockSubmit} disabled={lockLoading}>{lockLoading ? 'Sperre setzen…' : 'Sperren'}</button>
            </div>
          </div>
        </div>
      )}
      {showDiscardModal && (
        <div className="batch-modal-backdrop" onClick={closeDiscardModal} role="dialog" aria-modal="true">
          <div className="batch-modal" onClick={e => e.stopPropagation()} style={{ width: 480 }}>
            <div className="batch-modal-header">
              <h2>{t('unsavedChangesModal.title')}</h2>
              <button type="button" className="btn sm ico gh" onClick={closeDiscardModal} aria-label="Schließen">
                <X size={16} />
              </button>
            </div>
            <div className="batch-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="batch-warning">
                <Alert size={18} />
                <div style={{ flex: 1 }}>
                  <p style={{ margin: 0, fontSize: 13, color: '#92400e' }}>
                    {t('unsavedChangesModal.prompt')}
                  </p>
                </div>
              </div>
            </div>
            <div className="batch-modal-footer">
              <button type="button" className="btn" onClick={closeDiscardModal}>
                {t('unsavedChangesModal.stay')}
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  const target = pendingRecordNav
                  setIsDirty(false)
                  closeDiscardModal()
                  if (target) navigateToRecord(target.type, target.id)
                  else onBack?.()
                }}
              >
                {t('unsavedChangesModal.discard')}
              </button>
            </div>
          </div>
        </div>
      )}
      {deleteDialogs}
      {confirmState && (
        <ConfirmModal
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          cancelLabel="Abbrechen"
          danger={confirmState.danger}
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  )
}
