// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { useState, useEffect, useCallback, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { adminConfig, authority, getTokenUser, schema, subtypes, vocabularies } from '../../api/client'
import type { AuthoritySource, RelationCounterpart, SchemaImportResult } from '../../api/client'
import { RelationCounterpartHint } from './RelationCounterpartHint'
import type { FieldDefinition, RecordSubtype, Vocabulary, VocabularyTerm } from '../../types'
import { getLabel } from '../../types'
import { Alert, Archive, Check, ChevD, ChevU, Copy, Edit, Grip, Lightning, Plus, RotateCcw, Trash, X } from '../ui/Icons'
import { ActionMenu } from '../ui/ActionMenu'
import { SchemaAiAssist } from './SchemaAiAssist'
import { ScreenFormSections } from './ScreenFormSections'
import { LabelEditor } from '../ui/LabelEditor'
import { useSupportedLanguages } from '../../hooks/useSupportedLanguages'
import { ConfirmModal } from '../ui/ConfirmModal'
import { FILE_FIELD_TARGET_TYPES } from './schemaConstants'
import { DatePatternField } from '../ui/DatePatternField'

type DestructiveReconfigWarning = { kind: 'translatable' | 'repeatable' | 'fieldType'; count: number; newFieldType?: string }
const FIELD_TYPES = ['text', 'richtext', 'date', 'number', 'boolean', 'vocab', 'vocab_free', 'relation', 'geo', 'pid', 'url', 'authority', 'file', 'group'] as const
const VOCABULARY_TERM_FIELD_TYPES = ['text', 'number', 'boolean', 'authority'] as const
export { FIELD_TYPE_LABELS } from './schemaConstants'

// Field types allowed as sub-fields of a group (no recursion)
const SUB_FIELD_TYPES = ['text', 'richtext', 'date', 'number', 'boolean', 'vocab', 'vocab_free', 'relation', 'authority', 'url', 'geo', 'file'] as const
type SubFieldType = typeof SUB_FIELD_TYPES[number]

type SubFieldFormState = {
  id?: string
  name: string
  label: Record<string, string>
  help_text: Record<string, string>
  field_type: SubFieldType
  is_required: boolean
  is_public: boolean
  /** Kept from the stored field: facets are toggled in the facet settings. */
  is_facet: boolean
  facet_granularity: '' | 'decade' | 'century' | 'year'
  date_format: Record<string, string>
  sort_order: number
  validation_regex: string
  vocabulary_id: string
  relation_target_type: string
  relation_type_vocab: string
  authority_source: string
  ai_enabled: boolean
  ai_mode: 'text' | 'vision'
  ai_prompt: string
  ai_include_fields: string[]
  ai_send_existing_value: boolean
}

type FieldFormState = {
  target_type: string
  target_subtype: string
  name: string
  label: Record<string, string>
  help_text: Record<string, string>
  field_type: string
  is_required: boolean
  is_repeatable: boolean
  is_translatable: boolean
  max_count: string
  sort_order: number
  validation_regex: string
  authority_source: string
  pid_provider: string
  /** Date fields: portal facet buckets ('' = no date facet grouping). */
  facet_granularity: '' | 'decade' | 'century' | 'year'
  /** Date fields: display pattern per language (Unicode tokens); none = ISO. */
  date_format: Record<string, string>
  show_in_detail: boolean
  show_in_list: boolean
  detail_slot: 'main' | 'sidebar'
  detail_role: 'none' | 'description'
  is_public: boolean
  is_facet: boolean
  is_searchable: boolean
  vocabulary_id: string
  relation_target_type: string
  relation_target_subtype: string
  relation_type_vocab: string
  fixed_relation_type: string
  inherited_fields: string[]
  show_place_map: boolean
  emphasize_first_child: boolean
  default_value: unknown
  is_locked: boolean
  ai_enabled: boolean
  ai_mode: 'text' | 'vision'
  ai_prompt: string
  ai_include_fields: string[]
  ai_send_existing_value: boolean
  ai_translation_enabled: boolean
  // sub-fields of this group field (populated when editing an existing group field)
  subFields?: FieldDefinition[]
}

function emptyForm(targetType: string, sortOrder: number, subtype: string): FieldFormState {
  return { target_type: targetType, target_subtype: subtype, name: '', label: {}, help_text: {}, field_type: 'text', is_required: false, is_repeatable: false, is_translatable: false, max_count: '', sort_order: sortOrder, validation_regex: '', authority_source: 'gnd', pid_provider: 'dnb_urn', facet_granularity: '', date_format: {}, show_in_detail: true, show_in_list: false, detail_slot: 'sidebar', detail_role: 'none', is_public: true, is_facet: false, is_searchable: true, vocabulary_id: '', relation_target_type: 'entity', relation_target_subtype: '', relation_type_vocab: '', fixed_relation_type: '', inherited_fields: [], show_place_map: false, emphasize_first_child: false, default_value: '', is_locked: false, ai_enabled: false, ai_mode: 'text', ai_prompt: '', ai_include_fields: [], ai_send_existing_value: false, ai_translation_enabled: false }
}

function fieldToForm(f: FieldDefinition): FieldFormState {
  return {
    target_type: f.target_type,
    target_subtype: f.target_subtype ?? '',
    name: f.name,
    label: { ...f.label },
    help_text: { ...(f.help_text ?? {}) },
    field_type: f.field_type,
    is_required: f.is_required,
    is_repeatable: f.is_repeatable,
    is_translatable: f.is_translatable ?? false,
    max_count: f.settings?.max_count != null ? String(f.settings.max_count) : '',
    sort_order: f.sort_order,
    validation_regex: (f.settings?.validation_regex as string) ?? '',
    authority_source: (f.settings?.source as string) ?? 'gnd',
    pid_provider: (f.settings?.pid_provider as string) ?? 'dnb_urn',
    facet_granularity: (f.settings?.facet_granularity as FieldFormState['facet_granularity']) ?? '',
    date_format: datePatternsFromSettings(f.settings),
    show_in_detail: f.show_in_detail ?? true,
    show_in_list: f.show_in_list ?? false,
    detail_slot: f.detail_slot ?? 'sidebar',
    detail_role: f.detail_role ?? 'none',
    is_public: f.is_public ?? true,
    is_facet: f.is_facet ?? false,
    is_searchable: f.is_searchable ?? true,
    vocabulary_id: (f.settings?.vocabulary_id as string) ?? '',
    relation_target_type: (f.settings?.target_type as string) ?? 'entity',
    relation_target_subtype: (f.settings?.target_subtype as string) ?? '',
    relation_type_vocab: (f.settings?.relation_type_vocab as string) ?? '',
    fixed_relation_type: (f.settings?.fixed_relation_type as string) ?? '',
    inherited_fields: (f.settings?.inherited_fields as string[]) ?? [],
    show_place_map: Boolean(f.settings?.show_place_map),
    emphasize_first_child: Boolean(f.settings?.emphasize_first_child),
    default_value: f.settings?.default_value ?? '',
    is_locked: Boolean(f.settings?.is_locked),
    ai_enabled: Boolean((f.settings?.ai_config as Record<string, unknown> | undefined)?.enabled),
    ai_mode: (((f.settings?.ai_config as Record<string, unknown> | undefined)?.mode as 'text' | 'vision' | undefined) ?? 'text'),
    ai_prompt: ((f.settings?.ai_config as Record<string, unknown> | undefined)?.prompt as string) ?? '',
    ai_include_fields: ((f.settings?.ai_config as Record<string, unknown> | undefined)?.include_fields as string[]) ?? [],
    ai_send_existing_value: Boolean((f.settings?.ai_config as Record<string, unknown> | undefined)?.send_existing_value),
    ai_translation_enabled: Boolean((f.settings?.ai_translation as Record<string, unknown> | undefined)?.enabled),
    subFields: f.children ?? [],
  }
}

interface FieldDetailProps {
  form: FieldFormState
  availableFields: FieldDefinition[]
  fieldId: string | null   // null when creating a new field
  isNew: boolean
  saving: boolean
  error: string | null
  showSubtype: boolean
  authoritySources: AuthoritySource[]
  pidProviders: ('ark' | 'dnb_urn')[]
  aiAvailable: boolean
  onChange: (form: FieldFormState) => void
  onSave: () => void
  onDelete: () => void
  onDuplicate?: () => void
  onClose: () => void
  onSubFieldChange: () => void  // reload field list after sub-field create/delete
  onRequestDeleteSubfield?: (sf: FieldDefinition) => void
  onRequestHardDeleteSubfield?: (sf: FieldDefinition) => void
  onRestoreSubfield?: (sf: FieldDefinition) => void
  isAdmin?: boolean
}

function toSlug(label: string): string {
  return label
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/** Stored `date_format` (pattern per language, or one pattern for all) → editor state. */
function datePatternsFromSettings(settings: Record<string, unknown> | undefined): Record<string, string> {
  const value = settings?.date_format
  if (typeof value === 'string') return value ? { de: value } : {}
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
}

/** Editor state → `settings` entry; empty patterns are left out, none at all means ISO. */
function datePatternSetting(patterns: Record<string, string>): { date_format?: Record<string, string> } {
  const set = Object.entries(patterns).map(([lang, p]) => [lang, p.trim()] as const).filter(([, p]) => p)
  return set.length ? { date_format: Object.fromEntries(set) } : {}
}

function emptySubFieldForm(sortOrder: number, authoritySource: string): SubFieldFormState {
  return { name: '', label: {}, help_text: {}, field_type: 'text', is_required: false, is_public: true, is_facet: false, facet_granularity: '', date_format: {}, sort_order: sortOrder, validation_regex: '', vocabulary_id: '', relation_target_type: 'entity', relation_type_vocab: '', authority_source: authoritySource, ai_enabled: false, ai_mode: 'text', ai_prompt: '', ai_include_fields: [], ai_send_existing_value: false }
}

function FieldDetail({ form, availableFields, fieldId, isNew, saving, error, showSubtype, authoritySources, pidProviders, aiAvailable, onChange, onSave, onDelete, onDuplicate, onClose, onSubFieldChange, onRequestDeleteSubfield, onRequestHardDeleteSubfield, onRestoreSubfield, isAdmin }: FieldDetailProps) {
  const { t } = useTranslation('screenSchema')
  const formId = useId()
  const [nameManuallyEdited, setNameManuallyEdited] = useState(false)
  const languages = useSupportedLanguages()
  const primaryLang = languages[0] ?? 'de'

  // Sub-field editing state (only relevant when form.field_type === 'group')
  const [subFieldEditing, setSubFieldEditing] = useState<'new' | string | null>(null)
  const [subFieldForm, setSubFieldForm] = useState<SubFieldFormState | null>(null)
  const [subFieldSaving, setSubFieldSaving] = useState(false)
  const [subFieldError, setSubFieldError] = useState<string | null>(null)
  const [subNameManual, setSubNameManual] = useState(false)

  function openNewSubField() {
    setSubFieldEditing('new')
    setSubFieldForm(emptySubFieldForm(
      form.subFields?.length ?? 0,
      authoritySources.find(source => source.is_enabled)?.id ?? '',
    ))
    setSubFieldError(null)
    setSubNameManual(false)
  }

  function openEditSubField(sf: FieldDefinition) {
    setSubFieldEditing(sf.id)
    setSubFieldForm({
      id: sf.id,
      name: sf.name,
      label: { ...sf.label },
      help_text: { ...(sf.help_text ?? {}) },
      field_type: sf.field_type as SubFieldType,
      is_required: sf.is_required,
      is_public: sf.is_public ?? true,
      is_facet: sf.is_facet ?? false,
      facet_granularity: (sf.settings?.facet_granularity as SubFieldFormState['facet_granularity']) ?? '',
      date_format: datePatternsFromSettings(sf.settings),
      sort_order: sf.sort_order,
      validation_regex: (sf.settings?.validation_regex as string) ?? '',
      vocabulary_id: (sf.settings?.vocabulary_id as string) ?? '',
      relation_target_type: (sf.settings?.target_type as string) ?? 'entity',
      relation_type_vocab: (sf.settings?.relation_type_vocab as string) ?? '',
      authority_source: (sf.settings?.source as string) ?? '',
      ai_enabled: Boolean((sf.settings?.ai_config as Record<string, unknown> | undefined)?.enabled),
      ai_mode: (((sf.settings?.ai_config as Record<string, unknown> | undefined)?.mode as 'text' | 'vision' | undefined) ?? 'text'),
      ai_prompt: ((sf.settings?.ai_config as Record<string, unknown> | undefined)?.prompt as string) ?? '',
      ai_include_fields: ((sf.settings?.ai_config as Record<string, unknown> | undefined)?.include_fields as string[]) ?? [],
      ai_send_existing_value: Boolean((sf.settings?.ai_config as Record<string, unknown> | undefined)?.send_existing_value),
    })
    setSubFieldError(null)
    setSubNameManual(true)
  }

  async function handleSubFieldSave() {
    if (!subFieldForm || !fieldId) return
    if (!subFieldForm.name.trim()) { setSubFieldError(t('fieldDetail.subFieldErrorNameEmpty')); return }
    if (subFieldForm.field_type === 'relation' && !subFieldForm.relation_type_vocab) {
      setSubFieldError(t('fieldDetail.subFieldErrorRelationVocab'))
      return
    }
    if (subFieldForm.field_type === 'authority' && !authoritySources.some(source => source.is_enabled && source.id === subFieldForm.authority_source)) {
      setSubFieldError(t('fieldDetail.subFieldErrorAuthoritySource'))
      return
    }
    setSubFieldSaving(true)
    setSubFieldError(null)
    const data = {
      target_type: form.target_type,
      target_subtype: form.target_subtype || null,
      name: subFieldForm.name,
      label: subFieldForm.label,
      help_text: subFieldForm.help_text,
      field_type: subFieldForm.field_type,
      is_required: subFieldForm.is_required,
      is_repeatable: false,
      is_translatable: false,
      sort_order: subFieldForm.sort_order,
      show_in_detail: true,
      show_in_list: false,
      is_public: subFieldForm.is_public,
      // Facet state is managed in the facet settings; never reset it here.
      is_facet: subFieldForm.is_public && subFieldForm.is_facet,
      is_searchable: true,
      settings: {
        ...(subFieldForm.validation_regex.trim() ? { validation_regex: subFieldForm.validation_regex.trim() } : {}),
        ...((subFieldForm.field_type === 'vocab' || subFieldForm.field_type === 'vocab_free') && subFieldForm.vocabulary_id ? { vocabulary_id: subFieldForm.vocabulary_id } : {}),
        ...(subFieldForm.field_type === 'date' && subFieldForm.facet_granularity ? { facet_granularity: subFieldForm.facet_granularity } : {}),
        ...(subFieldForm.field_type === 'date' ? datePatternSetting(subFieldForm.date_format) : {}),
        ...(subFieldForm.field_type === 'relation' ? {
          target_type: subFieldForm.relation_target_type,
          relation_type_vocab: subFieldForm.relation_type_vocab,
        } : {}),
        ...(subFieldForm.field_type === 'authority' ? { source: subFieldForm.authority_source } : {}),
        ...(subFieldForm.ai_enabled ? {
          ai_config: {
            enabled: true,
            mode: subFieldForm.ai_mode,
            prompt: subFieldForm.ai_prompt.trim(),
            include_fields: subFieldForm.ai_include_fields,
            send_existing_value: subFieldForm.ai_send_existing_value,
          },
        } : {}),
      },
      parent_id: fieldId,
    }
    try {
      if (subFieldEditing === 'new') {
        await schema.create(data)
      } else {
        await schema.update(subFieldEditing!, { ...data, parent_id: fieldId })
      }
      setSubFieldEditing(null)
      setSubFieldForm(null)
      onSubFieldChange()
    } catch (e) {
      setSubFieldError((e as Error).message)
    } finally {
      setSubFieldSaving(false)
    }
  }

  const activeSubFields = (form.subFields ?? []).filter(f => !f.is_deleted)
  const activeSubFieldCount = activeSubFields.length
  const subFieldIndex = (sf: FieldDefinition) => activeSubFields.findIndex(f => f.id === sf.id)

  async function handleSubFieldMove(sf: FieldDefinition, direction: -1 | 1) {
    const active = (form.subFields ?? []).filter(f => !f.is_deleted)
    const from = active.findIndex(f => f.id === sf.id)
    const to = from + direction
    if (from === -1 || to < 0 || to >= active.length) return
    const reordered = [...active]
    const [moved] = reordered.splice(from, 1)
    reordered.splice(to, 0, moved)
    try {
      await Promise.all(reordered.flatMap((f, index) => f.sort_order === index ? [] : [schema.update(f.id, {
        target_type: f.target_type,
        target_subtype: f.target_subtype,
        name: f.name,
        label: f.label,
        help_text: f.help_text ?? {},
        field_type: f.field_type,
        is_required: f.is_required,
        is_repeatable: f.is_repeatable,
        is_translatable: f.is_translatable,
        is_searchable: f.is_searchable,
        sort_order: index,
        settings: f.settings,
        show_in_detail: f.show_in_detail,
        show_in_list: f.show_in_list,
        detail_slot: f.detail_slot,
        detail_role: f.detail_role,
        is_public: f.is_public,
        is_facet: f.is_facet,
        parent_id: fieldId,
      })]))
    } catch (e) {
      setSubFieldError((e as Error).message)
    }
    onSubFieldChange()
  }

  function handleSubFieldDelete(sf: FieldDefinition) {
    if (onRequestDeleteSubfield) {
      onRequestDeleteSubfield(sf)
      return
    }
    schema.delete(sf.id).then(() => onSubFieldChange()).catch(e => alert((e as Error).message))
  }

  function set<K extends keyof FieldFormState>(key: K, value: FieldFormState[K]) {
    onChange({ ...form, [key]: value })
  }

  const [allVocabs, setAllVocabs] = useState<Vocabulary[]>([])
  const [defaultTerms, setDefaultTerms] = useState<VocabularyTerm[]>([])
  useEffect(() => {
    vocabularies.list().then(setAllVocabs).catch(() => {})
  }, [])
  useEffect(() => {
    if (form.field_type !== 'vocab' || !form.vocabulary_id) {
      setDefaultTerms([])
      return
    }
    vocabularies.listTerms(form.vocabulary_id).then(setDefaultTerms).catch(() => setDefaultTerms([]))
  }, [form.field_type, form.vocabulary_id])

  const [availableSubtypes, setAvailableSubtypes] = useState<RecordSubtype[]>([])
  useEffect(() => {
    if (!showSubtype) return
    subtypes.list(form.target_type).then(setAvailableSubtypes).catch(() => {})
  }, [showSubtype, form.target_type])

  const [relationTargetSubtypes, setRelationTargetSubtypes] = useState<RecordSubtype[]>([])
  useEffect(() => {
    if (form.field_type !== 'relation') return
    subtypes.list(form.relation_target_type).then(setRelationTargetSubtypes).catch(() => setRelationTargetSubtypes([]))
  }, [form.field_type, form.relation_target_type])

  const [targetTypeFields, setTargetTypeFields] = useState<FieldDefinition[]>([])
  useEffect(() => {
    if (form.field_type !== 'relation') { setTargetTypeFields([]); return }
    schema.list(form.relation_target_type).then(setTargetTypeFields).catch(() => setTargetTypeFields([]))
  }, [form.field_type, form.relation_target_type])

  // Hint when the same relation already exists in the opposite direction (never blocks saving)
  const [counterparts, setCounterparts] = useState<RelationCounterpart[]>([])
  useEffect(() => {
    if (form.field_type !== 'relation' || !form.relation_target_type) { setCounterparts([]); return }
    let cancelled = false
    const timer = setTimeout(() => {
      schema.relationCounterparts({
        target_type: form.target_type,
        target_subtype: form.target_subtype.trim() || null,
        relation_target_type: form.relation_target_type,
        relation_target_subtype: form.relation_target_subtype.trim() || null,
        exclude_field_id: fieldId,
      }).then(result => { if (!cancelled) setCounterparts(result) }).catch(() => { if (!cancelled) setCounterparts([]) })
    }, 300)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [form.field_type, form.target_type, form.target_subtype, form.relation_target_type, form.relation_target_subtype, fieldId])

  const [relationTypeTerms, setRelationTypeTerms] = useState<VocabularyTerm[]>([])
  useEffect(() => {
    if (form.field_type !== 'relation' || !form.relation_type_vocab) {
      setRelationTypeTerms([])
      return
    }
    vocabularies.listTerms(form.relation_type_vocab, {
      from_type: form.target_type,
      to_type: form.relation_target_type,
    }).then(setRelationTypeTerms).catch(() => setRelationTypeTerms([]))
  }, [form.field_type, form.relation_type_vocab, form.relation_target_type, form.target_type])

  const isVocabularyTerm = form.target_type === 'vocabulary_term'
  // "label"/"idno" are the auto-created system fields (main.py `_ensure_label_fields`/
  // `_ensure_idno_fields`) — rendered as pinned Stammdaten inputs in ScreenForm.tsx, not
  // through the generic Metadaten field/section machinery, so structural settings below
  // no longer apply to them; only their display label (Anzeigename) stays editable.
  const isSystemField = !isNew && (form.name === 'label' || form.name === 'idno')
  // 'idno' has no free-text content worth validating/defaulting/AI-assisting (it's a
  // structured identifier, usually machine-assigned) — 'label' keeps those three.
  const isIdno = !isNew && form.name === 'idno'
  const fieldTypes = (isVocabularyTerm ? VOCABULARY_TERM_FIELD_TYPES : FIELD_TYPES)
    .filter(type => type !== 'pid' || pidProviders.length > 0 || form.field_type === 'pid')
    .filter(type => type !== 'file' || FILE_FIELD_TARGET_TYPES.includes(form.target_type) || form.field_type === 'file')
  const aiEligible = !isVocabularyTerm && ['text', 'richtext', 'vocab_free', 'date', 'number', 'boolean'].includes(form.field_type)
  useEffect(() => {
    if (!isNew || form.field_type !== 'authority') return
    const enabled = authoritySources.filter(source => source.is_enabled)
    if (!enabled.some(source => source.id === form.authority_source) && enabled[0]) {
      onChange({ ...form, authority_source: enabled[0].id })
    }
  }, [authoritySources, form, isNew, onChange])

  return (
    <div className="card" style={{ margin: '18px 24px' }}>
      <div className="hd">
        <span>{isNew ? t('fieldDetail.newField') : (getLabel({ label: form.label }, form.name))}</span>
        {!isNew && <span className="sub">{form.name}</span>}
        <div className="grow" />
        <button className="btn sm" onClick={onClose}>{t('fieldDetail.close')}</button>
      </div>
      <div className="bd">
        {error && <div style={{ marginBottom: 10, color: '#b91c1c', fontSize: 13 }}>{error}</div>}
        <div className="fg-2">
          <LabelEditor
            languages={languages}
            value={form.label}
            onChange={(lang, val) => {
              const nextLabel = { ...form.label, [lang]: val }
              if (isNew && !nameManuallyEdited && lang === primaryLang) {
                onChange({ ...form, label: nextLabel, name: toSlug(val) })
              } else {
                onChange({ ...form, label: nextLabel })
              }
            }}
          />
        </div>
        <div className="fg-2">
          {languages.map(lang => (
            <div className="field" key={lang}>
              <label className="lbl" htmlFor={`${formId}-help-${lang}`}>{t('fieldDetail.helpText')} {lang.toUpperCase()}</label>
              <textarea
                id={`${formId}-help-${lang}`}
                className="fld"
                rows={2}
                value={form.help_text[lang] ?? ''}
                onChange={e => onChange({ ...form, help_text: { ...form.help_text, [lang]: e.target.value } })}
              />
            </div>
          ))}
        </div>
        <div className="fg-2">
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-name`}>{t('fieldDetail.internalName')}</label>
            <input id={`${formId}-name`} className="fld mono" value={form.name} onChange={e => {
              setNameManuallyEdited(true)
              set('name', e.target.value)
            }} disabled={!isNew} />
          </div>
          {!isSystemField && (
            <div className="field" data-tour="field-type-select">
              <label className="lbl" htmlFor={`${formId}-field-type`}>{t('fieldDetail.fieldType')}</label>
              <select id={`${formId}-field-type`} className="fld" value={form.field_type} onChange={e => {
                const fieldType = e.target.value
                onChange({ ...form, field_type: fieldType, ...(fieldType === 'pid' && !pidProviders.includes(form.pid_provider as 'ark' | 'dnb_urn') ? { pid_provider: pidProviders[0] ?? '' } : {}) })
              }}>
                {fieldTypes.map(k => <option key={k} value={k}>{t(`fieldTypes.${k}`)}</option>)}
              </select>
            </div>
          )}
        </div>
        {showSubtype && (
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-subtype`}>{t('fieldDetail.subtype')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.subtypeHint')}</span></label>
            <select id={`${formId}-subtype`} className="fld" value={form.target_subtype} onChange={e => set('target_subtype', e.target.value)}>
              <option value="">{t('fieldDetail.subtypeAll')}</option>
              {availableSubtypes.map(s => (
                <option key={s.id} value={s.name}>{s.label.de || s.name}</option>
              ))}
            </select>
          </div>
        )}
        {!isSystemField && (
        <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" className="ck" checked={form.is_required} onChange={e => set('is_required', e.target.checked)} />
              <span style={{ fontSize: 13 }}>{t('fieldDetail.required')}</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" className="ck" checked={form.is_repeatable} onChange={e => set('is_repeatable', e.target.checked)} />
              <span style={{ fontSize: 13 }}>{t('fieldDetail.repeatable')}</span>
            </label>
            {form.is_repeatable && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13 }}>{t('fieldDetail.maxCount')}</span>
                <input type="number" min={1} className="fld" style={{ width: 70 }}
                  value={form.max_count}
                  onChange={e => set('max_count', e.target.value)}
                  placeholder="∞" />
              </label>
            )}
            {!isVocabularyTerm && (form.field_type === 'text' || form.field_type === 'richtext') && !form.is_repeatable && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" className="ck" checked={form.is_translatable} onChange={e => set('is_translatable', e.target.checked)} />
                <span style={{ fontSize: 13 }}>{t('fieldDetail.translatable')}</span>
              </label>
            )}
            {form.is_translatable && aiAvailable && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" className="ck" checked={form.ai_translation_enabled} onChange={e => set('ai_translation_enabled', e.target.checked)} />
                <span style={{ fontSize: 13 }}>{t('fieldDetail.aiTranslationEnable')}</span>
              </label>
            )}
            {!isVocabularyTerm && !((form.field_type === 'text' || form.field_type === 'richtext') && !form.is_repeatable) && (
              <span style={{ fontSize: 11, color: 'var(--fg-3)', alignSelf: 'center' }}>{t('fieldDetail.notTranslatableHint')}</span>
            )}
        </div>
        )}
        {form.field_type === 'authority' && (
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-authority-source`}>{t('fieldDetail.authoritySource')}</label>
            <select id={`${formId}-authority-source`} className="fld" value={form.authority_source} onChange={e => set('authority_source', e.target.value)}>
              {authoritySources
                .filter(source => source.is_enabled || source.id === form.authority_source)
                .map(source => (
                  <option key={source.id} value={source.id} disabled={!source.is_enabled}>
                    {source.label}{source.is_enabled ? '' : t('fieldDetail.authorityDisabled')}
                  </option>
                ))}
            </select>
            {!isNew && <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.authorityChangeWarning')}</div>}
          </div>
        )}
        {form.field_type === 'date' && !isVocabularyTerm && (
          <div className="field">
            <label className="lbl" htmlFor="field-facet-granularity">{t('fieldDetail.facetGranularity')}</label>
            <select
              id="field-facet-granularity"
              className="fld"
              value={form.facet_granularity}
              onChange={e => set('facet_granularity', e.target.value as FieldFormState['facet_granularity'])}
            >
              <option value="">{t('fieldDetail.facetGranularityNone')}</option>
              <option value="decade">{t('fieldDetail.facetGranularityDecade')}</option>
              <option value="century">{t('fieldDetail.facetGranularityCentury')}</option>
              <option value="year">{t('fieldDetail.facetGranularityYear')}</option>
            </select>
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.facetGranularityHint')}</div>
          </div>
        )}
        {form.field_type === 'date' && (
          <DatePatternField id={`${formId}-date-format`} value={form.date_format} onChange={v => set('date_format', v)} />
        )}
        {form.field_type === 'pid' && !isVocabularyTerm && (
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-pid-provider`}>{t('fieldDetail.pidProvider')}</label>
            <select id={`${formId}-pid-provider`} className="fld" value={form.pid_provider} onChange={e => set('pid_provider', e.target.value)}>
              {(['dnb_urn', 'ark'] as const).filter(provider => pidProviders.includes(provider) || provider === form.pid_provider).map(provider => (
                <option key={provider} value={provider} disabled={!pidProviders.includes(provider)}>
                  {provider === 'ark' ? t('fieldDetail.pidProviderArk') : t('fieldDetail.pidProviderDnbUrn')}
                </option>
              ))}
            </select>
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.pidProviderHint')}</div>
          </div>
        )}
        {(form.field_type === 'vocab' || form.field_type === 'vocab_free') && (
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-vocabulary`}>
              {t('fieldDetail.vocabLabel')} {form.field_type === 'vocab' && <span className="req">*</span>}
              {form.field_type === 'vocab_free' && <span style={{ fontSize: 11, color: 'var(--fg-3)', marginLeft: 4 }}>{t('fieldDetail.vocabFreeHint')}</span>}
            </label>
            <select id={`${formId}-vocabulary`} className="fld" value={form.vocabulary_id} onChange={e => set('vocabulary_id', e.target.value)}>
              <option value="">{t('fieldDetail.vocabPlaceholder')}</option>
              {allVocabs.filter(v => v.kind === 'term').map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
        )}
        <details style={{ marginBottom: 16 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>{t('fieldDetail.advancedOptions')}</summary>
          <div style={{ marginTop: 14 }}>
            <div className="field">
              <label className="lbl" htmlFor={`${formId}-sort-order`}>{t('fieldDetail.sortOrder')}</label>
              <input id={`${formId}-sort-order`} className="fld mono" type="number" value={form.sort_order} onChange={e => set('sort_order', Number(e.target.value))} />
            </div>
            {isSystemField && (
              <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 12 }}>{t('fieldDetail.systemLabelHint')}</div>
            )}
            {!isVocabularyTerm && !isSystemField && (
              <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    className="ck"
                    checked={form.show_in_detail}
                    onChange={e => {
                      const checked = e.target.checked
                      set('show_in_detail', checked)
                    }}
                  />
                  <span style={{ fontSize: 13 }}>{t('fieldDetail.showInDetail')}</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" className="ck" checked={form.show_in_list} onChange={e => set('show_in_list', e.target.checked)} />
                  <span style={{ fontSize: 13 }}>{t('fieldDetail.showInList')}</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    className="ck"
                    checked={form.is_public}
                    onChange={e => {
                      const checked = e.target.checked
                      onChange({ ...form, is_public: checked, is_facet: checked ? form.is_facet : false })
                    }}
                  />
                  <span style={{ fontSize: 13 }}>{t('fieldDetail.isPublic')}</span>
                </label>
                <label
                  style={{ display: 'flex', alignItems: 'center', gap: 8, opacity: form.is_public ? 1 : 0.5 }}
                  title={form.is_public ? undefined : t('fieldDetail.isFacetDisabledHint')}
                >
                  <input
                    type="checkbox"
                    className="ck"
                    checked={form.is_facet}
                    disabled={!form.is_public}
                    onChange={e => set('is_facet', e.target.checked)}
                  />
                  <span style={{ fontSize: 13 }}>{t('fieldDetail.isFacet')}</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" className="ck" checked={form.is_searchable} onChange={e => set('is_searchable', e.target.checked)} />
                  <span style={{ fontSize: 13 }}>{t('fieldDetail.isSearchable')}</span>
                </label>
              </div>
            )}
          {!isVocabularyTerm && !isSystemField && form.show_in_detail && (
            <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 16, paddingTop: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13 }}>{t('fieldDetail.detailSlot')}</span>
                <select className="fld" style={{ width: 'auto' }} value={form.detail_slot} onChange={e => set('detail_slot', e.target.value as 'main' | 'sidebar')}>
                  <option value="sidebar">{t('fieldDetail.detailSlotSidebar')}</option>
                  <option value="main">{t('fieldDetail.detailSlotMain')}</option>
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13 }}>{t('fieldDetail.detailRole')}</span>
                <select className="fld" style={{ width: 'auto' }} value={form.detail_role} onChange={e => set('detail_role', e.target.value as 'none' | 'description')}>
                  <option value="none">{t('fieldDetail.detailRoleNone')}</option>
                  <option value="description">{t('fieldDetail.detailRoleDescription')}</option>
                </select>
              </label>
            </div>
          )}
            {!isIdno && form.field_type === 'text' && (
              <div className="field">
                <label className="lbl" htmlFor={`${formId}-regex`}>{t('fieldDetail.validationRegex')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.validationRegexHint')}</span></label>
                <input id={`${formId}-regex`} className="fld mono" value={form.validation_regex} onChange={e => set('validation_regex', e.target.value)}
                  placeholder="^97[89]-[0-9]{10}$" />
                <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.validationExamples')}</div>
              </div>
            )}
        {!isIdno && !isVocabularyTerm && ['text', 'vocab', 'vocab_free', 'date', 'number'].includes(form.field_type) && (
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-default-value`}>{t('fieldDetail.defaultValue')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.defaultValueHint')}</span></label>
            {form.field_type === 'vocab' ? (
              <select id={`${formId}-default-value`} className="fld" value={(form.default_value as { id?: string })?.id ?? ''} onChange={e => {
                const term = defaultTerms.find(t => t.id === e.target.value)
                set('default_value', term ? { id: term.id, label: getLabel(term) } : '')
              }}>
                <option value="">{t('fieldDetail.defaultValueNone')}</option>
                {defaultTerms.map(t => <option key={t.id} value={t.id}>{getLabel(t, t.term)}</option>)}
              </select>
            ) : (
              <input id={`${formId}-default-value`} className="fld" type={form.field_type === 'number' ? 'number' : 'text'} value={String(form.default_value ?? '')} onChange={e => set('default_value', e.target.value)} />
            )}
          </div>
        )}
        {!isSystemField && !isVocabularyTerm && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <input type="checkbox" className="ck" checked={form.is_locked} onChange={e => set('is_locked', e.target.checked)} />
            <span style={{ fontSize: 13 }}>{t('fieldDetail.locked')}</span>
          </label>
        )}
        {!isIdno && aiEligible && aiAvailable && (
          <div style={{ marginBottom: 16, padding: '12px 14px', border: '1px solid var(--border)', borderRadius: 6, background: 'var(--panel)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 10 }}>
              <input type="checkbox" className="ck" checked={form.ai_enabled} onChange={e => set('ai_enabled', e.target.checked)} />
              {t('fieldDetail.aiEnable')}
            </label>
            {form.ai_enabled && (
              <>
                <div className="field">
                  <label className="lbl" htmlFor={`${formId}-ai-mode`}>{t('fieldDetail.aiMode')}</label>
                  <select id={`${formId}-ai-mode`} className="fld" value={form.ai_mode} onChange={e => set('ai_mode', e.target.value as 'text' | 'vision')}>
                    <option value="text">{t('fieldDetail.aiModeText')}</option>
                    <option value="vision">{t('fieldDetail.aiModeVision')}</option>
                  </select>
                </div>
                <div className="field">
                  <label className="lbl" htmlFor={`${formId}-ai-prompt`}>{t('fieldDetail.aiPrompt')}</label>
                  <textarea id={`${formId}-ai-prompt`} className="fld" value={form.ai_prompt} onChange={e => set('ai_prompt', e.target.value)} rows={5} placeholder={t('fieldDetail.aiPromptPlaceholder')} />
                </div>
                <div className="field" role="group" aria-labelledby={`${formId}-ai-context`}>
                  <div id={`${formId}-ai-context`} className="lbl">{t('fieldDetail.aiContextFields')}</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 180, overflowY: 'auto' }}>
                    {availableFields
                      .filter(f => f.id !== fieldId && f.parent_id == null)
                      .map(f => (
                        <label key={f.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                          <input
                            type="checkbox"
                            checked={form.ai_include_fields.includes(f.name)}
                            onChange={e => set('ai_include_fields', e.target.checked
                              ? [...form.ai_include_fields, f.name]
                              : form.ai_include_fields.filter(name => name !== f.name)
                            )}
                          />
                          <span>{getLabel(f, f.name)}</span>
                          <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>{f.name}</span>
                        </label>
                      ))}
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input type="checkbox" className="ck" checked={form.ai_send_existing_value} onChange={e => set('ai_send_existing_value', e.target.checked)} />
                  {t('fieldDetail.aiSendExisting')}
                </label>
              </>
            )}
          </div>
        )}
          </div>
        </details>
        {form.field_type === 'relation' && (
          <>
            <div className="fg-2">
              <div className="field">
                <label className="lbl" htmlFor={`${formId}-rel-target-type`}>{t('fieldDetail.relationTargetType')} <span className="req">*</span></label>
                <select id={`${formId}-rel-target-type`} className="fld" value={form.relation_target_type} onChange={e => onChange({ ...form, relation_target_type: e.target.value, relation_target_subtype: '' })}>
                  <option value="object">{t('fieldDetail.relationTargetTypeOptions.object')}</option>
                  <option value="entity">{t('fieldDetail.relationTargetTypeOptions.entity')}</option>
                  <option value="place">{t('fieldDetail.relationTargetTypeOptions.place')}</option>
                  <option value="occurrence">{t('fieldDetail.relationTargetTypeOptions.occurrence')}</option>
                  <option value="procedure">{t('fieldDetail.relationTargetTypeOptions.procedure')}</option>
                  <option value="collection">{t('fieldDetail.relationTargetTypeOptions.collection')}</option>
                  <option value="storage_location">{t('fieldDetail.relationTargetTypeOptions.storage_location')}</option>
                </select>
              </div>
              <div className="field">
                <label className="lbl" htmlFor={`${formId}-rel-target-subtype`}>{t('fieldDetail.relationTargetSubtype')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.relationTargetSubtypeHint')}</span></label>
                <select id={`${formId}-rel-target-subtype`} className="fld" value={form.relation_target_subtype} onChange={e => set('relation_target_subtype', e.target.value)}>
                  <option value="">{t('fieldDetail.subtypeAll')}</option>
                  {relationTargetSubtypes.map(s => (
                    <option key={s.id} value={s.name}>{getLabel(s, s.name)}</option>
                  ))}
                  {/* keep a stored value that no longer matches a defined subtype visible instead of silently dropping it */}
                  {form.relation_target_subtype && !relationTargetSubtypes.some(s => s.name === form.relation_target_subtype) && (
                    <option value={form.relation_target_subtype}>{form.relation_target_subtype}</option>
                  )}
                </select>
              </div>
            </div>
            <RelationCounterpartHint counterparts={counterparts} targetTypeLabel={t(`fieldDetail.relationTargetTypeOptions.${form.relation_target_type}`)} />
            <div className="field">
              <label className="lbl" htmlFor={`${formId}-rel-type-vocab`}>{t('fieldDetail.relationTypeVocab')} <span className="req">*</span></label>
              <select id={`${formId}-rel-type-vocab`} className="fld" value={form.relation_type_vocab} onChange={e => onChange({ ...form, relation_type_vocab: e.target.value, fixed_relation_type: '' })}>
                <option value="">{t('fieldDetail.relationTypeVocabPlaceholder')}</option>
                {allVocabs.filter(v => v.kind === 'relation').map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </div>
            {form.relation_type_vocab && (
              <div className="field">
                <label className="lbl" htmlFor={`${formId}-fixed-rel-type`}>{t('fieldDetail.fixedRelationType')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.fixedRelationTypeHint')}</span></label>
                <select id={`${formId}-fixed-rel-type`} className="fld" value={form.fixed_relation_type} onChange={e => set('fixed_relation_type', e.target.value)}>
                  <option value="">{t('fieldDetail.fixedRelationTypeAll')}</option>
                  {relationTypeTerms.map(term => <option key={term.id} value={term.term}>{getLabel(term, term.term)}</option>)}
                </select>
              </div>
            )}
            {form.relation_target_type === 'place' && (
              <div className="field">
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={form.show_place_map}
                    onChange={e => set('show_place_map', e.target.checked)}
                  />
                  {t('fieldDetail.showPlaceMap')}
                </label>
                <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.showPlaceMapHint')}</div>
              </div>
            )}
            {targetTypeFields.filter(f => f.field_type !== 'relation').length > 0 && (
              <div className="field" role="group" aria-labelledby={`${formId}-inherited-fields`}>
                <div id={`${formId}-inherited-fields`} className="lbl">{t('fieldDetail.inheritedFields')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.inheritedFieldsHint')}</span></div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                  {targetTypeFields.filter(f => f.field_type !== 'relation').map(f => (
                    <label key={f.name} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={form.inherited_fields.includes(f.name)}
                        onChange={e => set('inherited_fields', e.target.checked
                          ? [...form.inherited_fields, f.name]
                          : form.inherited_fields.filter(n => n !== f.name)
                        )}
                      />
                      {f.label?.de ?? f.label?.en ?? f.name}
                      <span style={{ fontSize: 11, color: 'var(--fg-3)' }}>{f.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
        {form.field_type === 'group' && (
          <div className="field">
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.emphasize_first_child}
                onChange={e => set('emphasize_first_child', e.target.checked)}
              />
              {t('fieldDetail.emphasizeFirstChild')}
            </label>
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.emphasizeFirstChildHint')}</div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <button className="btn pri" onClick={onSave} disabled={saving}>
            {saving ? t('fieldDetail.saving') : t('fieldDetail.save')}
          </button>
          {!isNew && onDuplicate && (
            <button type="button" className="btn gh" onClick={onDuplicate} disabled={saving}>
              <Copy size={13} /> {t('fieldDetail.duplicate')}
            </button>
          )}
          {!isNew && (
            <button className="btn dn" onClick={onDelete} disabled={saving}>{t('fieldDetail.delete')}</button>
          )}
        </div>

        {/* Sub-field management — only for saved group fields */}
        {form.field_type === 'group' && !isNew && fieldId && (
          <div style={{ marginTop: 20, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{t('fieldDetail.subFields')}</span>
              <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--fg-3)' }}>
                {t('fieldDetail.subFieldsDefined', { count: form.subFields?.length ?? 0 })}
              </span>
              <div style={{ flex: 1 }} />
              {subFieldEditing === null && (
                <button className="btn sm gh" onClick={openNewSubField}>
                  <Plus size={12} /> {t('fieldDetail.addSubField')}
                </button>
              )}
            </div>

            {/* Existing sub-fields */}
            {(form.subFields ?? []).map(sf => (
              <div key={sf.id} style={{ fontSize: 13 }}>
                {subFieldEditing === sf.id ? (
                  <SubFieldFormPanel
                    sf={subFieldForm!}
                    targetType={form.target_type}
                    allVocabs={allVocabs}
                    availableFields={availableFields}
                    authoritySources={authoritySources}
                    nameManual={subNameManual}
                    saving={subFieldSaving}
                    error={subFieldError}
                    onChange={setSubFieldForm}
                    onNameManual={() => setSubNameManual(true)}
                    onSave={handleSubFieldSave}
                    onCancel={() => { setSubFieldEditing(null); setSubFieldForm(null) }}
                  />
                ) : sf.is_deleted ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--border-s)', opacity: 0.65 }}>
                    <span style={{ flex: 1, fontWeight: 500, textDecoration: 'line-through', color: 'var(--fg-3)' }}>{getLabel(sf, sf.name)}</span>
                    <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', fontWeight: 600 }}>
                      {t('badgeDeleted')}
                    </span>
                    <span className="key" style={{ fontSize: 11 }}>{sf.name}</span>
                    <span className="typ">{t(`fieldTypes.${sf.field_type}`)}</span>
                    {onRestoreSubfield && (
                      <button className="btn sm ico gh" title={t('restoreRow')} onClick={() => onRestoreSubfield(sf)}>
                        <RotateCcw size={12} />
                      </button>
                    )}
                    {isAdmin && onRequestHardDeleteSubfield && (
                      <button className="btn sm ico gh dn" title={t('hardDeleteRow')} onClick={() => onRequestHardDeleteSubfield(sf)}>
                        <Trash size={12} />
                      </button>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--border-s)' }}>
                    <span style={{ flex: 1, fontWeight: 500 }}>{getLabel(sf, sf.name)}</span>
                    <span className="key" style={{ fontSize: 11 }}>{sf.name}</span>
                    <span className="typ">{t(`fieldTypes.${sf.field_type}`)}</span>
                    {sf.is_required && <span className="req-mark">{t('fieldDetail.subFieldRequired')}</span>}
                    <button className="btn sm ico gh" aria-label={t('fieldDetail.subFieldMoveUp', { name: getLabel(sf, sf.name) })} disabled={subFieldIndex(sf) === 0} onClick={() => handleSubFieldMove(sf, -1)}><ChevU size={12} /></button>
                    <button className="btn sm ico gh" aria-label={t('fieldDetail.subFieldMoveDown', { name: getLabel(sf, sf.name) })} disabled={subFieldIndex(sf) === activeSubFieldCount - 1} onClick={() => handleSubFieldMove(sf, 1)}><ChevD size={12} /></button>
                    <button className="btn sm ico gh" onClick={() => openEditSubField(sf)}><Edit size={12} /></button>
                    <button className="btn sm ico gh dn" onClick={() => handleSubFieldDelete(sf)}><Trash size={12} /></button>
                  </div>
                )}
              </div>
            ))}

            {/* New sub-field form */}
            {subFieldEditing === 'new' && (
              <div style={{ marginTop: 8 }}>
                <SubFieldFormPanel
                  sf={subFieldForm!}
                  targetType={form.target_type}
                  allVocabs={allVocabs}
                  availableFields={availableFields}
                  authoritySources={authoritySources}
                  nameManual={subNameManual}
                  saving={subFieldSaving}
                  error={subFieldError}
                  onChange={setSubFieldForm}
                  onNameManual={() => setSubNameManual(true)}
                  onSave={handleSubFieldSave}
                  onCancel={() => { setSubFieldEditing(null); setSubFieldForm(null) }}
                />
              </div>
            )}

            {(form.subFields?.length ?? 0) === 0 && subFieldEditing === null && (
              <div style={{ fontSize: 12, color: 'var(--fg-3)', paddingBottom: 4 }}>
                {t('fieldDetail.noSubFields')}
              </div>
            )}
          </div>
        )}
        {form.field_type === 'group' && isNew && (
          <div style={{ marginTop: 12, padding: '8px 12px', background: 'var(--accent-50)', borderRadius: 6, fontSize: 12, color: 'var(--fg-2)' }}>
            {t('fieldDetail.groupSaveHint')}
          </div>
        )}
      </div>
    </div>
  )
}

interface SubFieldFormPanelProps {
  sf: SubFieldFormState
  /** target type of the parent group; decides whether the "file" sub-field type is offered */
  targetType: string
  allVocabs: Vocabulary[]
  availableFields: FieldDefinition[]
  authoritySources: AuthoritySource[]
  nameManual: boolean
  saving: boolean
  error: string | null
  onChange: (sf: SubFieldFormState) => void
  onNameManual: () => void
  onSave: () => void
  onCancel: () => void
}

function SubFieldFormPanel({ sf, targetType, allVocabs, availableFields, authoritySources, nameManual, saving, error, onChange, onNameManual, onSave, onCancel }: SubFieldFormPanelProps) {
  const { t } = useTranslation('screenSchema')
  const formId = useId()
  function set<K extends keyof SubFieldFormState>(k: K, v: SubFieldFormState[K]) { onChange({ ...sf, [k]: v }) }
  const languages = useSupportedLanguages()
  const primaryLang = languages[0] ?? 'de'
  const aiEligible = ['text', 'vocab_free', 'date', 'number', 'boolean'].includes(sf.field_type)
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '10px 12px', marginBottom: 8, background: 'var(--panel)' }}>
      {error && <div style={{ fontSize: 12, color: '#b91c1c', marginBottom: 8 }}>{error}</div>}
      <div className="fg-2">
        <LabelEditor
          languages={languages}
          value={sf.label}
          onChange={(lang, val) => {
            const nextLabel = { ...sf.label, [lang]: val }
            if (!nameManual && lang === primaryLang) {
              onChange({ ...sf, label: nextLabel, name: toSlug(val) })
            } else {
              onChange({ ...sf, label: nextLabel })
            }
          }}
        />
      </div>
      <div className="fg-2">
        {languages.map(lang => (
          <div className="field" key={lang}>
            <label className="lbl" htmlFor={`${formId}-help-${lang}`}>{t('fieldDetail.helpText')} {lang.toUpperCase()}</label>
            <textarea
              id={`${formId}-help-${lang}`}
              className="fld"
              rows={2}
              value={sf.help_text[lang] ?? ''}
              onChange={e => onChange({ ...sf, help_text: { ...sf.help_text, [lang]: e.target.value } })}
            />
          </div>
        ))}
      </div>
      <div className="fg-2">
        <div className="field">
          <label className="lbl" htmlFor={`${formId}-name`}>{t('subFieldForm.internalName')}</label>
          <input id={`${formId}-name`} className="fld mono" value={sf.name} onChange={e => { onNameManual(); set('name', e.target.value) }} disabled={Boolean(sf.id)} />
        </div>
        <div className="field">
          <label className="lbl" htmlFor={`${formId}-field-type`}>{t('subFieldForm.fieldType')}</label>
          <select id={`${formId}-field-type`} className="fld" value={sf.field_type} onChange={e => set('field_type', e.target.value as SubFieldType)}>
            {SUB_FIELD_TYPES.filter(k => k !== 'file' || FILE_FIELD_TARGET_TYPES.includes(targetType) || sf.field_type === 'file')
              .map(k => <option key={k} value={k}>{t(`fieldTypes.${k}`)}</option>)}
          </select>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" className="ck" checked={sf.is_required} onChange={e => set('is_required', e.target.checked)} />
          {t('subFieldForm.required')}
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input type="checkbox" className="ck" checked={sf.is_public} onChange={e => set('is_public', e.target.checked)} />
          {t('subFieldForm.isPublic')}
        </label>
      </div>
      {sf.field_type === 'text' && (
        <div className="field">
          <label className="lbl" htmlFor={`${formId}-regex`}>{t('subFieldForm.validationRegex')} <span style={{ color: 'var(--fg-3)', fontSize: 11 }}>{t('fieldDetail.validationRegexHint')}</span></label>
          <input id={`${formId}-regex`} className="fld mono" value={sf.validation_regex} onChange={e => set('validation_regex', e.target.value)} placeholder={t('subFieldForm.validationRegexPlaceholder')} />
        </div>
      )}
      {sf.field_type === 'date' && (
        <div className="field">
          <label className="lbl" htmlFor="subfield-facet-granularity">{t('fieldDetail.facetGranularity')}</label>
          <select
            id="subfield-facet-granularity"
            className="fld"
            value={sf.facet_granularity}
            onChange={e => set('facet_granularity', e.target.value as SubFieldFormState['facet_granularity'])}
          >
            <option value="">{t('fieldDetail.facetGranularityNone')}</option>
            <option value="decade">{t('fieldDetail.facetGranularityDecade')}</option>
            <option value="century">{t('fieldDetail.facetGranularityCentury')}</option>
            <option value="year">{t('fieldDetail.facetGranularityYear')}</option>
          </select>
          <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('fieldDetail.facetGranularityHint')}</div>
        </div>
      )}
      {sf.field_type === 'date' && (
        <DatePatternField id={`${formId}-date-format`} value={sf.date_format} onChange={v => set('date_format', v)} />
      )}
      {(sf.field_type === 'vocab' || sf.field_type === 'vocab_free') && (
        <div className="field">
          <label className="lbl" htmlFor={`${formId}-vocab`}>{t('subFieldForm.vocabLabel')}</label>
          <select id={`${formId}-vocab`} className="fld" value={sf.vocabulary_id} onChange={e => set('vocabulary_id', e.target.value)}>
            <option value="">{t('subFieldForm.vocabPlaceholder')}</option>
            {allVocabs.filter(v => v.kind === 'term').map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>
      )}
      {sf.field_type === 'relation' && (
        <>
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-target-type`}>{t('subFieldForm.targetType')}</label>
            <select id={`${formId}-target-type`} className="fld" value={sf.relation_target_type} onChange={e => set('relation_target_type', e.target.value)}>
              <option value="object">{t('fieldDetail.relationTargetTypeOptions.object')}</option>
              <option value="entity">{t('fieldDetail.relationTargetTypeOptions.entity')}</option>
              <option value="place">{t('fieldDetail.relationTargetTypeOptions.place')}</option>
              <option value="occurrence">{t('fieldDetail.relationTargetTypeOptions.occurrence')}</option>
              <option value="collection">{t('fieldDetail.relationTargetTypeOptions.collection')}</option>
              <option value="storage_location">{t('fieldDetail.relationTargetTypeOptions.storage_location')}</option>
            </select>
          </div>
          <div className="field">
            <label className="lbl" htmlFor={`${formId}-rel-type-vocab`}>{t('subFieldForm.relationTypeVocab')} <span className="req">*</span></label>
            <select id={`${formId}-rel-type-vocab`} className="fld" value={sf.relation_type_vocab} onChange={e => set('relation_type_vocab', e.target.value)}>
              <option value="">{t('subFieldForm.relationTypeVocabPlaceholder')}</option>
              {allVocabs.filter(v => v.kind === 'relation').map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
        </>
      )}
      {sf.field_type === 'authority' && (
        <div className="field">
          <label className="lbl" htmlFor={`${formId}-authority-source`}>{t('subFieldForm.authoritySource')}</label>
          <select id={`${formId}-authority-source`} className="fld" value={sf.authority_source} onChange={e => set('authority_source', e.target.value)}>
            {authoritySources
              .filter(source => source.is_enabled || source.id === sf.authority_source)
              .map(source => (
                <option key={source.id} value={source.id} disabled={!source.is_enabled}>
                  {source.label}{source.is_enabled ? '' : t('subFieldForm.authorityDisabled')}
                </option>
              ))}
          </select>
          {sf.id && <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 4 }}>{t('subFieldForm.authorityChangeWarning')}</div>}
        </div>
      )}
      {aiEligible && (
        <div style={{ marginBottom: 12, padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 6 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 10 }}>
            <input type="checkbox" className="ck" checked={sf.ai_enabled} onChange={e => set('ai_enabled', e.target.checked)} />
            {t('subFieldForm.aiEnable')}
          </label>
          {sf.ai_enabled && (
            <>
              <div className="field">
                <label className="lbl" htmlFor={`${formId}-ai-mode`}>{t('fieldDetail.aiMode')}</label>
                <select id={`${formId}-ai-mode`} className="fld" value={sf.ai_mode} onChange={e => set('ai_mode', e.target.value as 'text' | 'vision')}>
                  <option value="text">{t('fieldDetail.aiModeText')}</option>
                  <option value="vision">{t('fieldDetail.aiModeVision')}</option>
                </select>
              </div>
              <div className="field">
                <label className="lbl" htmlFor={`${formId}-ai-prompt`}>{t('subFieldForm.aiPrompt')}</label>
                <textarea id={`${formId}-ai-prompt`} className="fld" value={sf.ai_prompt} onChange={e => set('ai_prompt', e.target.value)} rows={4} />
              </div>
              <div className="field" role="group" aria-labelledby={`${formId}-ai-context`}>
                <div id={`${formId}-ai-context`} className="lbl">{t('subFieldForm.aiContextFields')}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
                  {availableFields.filter(f => f.parent_id == null).map(f => (
                    <label key={f.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
                      <input
                        type="checkbox"
                        checked={sf.ai_include_fields.includes(f.name)}
                        onChange={e => set('ai_include_fields', e.target.checked
                          ? [...sf.ai_include_fields, f.name]
                          : sf.ai_include_fields.filter(name => name !== f.name)
                        )}
                      />
                      <span>{getLabel(f, f.name)}</span>
                    </label>
                  ))}
                </div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 8 }}>
                <input type="checkbox" className="ck" checked={sf.ai_send_existing_value} onChange={e => set('ai_send_existing_value', e.target.checked)} />
                {t('subFieldForm.aiSendExisting')}
              </label>
              <div style={{ fontSize: 11, color: 'var(--fg-3)' }}>{t('subFieldForm.aiAutoContextHint')}</div>
            </>
          )}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <button className="btn pri sm" onClick={onSave} disabled={saving}>{saving ? '…' : t('subFieldForm.save')}</button>
        <button className="btn gh sm" onClick={onCancel}>{t('subFieldForm.cancel')}</button>
      </div>
    </div>
  )
}

function ImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation('screenSchema')
  const fileId = useId()
  const fileRef = useRef<HTMLInputElement>(null)
  const [dryRun, setDryRun] = useState(true)
  const [overwrite, setOverwrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SchemaImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleImport() {
    const file = fileRef.current?.files?.[0]
    if (!file) { setError(t('importModal.errorNoFile')); return }
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const res = await schema.import(file, { dryRun, overwrite })
      setResult(res)
      if (!dryRun) onDone()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="card" style={{ width: 480, maxWidth: '90vw' }}>
        <div className="hd">
          <span>{t('importModal.headline')}</span>
          <div className="grow" />
          <button className="btn sm" onClick={onClose}>{t('importModal.close')}</button>
        </div>
        <div className="bd">
          <p style={{ fontSize: 13, color: 'var(--fg-2)', margin: '0 0 12px' }}>
            {t('importModal.description')}
          </p>
          <details style={{ marginBottom: 12, fontSize: 12 }}>
            <summary style={{ cursor: 'pointer', color: 'var(--fg-3)', userSelect: 'none' }}>{t('importModal.formatHelp')}</summary>
            <pre style={{ margin: '8px 0 0', padding: '10px 12px', background: 'var(--panel)', borderRadius: 6, overflowX: 'auto', lineHeight: 1.5, fontSize: 11 }}>{`target_type: object   # object | entity | place | occurrence
fields:
  - name: title
    label:
      de: Titel
      en: Title
    field_type: text   # text | date | number | geo | vocab | relation | boolean
    is_required: true
    is_repeatable: false
    sort_order: 0
    settings: {}

  - name: material
    label: {de: Material}
    field_type: vocab
    settings:
      vocabulary: materials`}</pre>
          </details>
          <div className="field">
            <label className="lbl" htmlFor={fileId}>{t('importModal.fileLabel')}</label>
            <input id={fileId} ref={fileRef} type="file" accept=".yaml,.yml,.json" className="fld" />
          </div>
          <div className="field" style={{ display: 'flex', gap: 16, flexDirection: 'row', paddingTop: 4 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" className="ck" checked={dryRun} onChange={e => setDryRun(e.target.checked)} />
              {t('importModal.dryRun')}
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" className="ck" checked={overwrite} onChange={e => setOverwrite(e.target.checked)} />
              {t('importModal.overwrite')}
            </label>
          </div>
          {error && <div style={{ fontSize: 12, color: '#dc2626', margin: '8px 0' }}>{error}</div>}
          {result && (
            <div style={{ fontSize: 12, background: 'var(--accent-50)', borderRadius: 6, padding: '10px 12px', margin: '8px 0' }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{dryRun ? t('importModal.resultPreview') : t('importModal.resultDone')}</div>
              <div>{t('importModal.resultLine', { created: result.created, updated: result.updated, skipped: result.skipped })}</div>
              {result.errors.length > 0 && (
                <div style={{ color: '#b91c1c', marginTop: 4 }}>
                  {t('importModal.errorLabel')} {result.errors.map((e, i) => <div key={i}>{e}</div>)}
                </div>
              )}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button className="btn pri" onClick={handleImport} disabled={busy}>
              {busy ? t('importModal.importBusy') : dryRun ? t('importModal.importPreview') : t('importModal.import')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

type FieldDeleteTarget = {
  id: string
  name: string
  label: string
  isSubfield?: boolean
}

function DeleteFieldModal({
  field,
  onClose,
  onDeleted,
}: {
  field: FieldDeleteTarget
  onClose: () => void
  onDeleted: () => void
}) {
  const { t } = useTranslation('screenSchema')
  const [usageCount, setUsageCount] = useState<number | null>(null)
  const [loadingUsage, setLoadingUsage] = useState(true)
  const [purgeData, setPurgeData] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    schema.getUsage(field.id)
      .then(res => {
        if (active) {
          setUsageCount(res.usage_count)
          setLoadingUsage(false)
        }
      })
      .catch(() => {
        if (active) {
          setUsageCount(null)
          setLoadingUsage(false)
        }
      })
    return () => { active = false }
  }, [field.id])

  async function handleConfirm() {
    setDeleting(true)
    setError(null)
    try {
      await schema.delete(field.id, {
        purgeData: usageCount !== null && usageCount > 0 ? purgeData : false,
      })
      onDeleted()
    } catch (err) {
      setError((err as Error).message)
      setDeleting(false)
    }
  }

  return (
    <div className="batch-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="batch-modal batch-modal--compact" style={{ width: 500 }} onClick={e => e.stopPropagation()}>
        <div className="batch-modal-header">
          <h2>{t('deleteFieldModal.title')}</h2>
          <button className="btn sm ico gh" onClick={onClose} aria-label="Schließen">
            <X size={16} />
          </button>
        </div>
        <div className="batch-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, fontSize: 14 }}>
            {field.isSubfield
              ? t('deleteFieldModal.subfieldQuestion', { name: field.label })
              : t('deleteFieldModal.question', { name: field.label })}
          </p>

          {loadingUsage ? (
            <div style={{ fontSize: 13, color: 'var(--fg-3)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="spinner sm" />
              <span>{t('deleteFieldModal.checkingUsage')}</span>
            </div>
          ) : usageCount !== null && usageCount > 0 ? (
            <div className="batch-warning" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <Alert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  <strong style={{ display: 'block', marginBottom: 4 }}>
                    {t('deleteFieldModal.warningTitle')}
                  </strong>
                  <p style={{ margin: 0, fontSize: 13, color: '#92400e' }}>
                    {t(usageCount === 1 ? 'deleteFieldModal.warningUsed' : 'deleteFieldModal.warningUsed_plural', { count: usageCount })}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                {/* Option 1: Purge all data (Standard) */}
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '10px 12px',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    background: purgeData ? 'var(--panel-active, rgba(0,0,0,0.03))' : 'var(--bg-1, #fff)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="radio"
                    name="deleteFieldOption"
                    value="purge"
                    checked={purgeData}
                    onChange={() => setPurgeData(true)}
                    style={{ marginTop: 3 }}
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13, color: '#b91c1c' }}>
                      {t('deleteFieldModal.optionPurgeData')}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fg-2)', marginTop: 2 }}>
                      {t(usageCount === 1 ? 'deleteFieldModal.optionPurgeDataDesc_one' : 'deleteFieldModal.optionPurgeDataDesc', { count: usageCount })}
                    </div>
                  </div>
                </label>

                {/* Option 2: Keep historical data */}
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '10px 12px',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    background: !purgeData ? 'var(--panel-active, rgba(0,0,0,0.03))' : 'var(--bg-1, #fff)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="radio"
                    name="deleteFieldOption"
                    value="keep"
                    checked={!purgeData}
                    onChange={() => setPurgeData(false)}
                    style={{ marginTop: 3 }}
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>
                      {t('deleteFieldModal.optionKeepData')}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fg-2)', marginTop: 2 }}>
                      {t('deleteFieldModal.optionKeepDataDesc')}
                    </div>
                  </div>
                </label>
              </div>
            </div>
          ) : usageCount === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--fg-2)' }}>
              {t('deleteFieldModal.unusedNote')}
            </p>
          ) : null}

          {error && (
            <div className="error-banner" style={{ fontSize: 13, padding: '8px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, color: '#991b1b' }}>
              {error}
            </div>
          )}
        </div>
        <div className="batch-modal-footer">
          <button className="btn" onClick={onClose} disabled={deleting}>
            {t('deleteFieldModal.cancel')}
          </button>
          <button className="btn danger" onClick={handleConfirm} disabled={deleting || loadingUsage}>
            {deleting
              ? t('deleteFieldModal.deleting')
              : usageCount !== null && usageCount > 0
                ? purgeData
                  ? t('deleteFieldModal.confirmButtonPurge')
                  : t('deleteFieldModal.confirmButtonKeep')
                : t('deleteFieldModal.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  )
}

type FieldHardDeleteTarget = {
  id: string
  name: string
  label: string
  isSubfield?: boolean
}

function HardDeleteModal({
  field,
  onClose,
  onDeleted,
}: {
  field: FieldHardDeleteTarget
  onClose: () => void
  onDeleted: () => void
}) {
  const { t } = useTranslation('screenSchema')
  const [usageCount, setUsageCount] = useState<number | null>(null)
  const [loadingUsage, setLoadingUsage] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    schema.getUsage(field.id)
      .then(res => {
        if (active) {
          setUsageCount(res.usage_count)
          setLoadingUsage(false)
        }
      })
      .catch(() => {
        if (active) {
          setUsageCount(null)
          setLoadingUsage(false)
        }
      })
    return () => { active = false }
  }, [field.id])

  async function handleConfirm() {
    setDeleting(true)
    setError(null)
    try {
      await schema.hardDelete(field.id)
      onDeleted()
    } catch (err) {
      setError((err as Error).message)
      setDeleting(false)
    }
  }

  const isBlocked = usageCount !== null && usageCount > 0

  return (
    <div className="batch-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="batch-modal batch-modal--compact" style={{ width: 520 }} onClick={e => e.stopPropagation()}>
        <div className="batch-modal-header">
          <h2>{t('hardDeleteModal.title')}</h2>
          <button className="btn sm ico gh" onClick={onClose} aria-label="Schließen">
            <X size={16} />
          </button>
        </div>
        <div className="batch-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, fontSize: 14 }}>
            {field.isSubfield
              ? t('hardDeleteModal.subfieldQuestion', { name: field.label })
              : t('hardDeleteModal.question', { name: field.label })}
          </p>

          {loadingUsage ? (
            <div style={{ fontSize: 13, color: 'var(--fg-3)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="spinner sm" />
              <span>{t('hardDeleteModal.checkingUsage')}</span>
            </div>
          ) : isBlocked ? (
            <div className="batch-warning" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <Alert size={18} style={{ flexShrink: 0, marginTop: 2, color: '#dc2626' }} />
                <div style={{ flex: 1 }}>
                  <strong style={{ display: 'block', marginBottom: 4, color: '#dc2626' }}>
                    {t('hardDeleteModal.warningTitle')}
                  </strong>
                  <p style={{ margin: 0, fontSize: 13, color: '#991b1b' }}>
                    {t(usageCount === 1 ? 'hardDeleteModal.warningBlocked' : 'hardDeleteModal.warningBlocked_plural', { count: usageCount })}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ padding: '10px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <Alert size={18} style={{ flexShrink: 0, marginTop: 2, color: '#dc2626' }} />
              <div style={{ flex: 1, fontSize: 13, color: '#991b1b' }}>
                <strong style={{ display: 'block', marginBottom: 4 }}>
                  {t('hardDeleteModal.warningAllowedTitle')}
                </strong>
                {t('hardDeleteModal.warningAllowed', { name: field.name })}
              </div>
            </div>
          )}

          {error && (
            <div className="error-banner" style={{ fontSize: 13, padding: '8px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 6, color: '#991b1b' }}>
              {error}
            </div>
          )}
        </div>
        <div className="batch-modal-footer">
          <button className="btn" onClick={onClose} disabled={deleting}>
            {t('hardDeleteModal.cancel')}
          </button>
          <button className="btn danger" onClick={handleConfirm} disabled={deleting || loadingUsage || isBlocked}>
            {deleting ? t('hardDeleteModal.deleting') : t('hardDeleteModal.confirmButton')}
          </button>
        </div>
      </div>
    </div>
  )
}

const TYPE_IDS = ['object', 'entity', 'place', 'occurrence', 'procedure', 'collection', 'storage_location', 'vocabulary_term']

function parseInitial(editId?: string | null): { type: string; subtype: string; target: string | null } {
  if (!editId) return { type: 'object', subtype: '', target: null }
  const slash = editId.indexOf('/')
  const head = slash === -1 ? editId : editId.slice(0, slash)
  const target = slash === -1 ? null : (editId.slice(slash + 1) || null)
  const [type, subtype = ''] = head.split('.')
  return TYPE_IDS.includes(type) ? { type, subtype, target } : { type: 'object', subtype: '', target: null }
}

/** Encode type/subtype/open-field into a single onPathChange path segment, e.g.
 *  "object.postcard/3f2c…" — the part after "/" is the currently open field's id, or
 *  "new" for the new-field form. Round-tripped by parseInitial so browser back/forward
 *  closes the field editor instead of leaving the admin app entirely (see #schema route
 *  handling in AppShell.tsx). */
function buildPath(type: string, subtype: string, target: string | null): string {
  const head = subtype ? `${type}.${subtype}` : type
  return target ? `${head}/${target}` : head
}

type Props = { initialPath?: string | null; onPathChange?: (path: string) => void }

export function ScreenSchema({ initialPath, onPathChange }: Props = {}) {
  const { t } = useTranslation('screenSchema')
  const languages = useSupportedLanguages()
  const initial = parseInitial(initialPath)
  const [activeType, setActiveType] = useState(initial.type)
  const [activeSubtype, setActiveSubtype] = useState(initial.subtype)
  const skipResetRef = useRef(true)
  const [subtypesList, setSubtypesList] = useState<RecordSubtype[]>([])
  const [fields, setFields] = useState<FieldDefinition[]>([])
  const [allTypeFields, setAllTypeFields] = useState<FieldDefinition[]>([])
  const [loading, setLoading] = useState(true)
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [form, setForm] = useState<FieldFormState | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pendingReconfigWarning, setPendingReconfigWarning] = useState<{ data: Omit<FieldDefinition, 'id'>; warnings: DestructiveReconfigWarning[] } | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [showAiAssist, setShowAiAssist] = useState(false)
  const [aiAvailable, setAiAvailable] = useState(false)
  const [pidProviders, setPidProviders] = useState<('ark' | 'dnb_urn')[]>([])
  const [authoritySources, setAuthoritySources] = useState<AuthoritySource[]>([])
  const currentUser = getTokenUser()
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superuser'
  const [showDeleted, setShowDeleted] = useState(false)
  const [hardDeleteTarget, setHardDeleteTarget] = useState<FieldHardDeleteTarget | null>(null)
  const [statusNotice, setStatusNotice] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const [dragState, setDragState] = useState<{ id: string; overIndex: number } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FieldDeleteTarget | null>(null)
  const fieldRowRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const dragGhostRef = useRef<HTMLDivElement>(null)
  const [activeView, setActiveView] = useState<'fields' | 'layout'>('fields')

  const TYPES = [
    { id: 'object',      label: t('typeLabels.object'),     key: 'object' },
    { id: 'entity',      label: t('typeLabels.entity'),     key: 'entity' },
    { id: 'place',       label: t('typeLabels.place'),      key: 'place' },
    { id: 'occurrence',  label: t('typeLabels.occurrence'), key: 'occurrence' },
    { id: 'procedure',   label: t('typeLabels.procedure'),  key: 'procedure' },
    { id: 'collection',  label: t('typeLabels.collection'), key: 'collection' },
    { id: 'storage_location', label: t('typeLabels.storage_location'), key: 'storage_location' },
    { id: 'vocabulary_term', label: t('typeLabels.vocabulary_term'), key: 'vocabulary_term' },
  ]

  const activeFieldIdRef = useRef<string | null>(null)
  activeFieldIdRef.current = activeFieldId

  // Browser back/forward support for the field editor: lastEmittedPathRef tracks the path
  // this component itself last pushed via onPathChange, so the reconciliation effect below
  // can tell "user clicked back" (initialPath changed to something we didn't emit) apart
  // from "we just navigated ourselves" (skip, avoids double-processing/redundant history).
  const lastEmittedPathRef = useRef<string | null>(initialPath ?? null)
  // Field id (or 'new') to open once the next loadFields() resolves; undefined = none pending.
  const pendingTargetRef = useRef<string | null | undefined>(initial.target)
  const suppressEmitRef = useRef(false)
  const isFirstPathEffectRef = useRef(true)

  const hasSubtypes = subtypesList.length > 0

  useEffect(() => {
    const request = activeType === 'vocabulary_term'
      ? vocabularies.list().then(list => list.map(v => ({
          id: v.id,
          name: v.id,
          label: { de: v.name },
          description: '',
          primary_type: 'vocabulary_term',
          sort_order: 0,
          is_default: false,
          placeholder_image_url: '',
        })))
      : subtypes.list(activeType)
    request
      .then(list => {
        setSubtypesList(list)
        if (activeSubtype && !list.find(s => s.name === activeSubtype)) {
          setActiveSubtype('')
        }
      })
      .catch(() => setSubtypesList([]))
  }, [activeType])

  useEffect(() => {
    authority.list().then(setAuthoritySources).catch(() => setAuthoritySources([]))
    adminConfig.get().then(c => {
      const available = c.ai_enabled && c.ai_secret.has_key && Boolean(c.ai_base_url) && Boolean(c.ai_model)
      setAiAvailable(available)
      setPidProviders(c.pid_providers)
    }).catch(() => {
      setAiAvailable(false)
      setPidProviders([])
    })
  }, [])

  const loadFields = useCallback(() => {
    setLoading(true)
    const pFields = schema.list(activeType, activeSubtype || undefined, { includeDeleted: showDeleted })
    const pAll = activeSubtype && activeType !== 'vocabulary_term'
      ? schema.list(activeType, undefined, { includeDeleted: showDeleted })
      : null

    pFields
      .then(loaded => {
        setFields(loaded)
        if (!pAll) setAllTypeFields(loaded)
        // Sync sub-fields into open group field form
        setForm(prev => {
          if (!prev || prev.field_type !== 'group') return prev
          const current = loaded.find(f => f.id === activeFieldIdRef.current)
          if (current) return { ...prev, subFields: current.children ?? [] }
          return prev
        })
        // Reopen (or close) the field editor for a target carried over from a browser
        // back/forward navigation or an initial deep link — see buildPath/parseInitial.
        if (pendingTargetRef.current !== undefined) {
          const target = pendingTargetRef.current
          pendingTargetRef.current = undefined
          suppressEmitRef.current = true
          applyTarget(target, loaded)
          suppressEmitRef.current = false
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false))

    if (pAll) {
      pAll.then(setAllTypeFields).catch(console.error)
    }
  }, [activeType, activeSubtype, showDeleted])

  useEffect(() => {
    setActiveFieldId(null)
    setIsNew(false)
    setForm(null)
    loadFields()
  }, [loadFields])

  // Browser back/forward (or any external onPathChange-driven navigation) lands here: the
  // parent passes a new initialPath. If it's not the path we just emitted ourselves, resolve
  // it — same type/subtype: open/close the field editor directly; different type/subtype:
  // stash the target and let it apply once loadFields() resolves for the new type/subtype.
  useEffect(() => {
    if (isFirstPathEffectRef.current) { isFirstPathEffectRef.current = false; return }
    if ((initialPath ?? null) === lastEmittedPathRef.current) return
    const parsed = parseInitial(initialPath)
    lastEmittedPathRef.current = initialPath ?? null
    if (parsed.type !== activeType || parsed.subtype !== activeSubtype) {
      pendingTargetRef.current = parsed.target
      if (parsed.type !== activeType) skipResetRef.current = true
      setActiveType(parsed.type)
      setActiveSubtype(parsed.subtype)
      return
    }
    suppressEmitRef.current = true
    applyTarget(parsed.target, fields)
    suppressEmitRef.current = false
  }, [initialPath])

  useEffect(() => {
    if (skipResetRef.current) { skipResetRef.current = false; return }
    setActiveSubtype('')
    setActiveFieldId(null)
    setIsNew(false)
    setForm(null)
  }, [activeType])

  function emitPath(target: string | null) {
    if (suppressEmitRef.current) return
    const path = buildPath(activeType, activeSubtype, target)
    lastEmittedPathRef.current = path
    onPathChange?.(path)
  }

  function openNew() {
    setIsNew(true)
    setActiveFieldId(null)
    const next = emptyForm(activeType, fields.length, activeSubtype)
    if (pidProviders.length) next.pid_provider = pidProviders[0]
    setForm(next)
    setSaveError(null)
    emitPath('new')
  }

  function openExisting(f: FieldDefinition) {
    setIsNew(false)
    setActiveFieldId(f.id)
    setForm(fieldToForm(f))
    setSaveError(null)
    emitPath(f.id)
  }

  /** Reconciles the field editor to a path's target (a field id, 'new', or null-for-closed). */
  function applyTarget(target: string | null, fieldsList: FieldDefinition[]) {
    if (!target) { closeDetail(); return }
    if (target === 'new') { openNew(); return }
    const f = fieldsList.find(x => x.id === target)
    if (f) openExisting(f)
    else closeDetail()
  }

  function closeDetail() {
    setActiveFieldId(null)
    setIsNew(false)
    setForm(null)
    emitPath(null)
  }

  async function performSave(data: Omit<FieldDefinition, 'id'>) {
    setSaving(true)
    setSaveError(null)
    try {
      if (isNew) {
        const created = await schema.create(data)
        setFields(prev => [...prev, created])
        setAllTypeFields(prev => [...prev, created])
        closeDetail()
        loadFields()
        // Immediately open the new group field so user can add sub-fields
        if (data.field_type === 'group') {
          setTimeout(() => {
            setIsNew(false)
            setActiveFieldId(created.id)
            setForm({ ...fieldToForm(created as FieldDefinition), subFields: [] })
          }, 100)
          return
        }
      } else {
        const updated = await schema.update(activeFieldId!, data)
        setForm(fieldToForm(updated))
        loadFields()
      }
    } catch (e) {
      setSaveError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  async function handleSave() {
    if (!form) return
    if (!form.name.trim()) {
      setSaveError(t('errorInternalNameEmpty'))
      return
    }
    if (form.field_type === 'relation' && !form.relation_type_vocab) {
      setSaveError(t('errorRelationVocabEmpty'))
      return
    }
    if (form.field_type === 'authority' && !authoritySources.some(source => source.is_enabled && source.id === form.authority_source)) {
      setSaveError(t('errorAuthoritySourceEmpty'))
      return
    }
    const data = {
      target_type: form.target_type,
      target_subtype: form.target_subtype.trim() || null,
      name: form.name,
      label: form.label,
      help_text: form.help_text,
      field_type: form.field_type as FieldDefinition['field_type'],
      is_required: form.is_required,
      is_repeatable: form.is_repeatable,
      is_translatable: form.is_translatable,
      sort_order: form.sort_order,
      show_in_detail: form.show_in_detail,
      show_in_list: form.show_in_list ?? false,
      detail_slot: form.detail_slot,
      detail_role: form.detail_role,
      is_public: form.is_public,
      is_facet: form.is_facet ?? false,
      is_searchable: form.is_searchable,
      settings: {
        ...(form.validation_regex.trim() ? { validation_regex: form.validation_regex.trim() } : {}),
        ...(form.field_type === 'authority' ? { source: form.authority_source } : {}),
        ...(form.field_type === 'pid' && form.target_type !== 'vocabulary_term' ? { pid_provider: form.pid_provider } : {}),
        ...(form.field_type === 'date' && form.facet_granularity ? { facet_granularity: form.facet_granularity } : {}),
        ...(form.field_type === 'date' ? datePatternSetting(form.date_format) : {}),
        ...((form.field_type === 'vocab' || form.field_type === 'vocab_free') && form.vocabulary_id ? { vocabulary_id: form.vocabulary_id } : {}),
        ...(form.field_type === 'relation' ? {
          target_type: form.relation_target_type,
          ...(form.relation_target_subtype.trim() ? { target_subtype: form.relation_target_subtype.trim() } : {}),
          relation_type_vocab: form.relation_type_vocab,
          ...(form.relation_type_vocab && form.fixed_relation_type ? { fixed_relation_type: form.fixed_relation_type } : {}),
          ...(form.inherited_fields.length ? { inherited_fields: form.inherited_fields } : {}),
          ...(form.relation_target_type === 'place' && form.show_place_map ? { show_place_map: true } : {}),
        } : {}),
        ...(form.field_type === 'group' && form.emphasize_first_child ? { emphasize_first_child: true } : {}),
        ...(['text', 'vocab', 'vocab_free', 'date', 'number'].includes(form.field_type) && form.default_value !== '' ? { default_value: form.default_value } : {}),
        ...(form.is_repeatable && form.max_count.trim() ? { max_count: parseInt(form.max_count, 10) } : {}),
        ...(form.is_locked ? { is_locked: true } : {}),
        ...(form.is_translatable && form.ai_translation_enabled ? { ai_translation: { enabled: true } } : {}),
        ...(form.ai_enabled ? {
          ai_config: {
            enabled: true,
            mode: form.ai_mode,
            prompt: form.ai_prompt.trim(),
            include_fields: form.ai_include_fields,
            send_existing_value: form.ai_send_existing_value,
          },
        } : {}),
      },
    }
    // Disabling is_translatable/is_repeatable or changing field_type on a field that
    // already has data can hide or invalidate existing values — never silently.
    // Preview the impact and let the admin confirm before sending it (#399).
    if (!isNew && activeFieldId) {
      const original = fields.find(f => f.id === activeFieldId) ?? allTypeFields.find(f => f.id === activeFieldId)
      if (original) {
        const disablingTranslatable = original.is_translatable && !data.is_translatable
        const disablingRepeatable = original.is_repeatable && !data.is_repeatable
        const changingType = original.field_type !== data.field_type
        if (disablingTranslatable || disablingRepeatable || changingType) {
          try {
            const usage = await schema.getUsage(activeFieldId, {
              newIsRepeatable: disablingRepeatable ? false : undefined,
              newFieldType: changingType ? data.field_type : undefined,
            })
            const warnings: DestructiveReconfigWarning[] = []
            if (disablingTranslatable && usage.usage_count > 0) {
              warnings.push({ kind: 'translatable', count: usage.usage_count })
            }
            if (disablingRepeatable && (usage.repeatable_collapse_count ?? 0) > 0) {
              warnings.push({ kind: 'repeatable', count: usage.repeatable_collapse_count! })
            }
            if (changingType && (usage.type_change_risk_count ?? 0) > 0) {
              warnings.push({ kind: 'fieldType', count: usage.type_change_risk_count!, newFieldType: data.field_type })
            }
            if (warnings.length > 0) {
              setPendingReconfigWarning({ data, warnings })
              return
            }
          } catch {
            // Usage lookup failing must not block the save.
          }
        }
      }
    }
    await performSave(data)
  }

  async function handleReorder(draggedId: string, targetId: string) {
    if (draggedId === targetId) return
    const from = fields.findIndex(f => f.id === draggedId)
    const to = fields.findIndex(f => f.id === targetId)
    if (from === -1 || to === -1) return
    const reordered = [...fields]
    const [moved] = reordered.splice(from, 1)
    reordered.splice(to, 0, moved)
    setFields(reordered)
    const changed = reordered.filter((f, i) => f.sort_order !== i)
    try {
      await Promise.all(changed.map(f => {
        const newOrder = reordered.indexOf(f)
        return schema.update(f.id, {
          target_type: f.target_type,
          target_subtype: f.target_subtype,
          name: f.name,
          label: f.label,
          help_text: f.help_text ?? {},
          field_type: f.field_type,
          is_required: f.is_required,
          is_repeatable: f.is_repeatable,
          is_translatable: f.is_translatable,
          is_searchable: f.is_searchable,
          sort_order: newOrder,
          settings: f.settings,
          show_in_detail: f.show_in_detail,
          show_in_list: f.show_in_list,
          detail_slot: f.detail_slot,
          detail_role: f.detail_role,
          is_public: f.is_public,
          is_facet: f.is_facet,
          parent_id: f.parent_id ?? null,
        })
      }))
      loadFields()
    } catch (e) {
      alert((e as Error).message)
      loadFields()
    }
  }

  function handleGripPointerDown(e: React.PointerEvent, id: string) {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.preventDefault()
    const startIndex = fields.findIndex(f => f.id === id)
    if (startIndex === -1) return
    const dragFields = fields
    const ghost = dragGhostRef.current
    setDragState({ id, overIndex: startIndex })
    document.body.style.cursor = 'grabbing'
    document.body.style.userSelect = 'none'

    const positionGhost = (clientX: number, clientY: number) => {
      if (!ghost) return
      ghost.style.transform = `translate(${clientX + 16}px, ${clientY - 14}px)`
    }
    if (ghost) {
      ghost.textContent = getLabel(dragFields[startIndex], dragFields[startIndex].name)
      ghost.style.display = 'flex'
      positionGhost(e.clientX, e.clientY)
    }

    const findClosestIndex = (clientY: number) => {
      let closestIndex = startIndex
      let closestDist = Infinity
      dragFields.forEach((f, i) => {
        const el = fieldRowRefs.current.get(f.id)
        if (!el) return
        const rect = el.getBoundingClientRect()
        const dist = Math.abs(clientY - (rect.top + rect.height / 2))
        if (dist < closestDist) { closestDist = dist; closestIndex = i }
      })
      return closestIndex
    }

    const onMove = (ev: PointerEvent) => {
      positionGhost(ev.clientX, ev.clientY)
      const idx = findClosestIndex(ev.clientY)
      setDragState(prev => (prev && prev.overIndex === idx) ? prev : { id, overIndex: idx })
    }
    const onUp = (ev: PointerEvent) => {
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      if (ghost) ghost.style.display = 'none'
      const finalIndex = findClosestIndex(ev.clientY)
      setDragState(null)
      if (finalIndex !== startIndex) handleReorder(id, dragFields[finalIndex].id)
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
  }

  function handleDelete() {
    if (!activeFieldId || !form) return
    setDeleteTarget({
      id: activeFieldId,
      name: form.name,
      label: getLabel(form, form.name),
    })
  }

  function handleFieldDeleted() {
    if (deleteTarget) {
      const deletedId = deleteTarget.id
      const wasSubfield = deleteTarget.isSubfield
      setDeleteTarget(null)
      if (!wasSubfield) {
        setFields(prev => prev.filter(x => x.id !== deletedId))
        setAllTypeFields(prev => prev.filter(x => x.id !== deletedId))
        if (activeFieldId === deletedId) {
          closeDetail()
        }
      }
      loadFields()
    }
  }

  async function handleRestore(f: { id: string; name: string }) {
    try {
      await schema.restore(f.id)
      setStatusNotice({ message: t('restoreSuccess', { name: f.name }), type: 'success' })
      setTimeout(() => setStatusNotice(null), 4000)
      loadFields()
    } catch (err) {
      setStatusNotice({ message: t('restoreError', { error: (err as Error).message }), type: 'error' })
      setTimeout(() => setStatusNotice(null), 6000)
    }
  }

  function handleFieldHardDeleted() {
    if (hardDeleteTarget) {
      const deletedId = hardDeleteTarget.id
      const wasSubfield = hardDeleteTarget.isSubfield
      setHardDeleteTarget(null)
      if (!wasSubfield) {
        setFields(prev => prev.filter(x => x.id !== deletedId))
        setAllTypeFields(prev => prev.filter(x => x.id !== deletedId))
        if (activeFieldId === deletedId) {
          closeDetail()
        }
      }
      loadFields()
    }
  }

  async function handleExport() {
    try {
      await schema.exportYaml(activeType, activeSubtype || undefined)
    } catch (e) {
      setStatusNotice({ message: t('exportError', { error: (e as Error).message }), type: 'error' })
      setTimeout(() => setStatusNotice(null), 6000)
    }
  }

  async function handleDuplicate(f: FieldDefinition) {
    setSaving(true)
    try {
      const duplicated = await schema.duplicate(f.id)
      await loadFields()
      openExisting(duplicated)
    } catch (e) {
      setStatusNotice({ message: (e as Error).message, type: 'error' })
      setTimeout(() => setStatusNotice(null), 6000)
    } finally {
      setSaving(false)
    }
  }

  const showDetail = form !== null
  const layoutEnabled = activeType !== 'vocabulary_term'

  return (
    <>
    <div
      ref={dragGhostRef}
      style={{
        display: 'none', position: 'fixed', top: 0, left: 0, zIndex: 1000, pointerEvents: 'none',
        alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 7, background: 'var(--fg-1, #111)',
        color: '#fff', fontSize: 12, fontWeight: 500, boxShadow: '0 4px 14px rgba(0,0,0,.25)', whiteSpace: 'nowrap',
      }}
    />
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {showImport && (
        <ImportModal onClose={() => setShowImport(false)} onDone={() => { setShowImport(false); loadFields() }} />
      )}
      {showAiAssist && (
        <SchemaAiAssist
          targetType={activeType}
          targetTypeLabel={TYPES.find(t => t.id === activeType)?.label ?? activeType}
          targetSubtype={activeSubtype}
          existingFieldCount={fields.length}
          onClose={() => setShowAiAssist(false)}
          onApplied={() => loadFields()}
        />
      )}
      <div className="ph">
        <div><h1>{t('headline')}</h1><div className="sub">{t('headlineSub')}</div></div>
        <div className="right">
          {activeView === 'fields' && <>
          {aiAvailable && (
            <button className="btn gh" onClick={() => setShowAiAssist(true)} disabled={activeType === 'vocabulary_term'} title={t('aiAssistTitle')}><Lightning size={13} /> {t('aiAssist')}</button>
          )}
          <button
            type="button"
            className={`btn gh${showDeleted ? ' active' : ''}`}
            onClick={() => setShowDeleted(prev => !prev)}
            title={t('trashToggleTitle')}
            aria-pressed={showDeleted}
            style={showDeleted ? { background: 'var(--panel-active, rgba(0,0,0,0.08))', borderColor: 'var(--border-s)', fontWeight: 600 } : undefined}
          >
            <Archive size={13} />
            <span>{t('trashToggle')}</span>
            {showDeleted && fields.filter(f => f.is_deleted).length > 0 && (
              <span style={{ marginLeft: 4, background: '#fee2e2', color: '#991b1b', fontSize: 10, padding: '1px 5px', borderRadius: 3, fontWeight: 700 }}>
                {fields.filter(f => f.is_deleted).length}
              </span>
            )}
          </button>
          <button className="btn gh" onClick={() => setShowImport(true)}>{t('import')}</button>
          <button className="btn gh" onClick={handleExport} disabled={activeType === 'vocabulary_term' && !activeSubtype}>{t('export')}</button>
          <button className="btn pri" onClick={openNew} disabled={activeType === 'vocabulary_term' && !activeSubtype}><Plus size={13} /> {t('addField')}</button>
          </>}
        </div>
      </div>

      <div className="tabs">
        {TYPES.map(t => (
          <button
            key={t.id}
            className={`tab${activeType === t.id ? ' active' : ''}`}
            onClick={() => { setActiveType(t.id); if (t.id === 'vocabulary_term') setActiveView('fields'); lastEmittedPathRef.current = t.id; onPathChange?.(t.id) }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {layoutEnabled && (
        <div className="tabs" style={{ paddingLeft: 24 }}>
          <button className={`tab${activeView === 'fields' ? ' active' : ''}`} onClick={() => setActiveView('fields')}>{t('views.fields')}</button>
          <button className={`tab${activeView === 'layout' ? ' active' : ''}`} onClick={() => { closeDetail(); setActiveView('layout') }}>{t('views.layout')}</button>
        </div>
      )}

      <div className="schema-workspace" style={{ gridTemplateColumns: hasSubtypes ? '220px 1fr' : '1fr' }}>
        {hasSubtypes && (
          <div className="schema-subtype-panel">
            <div style={{ padding: '14px 12px 6px', fontFamily: "'IBM Plex Mono',monospace", fontSize: '10px', letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--fg-4)', fontWeight: 500 }}>
              {t('subtypes.headline')}
            </div>
            {(activeType === 'vocabulary_term' ? subtypesList : [{ id: '', name: '', label: { de: t('subtypes.allGlobal') } }, ...subtypesList]).map(s => (
              <button
                key={s.id}
                className={`panel-it${activeSubtype === s.name ? ' active' : ''}`}
                onClick={() => { setActiveSubtype(s.name); const path = s.name ? `${activeType}.${s.name}` : activeType; lastEmittedPathRef.current = path; onPathChange?.(path) }}
              >
                <span>{s.label?.de || s.name || t('subtypes.allGlobal')}</span>
                {s.name && <span className="ct">{allTypeFields.filter(f => f.target_subtype === s.name).length}</span>}
              </button>
            ))}
          </div>
        )}

        <div style={{ overflowY: 'auto', minHeight: 0 }}>
          {hasSubtypes && (
            <div className="schema-subtype-select field">
              <label className="lbl" htmlFor="schema-subtype">
                {activeType === 'vocabulary_term' ? t('subtypes.filterLabelVocab') : t('subtypes.filterLabel')}
              </label>
              <select
                id="schema-subtype"
                className="fld"
                value={activeSubtype}
                onChange={e => { const v = e.target.value; setActiveSubtype(v); const path = v ? `${activeType}.${v}` : activeType; lastEmittedPathRef.current = path; onPathChange?.(path) }}
              >
                {activeType === 'vocabulary_term' && <option value="">{t('subtypes.pleaseSelect')}</option>}
                {activeType !== 'vocabulary_term' && <option value="">{t('subtypes.allGlobal')}</option>}
                {subtypesList.map(s => (
                  <option key={s.id} value={s.name}>{s.label?.de || s.name}</option>
                ))}
              </select>
            </div>
          )}
          {activeView === 'layout' ? (
            <ScreenFormSections targetType={activeType} targetSubtype={activeSubtype} />
          ) : showDetail ? (
            <FieldDetail
              form={form!}
              availableFields={fields}
              fieldId={activeFieldId}
              isNew={isNew}
              saving={saving}
              error={saveError}
              showSubtype={hasSubtypes && activeType !== 'vocabulary_term'}
              authoritySources={authoritySources}
              pidProviders={pidProviders}
              aiAvailable={aiAvailable}
              onChange={setForm}
              onSave={handleSave}
              onDelete={handleDelete}
              onDuplicate={activeFieldId ? () => {
                const f = fields.find(x => x.id === activeFieldId)
                if (f) handleDuplicate(f)
              } : undefined}
              onClose={closeDetail}
              onSubFieldChange={loadFields}
              onRequestDeleteSubfield={sf => setDeleteTarget({
                id: sf.id,
                name: sf.name,
                label: getLabel(sf, sf.name),
                isSubfield: true,
              })}
              onRequestHardDeleteSubfield={sf => setHardDeleteTarget({
                id: sf.id,
                name: sf.name,
                label: getLabel(sf, sf.name),
                isSubfield: true,
              })}
              onRestoreSubfield={sf => handleRestore(sf)}
              isAdmin={isAdmin}
            />
          ) : (
            <>
              {loading ? (
                <div className="empty" style={{ paddingTop: 40 }}>{t('loading')}</div>
              ) : (
                <>
                  <div style={{ margin: '12px 24px 4px', color: 'var(--fg-3)', fontSize: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span>
                      {t('fieldCount', { count: fields.filter(f => !f.is_deleted).length })}
                      {activeSubtype && (
                        <span>{t('forSubtype', { subtype: activeSubtype })}</span>
                      )}
                    </span>
                    {showDeleted && fields.some(f => f.is_deleted) && (
                      <span style={{ color: '#dc2626', fontWeight: 600 }}>
                        • {fields.filter(f => f.is_deleted).length} {t('badgeDeleted')}
                      </span>
                    )}
                  </div>
                  {(['idno', 'label'] as const)
                    .map(name => fields.find(f => f.name === name))
                    .filter((f): f is FieldDefinition => f != null)
                    .map(f => {
                      const fieldLabel = getLabel(f, f.name)
                      return (
                        <div key={f.id} className="field-row">
                          <span className="gp" style={{ visibility: 'hidden' }}><Grip size={14} /></span>
                          <button className="field-row-main" onClick={() => openExisting(f)}>
                            <span className="nm">{fieldLabel}</span>
                            <span className="key">{f.name}</span>
                            <span
                              style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: 'var(--panel-2)', color: 'var(--fg-3)', border: '1px solid var(--border-s)' }}
                            >
                              {t('fieldDetail.systemFieldBadge')}
                            </span>
                            <span className="typ">{t(`fieldTypes.${f.field_type}`)}</span>
                            {f.is_required && <span className="req-mark">{t('fieldDetail.subFieldRequired')}</span>}
                          </button>
                          <div className="actions">
                            <ActionMenu
                              ariaLabel={`Aktionen für Feld ${fieldLabel}`}
                              items={[
                                {
                                  key: 'edit',
                                  label: t('editRow'),
                                  icon: <Edit size={13} />,
                                  onClick: () => openExisting(f),
                                },
                              ]}
                            />
                          </div>
                        </div>
                      )
                    })}
                  {fields.filter(f => f.name !== 'idno' && f.name !== 'label').map((f) => {
                    const idx = fields.findIndex(x => x.id === f.id)
                    const fieldLabel = getLabel(f, f.name)
                    const isDragging = dragState?.id === f.id
                    const isDeleted = Boolean(f.is_deleted)
                    const showDropBefore = !isDeleted && dragState != null && dragState.id !== f.id && dragState.overIndex === idx && idx < fields.findIndex(x => x.id === dragState.id)
                    const showDropAfter = !isDeleted && dragState != null && dragState.id !== f.id && dragState.overIndex === idx && idx > fields.findIndex(x => x.id === dragState.id)
                    return (
                      <div
                        key={f.id}
                        ref={el => { if (el) fieldRowRefs.current.set(f.id, el); else fieldRowRefs.current.delete(f.id) }}
                        className={`field-row${isDragging ? ' dragging' : ''}${showDropBefore ? ' drop-before' : ''}${showDropAfter ? ' drop-after' : ''}`}
                        style={isDeleted ? { opacity: 0.6, background: 'rgba(0,0,0,0.02)' } : undefined}
                      >
                        <span
                          className="gp"
                          role={isDeleted ? undefined : 'button'}
                          aria-label={isDeleted ? undefined : t('reorderRow', { name: fieldLabel })}
                          tabIndex={-1}
                          style={isDeleted ? { pointerEvents: 'none', opacity: 0.3 } : undefined}
                          onPointerDown={isDeleted ? undefined : (e => handleGripPointerDown(e, f.id))}
                        ><Grip size={14} /></span>
                        <button
                          className="field-row-main"
                          onClick={() => {
                            if (!isDeleted) openExisting(f)
                          }}
                          style={isDeleted ? { cursor: 'default' } : undefined}
                        >
                          <span className="nm" style={isDeleted ? { textDecoration: 'line-through', color: 'var(--fg-3)' } : undefined}>{fieldLabel}</span>
                          <span className="key">{f.name}</span>
                          {isDeleted && (
                            <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 3, background: '#fee2e2', color: '#991b1b', border: '1px solid #fecaca', fontWeight: 600 }}>
                              {t('badgeDeleted')}
                            </span>
                          )}
                          {f.target_subtype && (
                            <span className="typ target-subtype" style={{ background: 'var(--accent-50)', color: 'var(--accent-ink)' }}>{f.target_subtype}</span>
                          )}
                          <span className="typ">{t(`fieldTypes.${f.field_type}`)}</span>
                          {f.field_type === 'group' && <span className="typ" style={{ background: 'var(--fg-5)', color: 'var(--fg-3)' }}>{f.children?.length ?? 0} Sub-Felder</span>}
                          {f.is_required && <span className="req-mark">{t('fieldDetail.subFieldRequired')}</span>}
                          {f.is_repeatable && <span className="typ" style={{ background: 'var(--accent-50)', color: 'var(--accent-ink)' }}>×n</span>}
                        </button>
                        <div className="actions">
                          <ActionMenu
                            ariaLabel={`Aktionen für Feld ${fieldLabel}`}
                            items={isDeleted ? [
                              {
                                key: 'restore',
                                label: t('restoreRow'),
                                icon: <RotateCcw size={13} />,
                                onClick: () => handleRestore(f),
                              },
                              ...(isAdmin ? [
                                {
                                  key: 'hard-delete',
                                  label: t('hardDeleteRow'),
                                  icon: <Trash size={13} />,
                                  danger: true,
                                  onClick: () => {
                                    setHardDeleteTarget({
                                      id: f.id,
                                      name: f.name,
                                      label: fieldLabel,
                                    })
                                  },
                                },
                              ] : []),
                            ] : [
                              {
                                key: 'edit',
                                label: t('editRow'),
                                icon: <Edit size={13} />,
                                onClick: () => openExisting(f),
                              },
                              {
                                key: 'duplicate',
                                label: t('duplicateRow'),
                                icon: <Copy size={13} />,
                                onClick: () => handleDuplicate(f),
                              },
                              {
                                key: 'delete',
                                label: t('deleteRow'),
                                icon: <Trash size={13} />,
                                danger: true,
                                onClick: () => {
                                  setDeleteTarget({
                                    id: f.id,
                                    name: f.name,
                                    label: fieldLabel,
                                  })
                                },
                              },
                            ]}
                          />
                        </div>
                      </div>
                    )
                  })}
                  {fields.length === 0 && <div className="empty">{t('noFields')}</div>}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
    {deleteTarget && (
      <DeleteFieldModal
        field={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={handleFieldDeleted}
      />
    )}
    {hardDeleteTarget && (
      <HardDeleteModal
        field={hardDeleteTarget}
        onClose={() => setHardDeleteTarget(null)}
        onDeleted={handleFieldHardDeleted}
      />
    )}
    {statusNotice && (
      <div
        role={statusNotice.type === 'error' ? 'alert' : 'status'}
        style={{
          position: 'fixed',
          bottom: 28,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 1100,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 16px',
          borderRadius: 7,
          background: statusNotice.type === 'error' ? '#991b1b' : 'var(--fg-1, #111)',
          color: '#fff',
          fontSize: 13,
          boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
        }}
      >
        {statusNotice.type === 'error' ? <Alert size={14} /> : <Check size={14} />}
        <span>{statusNotice.message}</span>
        <button
          onClick={() => setStatusNotice(null)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#fff', marginLeft: 6, padding: 0 }}
          aria-label="Schließen"
        >
          <X size={13} />
        </button>
      </div>
    )}
    {pendingReconfigWarning && (
      <ConfirmModal
        title={t('fieldDetail.reconfigWarningTitle')}
        message={pendingReconfigWarning.warnings
          .map(w => {
            if (w.kind === 'translatable') {
              return t(w.count === 1 ? 'fieldDetail.translatableDowngradeMessage' : 'fieldDetail.translatableDowngradeMessage_plural', { count: w.count, lang: (languages[0] ?? 'de').toUpperCase() })
            }
            if (w.kind === 'repeatable') {
              return t(w.count === 1 ? 'fieldDetail.repeatableDowngradeMessage' : 'fieldDetail.repeatableDowngradeMessage_plural', { count: w.count })
            }
            return t(w.count === 1 ? 'fieldDetail.fieldTypeChangeRiskMessage' : 'fieldDetail.fieldTypeChangeRiskMessage_plural', { count: w.count, type: t(`fieldTypes.${w.newFieldType}`) })
          })
          .join('\n\n')}
        confirmLabel={t('fieldDetail.reconfigWarningConfirm')}
        cancelLabel={t('deleteFieldModal.cancel')}
        danger
        onConfirm={async () => {
          const { data } = pendingReconfigWarning
          setPendingReconfigWarning(null)
          await performSave(data)
        }}
        onCancel={() => setPendingReconfigWarning(null)}
      />
    )}
    </>
  )
}
