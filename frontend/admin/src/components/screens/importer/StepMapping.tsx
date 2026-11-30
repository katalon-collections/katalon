// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ImportMapping, MappingEntry, UploadResult, XmlSelector } from '../../../api/client'
import type { FieldDefinition } from '../../../types'
import { getLabel } from '../../../types'
import { TransformModal } from '../../importer/TransformModal'
import { SaveMappingModal } from '../../importer/SaveMappingModal'
import { LoadMappingModal } from '../../importer/LoadMappingModal'
import { readProfileFile } from './profileUtils'
import { cellText } from './headerLabel'
import { marcLabel } from './marcLabels'
import { FIELD_TYPE_OPTIONS, RECORD_TYPES, type ImportProfile, type PendingField, type ProfileApplyResult, type RelationOption, DEFAULT_RELATION_OPTION, type VocabMode } from './types'

interface Props {
  uploaded: UploadResult
  fields: FieldDefinition[]
  mapping: Record<string, MappingEntry>
  onMappingChange: (m: Record<string, MappingEntry>) => void
  recordType: string
  subtype?: string | null
  savedMappingId?: string | null
  savedMappingName?: string | null
  onSavedMappingLoaded?: (saved: ImportMapping) => void
  onMappingSaved?: (saved: ImportMapping) => void
  mediaSelector: string | null
  onMediaSelectorChange: (selector: string | null) => void
  idnoStrategy: string
  idnoColumn: string | null
  onIdnoStrategyChange: (strategy: string, column: string | null) => void
  pendingFields: PendingField[]
  onPendingFieldsChange: (fields: PendingField[]) => void
  vocabModes: Record<string, VocabMode>
  onVocabModeChange: (field: string, mode: VocabMode) => void
  /** CSV/TSV only; absent after a page reload because the file is gone */
  onEncodingChange?: (encoding: string) => void
  relationOptions: Record<string, RelationOption>
  onRelationOptionChange: (field: string, option: RelationOption) => void
  missingRequired: FieldDefinition[]
  idnoMissing: boolean
  mappedCount: number
  ignoredCount: number
  dryRunning: boolean
  onDryRun: () => void
  onBack: () => void
  onProfileExport?: () => void
  onProfileLoaded?: (profile: ImportProfile) => void
  profileWarnings?: ProfileApplyResult | null
  /** XML only: structured selector list with human-readable labels */
  xmlSelectors?: XmlSelector[]
}


export function StepMapping({
  uploaded, fields, mapping, onMappingChange, recordType,
  subtype, savedMappingId, savedMappingName, onSavedMappingLoaded, onMappingSaved,
  mediaSelector, onMediaSelectorChange,
  idnoStrategy, idnoColumn, onIdnoStrategyChange,
  pendingFields, onPendingFieldsChange, vocabModes, onVocabModeChange, onEncodingChange, relationOptions, onRelationOptionChange,
  missingRequired, idnoMissing, mappedCount, ignoredCount,
  dryRunning, onDryRun, onBack, onProfileExport, onProfileLoaded, profileWarnings, xmlSelectors,
}: Props) {
  const { t, i18n } = useTranslation('screenImporter')
  const formId = useId()
  const [transformModalCol, setTransformModalCol] = useState<string | null>(null)
  const [showSaveModal, setShowSaveModal] = useState(false)
  const [showLoadModal, setShowLoadModal] = useState(false)
  const profileRef = useRef<HTMLInputElement>(null)
  const [profileErr, setProfileErr] = useState<string | null>(null)
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null)
  const [warningsExpanded, setWarningsExpanded] = useState(false)
  const [newFieldModal, setNewFieldModal] = useState<string | null>(null)
  const [newFieldType, setNewFieldType] = useState('text')
  const [newFieldLabelDe, setNewFieldLabelDe] = useState('')
  const [newFieldLabelEn, setNewFieldLabelEn] = useState('')
  const [newFieldRepeatable, setNewFieldRepeatable] = useState(false)

  function openNewFieldModal(col: string) {
    const suggestion = uploaded.suggestions?.[col] ?? 'text'
    setNewFieldType(suggestion)
    setNewFieldLabelDe(col)
    setNewFieldLabelEn(col)
    setNewFieldRepeatable(mapping[col]?.transforms?.some(t => t.type === 'split') ?? false)
    setNewFieldModal(col)
  }

  function confirmCreateField() {
    if (!newFieldModal) return
    const name = newFieldModal.toLowerCase().replace(/[\s-]/g, '_')
    const existing = fields.find(f => f.name === name)
    if (existing) {
      onMappingChange({ ...mapping, [newFieldModal]: { target: existing.name } })
      setNewFieldModal(null)
      return
    }
    const pending: PendingField = {
      csvColumn: newFieldModal, name,
      field_type: newFieldType,
      label_de: newFieldLabelDe || newFieldModal,
      label_en: newFieldLabelEn || newFieldModal,
      is_repeatable: newFieldRepeatable,
    }
    const newPending = [...pendingFields.filter(f => f.name !== name), pending]
    onPendingFieldsChange(newPending)
    onMappingChange({ ...mapping, [newFieldModal]: { target: name } })
    setNewFieldModal(null)
  }

  // Build path→label lookup for XML selector labels
  const xmlLabelMap = xmlSelectors
    ? Object.fromEntries(xmlSelectors.map(s => [s.path, s.label]))
    : null

  const suggestedMediaSelector = recordType === 'object'
    ? uploaded.headers.find(selector => {
        const label = xmlLabelMap?.[selector] ?? selector
        const leaf = label.split('/').at(-1)?.split('@')[0].split(':').at(-1)?.toLowerCase()
        return leaf === 'resourceid' || leaf === 'resource_id'
      }) ?? null
    : null

  // Deep LIDO/XML paths share long common prefixes ("...administrativeMetadata/...") —
  // truncating from the end hides exactly the part that differs. Show the last
  // segments instead; the full path is still available via the title tooltip.
  function shortSelectorLabel(full: string): string {
    const segs = full.split('/')
    if (segs.length <= 2) return full
    return `…/${segs.slice(-2).join('/')}`
  }

  // Group key = the enclosing element path (attr suffix and leaf segment stripped),
  // e.g. "lido:recordType/lido:conceptID@lido:type" and ".../lido:term" both group
  // under "lido:recordType". Selectors come back path-sorted, so same-group rows
  // are already adjacent — this only needs to detect the boundary.
  function groupKey(full: string): string {
    const segs = full.split('@')[0].split('/')
    return segs.length > 1 ? segs.slice(0, -1).join('/') : ''
  }

  function targetFieldDef(target: string): FieldDefinition | undefined {
    if (!target) return undefined
    const [groupName, childName] = target.split('.')
    if (childName) {
      const group = fields.find(f => f.name === groupName && f.field_type === 'group')
      return group?.children?.find(c => c.name === childName)
    }
    return fields.find(f => f.name === target)
  }

  // Strict vocab fields (existing vocabulary) that receive at least one column
  const mappedTargets = new Set(Object.values(mapping).map(m => m.target))
  const vocabFields = fields.filter(
    f => f.field_type === 'vocab' && f.settings?.vocabulary_id && mappedTargets.has(f.name),
  )

  // Top-level relation fields that receive a column: text is resolved to a linked record
  const relationFields = fields.filter(
    f => f.field_type === 'relation' && !f.parent_id && mappedTargets.has(f.name),
  )

  return (
    <>
      {/* Profile import warnings banner */}
      {profileWarnings && (profileWarnings.missedSelectors.length > 0 || profileWarnings.missingFieldNames.length > 0 || profileWarnings.appliedMapping) && (
        <div style={{ marginBottom: 16, background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 6, padding: '10px 14px', fontSize: 13 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span style={{ color: '#166534' }}>✓ {Object.keys(profileWarnings.appliedMapping).length} Zuweisungen übernommen</span>
              {profileWarnings.missingFieldNames.length > 0 && (
                <span style={{ color: '#92400e' }}>⚠ {profileWarnings.missingFieldNames.length} Felder werden bei Import neu angelegt</span>
              )}
              {profileWarnings.missedSelectors.length > 0 && (
                <span style={{ color: '#991b1b' }}>✗ {profileWarnings.missedSelectors.length} Selektoren nicht in Datei gefunden</span>
              )}
            </div>
            {(profileWarnings.missingFieldNames.length > 0 || profileWarnings.missedSelectors.length > 0) && (
              <button className="btn sm gh" onClick={() => setWarningsExpanded(v => !v)} style={{ flexShrink: 0, marginLeft: 12 }}>
                {warningsExpanded ? 'Weniger' : 'Details'}
              </button>
            )}
          </div>
          {warningsExpanded && (
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #bae6fd', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {profileWarnings.missingFieldNames.length > 0 && (
                <div><span style={{ color: '#92400e' }}>Neue Felder:</span> {profileWarnings.missingFieldNames.join(', ')}</div>
              )}
              {profileWarnings.missedSelectors.length > 0 && (
                <div><span style={{ color: '#991b1b' }}>Fehlende Selektoren:</span> {profileWarnings.missedSelectors.join(', ')}</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ID-Nummer strategy */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="hd">ID-Nummer</div>
        <div className="bd" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 16 }}>
            {[
              { id: 'column', label: xmlLabelMap ? 'Aus Element zuweisen' : 'Aus Spalte zuweisen' },
              { id: 'auto',   label: 'Automatisch nach Schema vergeben' },
            ].map(opt => (
              <label key={opt.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="radio" name="idno-strategy" value={opt.id}
                  checked={idnoStrategy === opt.id}
                  onChange={() => onIdnoStrategyChange(opt.id, opt.id === 'column' ? idnoColumn : null)}
                />
                {opt.label}
              </label>
            ))}
          </div>
          {idnoStrategy === 'column' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label htmlFor={`${formId}-idno-column`} style={{ fontSize: 12, color: 'var(--fg-3)', whiteSpace: 'nowrap' }}>{xmlLabelMap ? 'Element:' : 'Spalte:'}</label>
              <select
                id={`${formId}-idno-column`}
                className="fld" style={{ height: 28, fontSize: 12, width: 320 }}
                value={idnoColumn ?? ''}
                onChange={e => onIdnoStrategyChange('column', e.target.value || null)}
              >
                <option value="">{xmlLabelMap ? '– Element wählen –' : '– Spalte wählen –'}</option>
                {xmlLabelMap
                  ? Object.entries(
                      uploaded.headers.reduce<Record<string, string[]>>((groups, h) => {
                        const label = xmlLabelMap[h] ?? h
                        const key = groupKey(label) || label
                        ;(groups[key] ??= []).push(h)
                        return groups
                      }, {})
                    ).map(([group, cols]) => (
                      <optgroup key={group} label={group}>
                        {cols.map(h => <option key={h} value={h}>{shortSelectorLabel(xmlLabelMap[h] ?? h)}</option>)}
                      </optgroup>
                    ))
                  : uploaded.headers.map(h => <option key={h} value={h}>{h}</option>)}
              </select>
              {!idnoColumn && <span style={{ fontSize: 12, color: '#b91c1c' }}>Pflichtfeld</span>}
            </div>
          )}
          {idnoStrategy === 'auto' && (
            <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>
              IDs werden automatisch nach dem konfigurierten Schema vergeben.
            </div>
          )}
        </div>
      </div>

      {recordType === 'object' && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="hd">Medienzuordnung (optional)</div>
          <div className="bd" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className="lbl" htmlFor="media-selector">
              {xmlLabelMap ? 'Element mit Dateinamen' : 'Spalte mit Dateinamen'}
            </label>
            <select
              id="media-selector"
              className="fld importer-source-select"
              value={mediaSelector ?? ''}
              aria-describedby="media-selector-help"
              onChange={e => onMediaSelectorChange(e.target.value || null)}
            >
              <option value="">– keine Medien zuordnen –</option>
              {xmlLabelMap
                ? Object.entries(
                    uploaded.headers.reduce<Record<string, string[]>>((groups, h) => {
                      const label = xmlLabelMap[h] ?? h
                      const key = groupKey(label) || label
                      ;(groups[key] ??= []).push(h)
                      return groups
                    }, {})
                  ).map(([group, selectors]) => (
                    <optgroup key={group} label={group}>
                      {selectors.map(selector => {
                        const repeatable = xmlSelectors?.find(s => s.path === selector)?.kind === 'list'
                        return (
                          <option key={selector} value={selector}>
                            {shortSelectorLabel(xmlLabelMap[selector] ?? selector)}{repeatable ? ' (mehrfach)' : ''}
                          </option>
                        )
                      })}
                    </optgroup>
                  ))
                : uploaded.headers.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            <div id="media-selector-help" style={{ fontSize: 12, color: 'var(--fg-3)' }}>
              Dateinamen werden beim Metadatenimport am Objekt gespeichert. Der spätere Ordner- oder ZIP-Upload ordnet passende Dateien automatisch zu.
            </div>
            {!mediaSelector && suggestedMediaSelector && (
              <div role="status" style={{ fontSize: 12, color: 'var(--fg-2)' }}>
                Vorschlag erkannt:{' '}
                <button className="btn sm gh" onClick={() => onMediaSelectorChange(suggestedMediaSelector)}>
                  {xmlLabelMap ? shortSelectorLabel(xmlLabelMap[suggestedMediaSelector] ?? suggestedMediaSelector) : suggestedMediaSelector} verwenden
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div style={{ marginBottom: 12, fontSize: 13, color: 'var(--fg-2)' }}>
        <b>{uploaded.row_count}</b> Zeilen geladen ·{' '}
        <b style={{ color: '#166534' }}>{mappedCount}</b> gemappt ·{' '}
        <b style={{ color: 'var(--fg-3)' }}>{ignoredCount}</b> ignoriert
      </div>

      {uploaded.encoding && (
        <div style={{ marginBottom: 12, fontSize: 13, color: 'var(--fg-2)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label htmlFor="import-encoding">{t('encoding.label')}</label>
          <select
            id="import-encoding" className="fld" style={{ height: 28, fontSize: 12, width: 200 }}
            value={uploaded.encoding} disabled={!onEncodingChange}
            onChange={e => onEncodingChange?.(e.target.value)}
          >
            <option value="utf-8">UTF-8</option>
            <option value="windows-1252">Windows-1252</option>
            <option value="iso-8859-1">ISO-8859-1</option>
            <option value="cp437">DOS (CP437)</option>
            <option value="cp850">DOS (CP850)</option>
          </select>
          <span style={{ fontSize: 12, color: 'var(--fg-3)' }}>
            {uploaded.encoding === uploaded.encoding_detected ? t('encoding.detected') : t('encoding.changed', { detected: uploaded.encoding_detected })}
            {' '}{t('encoding.hint')}
          </span>
        </div>
      )}

      {vocabFields.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="hd">{t('vocabMode.title')}</div>
          <div className="bd" style={{ display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>{t('vocabMode.help')}</div>
            {vocabFields.map(f => (
              <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <span style={{ minWidth: 160 }}>{getLabel(f, f.name)}</span>
                <select
                  className="fld" style={{ height: 28, fontSize: 12, width: 280 }}
                  value={vocabModes[f.name] ?? 'extend'}
                  onChange={e => onVocabModeChange(f.name, e.target.value as VocabMode)}
                >
                  <option value="extend">{t('vocabMode.extend')}</option>
                  <option value="match_only">{t('vocabMode.matchOnly')}</option>
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {relationFields.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="hd">{t('relationMode.title')}</div>
          <div className="bd" style={{ display: 'grid', gap: 8 }}>
            <div style={{ fontSize: 12, color: 'var(--fg-3)' }}>{t('relationMode.help')}</div>
            {relationFields.map(f => {
              const option = relationOptions[f.name] ?? DEFAULT_RELATION_OPTION
              return (
                <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, flexWrap: 'wrap' }}>
                  <span style={{ minWidth: 160 }}>{getLabel(f, f.name)}</span>
                  <select
                    className="fld" style={{ height: 28, fontSize: 12, width: 220 }}
                    aria-label={t('relationMode.lookupLabel', { name: getLabel(f, f.name) })}
                    value={option.lookup}
                    onChange={e => onRelationOptionChange(f.name, { ...option, lookup: e.target.value as RelationOption['lookup'] })}
                  >
                    <option value="idno">{t('relationMode.lookupIdno')}</option>
                    <option value="label">{t('relationMode.lookupLabelOption')}</option>
                  </select>
                  <select
                    className="fld" style={{ height: 28, fontSize: 12, width: 260 }}
                    aria-label={t('relationMode.missingLabel', { name: getLabel(f, f.name) })}
                    value={option.on_missing}
                    onChange={e => onRelationOptionChange(f.name, { ...option, on_missing: e.target.value as RelationOption['on_missing'] })}
                  >
                    <option value="error">{t('relationMode.missingError')}</option>
                    <option value="create">{t('relationMode.missingCreate')}</option>
                  </select>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Mapping table */}
      <div className="tw">
        <table className="tbl">
          <thead>
            <tr>
              <th>{xmlLabelMap ? 'XPath-Selector' : 'Quell-Spalte'}</th>
              <th>Beispielwert</th>
              <th>→ Katalon-Feld</th>
              <th style={{ width: 140 }} />
            </tr>
          </thead>
          <tbody>
            {(() => { let prevGroup: string | null = null; return uploaded.headers.flatMap(col => {
              const mapped = mapping[col]?.target ?? ''
              const transformCount = mapping[col]?.transforms?.length ?? 0
              const isIgnored = !mapped
              const fullLabel = xmlLabelMap ? (xmlLabelMap[col] ?? col) : col
              const displayLabel = xmlLabelMap ? shortSelectorLabel(fullLabel) : fullLabel
              const group = xmlLabelMap ? groupKey(fullLabel) : null
              const showGroupHeader = xmlLabelMap && group && group !== prevGroup
              if (xmlLabelMap) prevGroup = group
              const row = (
                <tr key={col}>
                  <td className="mono" style={{ maxWidth: 200 }} title={xmlLabelMap ? fullLabel : undefined}>
                    {displayLabel}
                    {uploaded.source_type === 'marc' && (
                      <div style={{ color: 'var(--fg-3)', fontFamily: 'var(--font-sans)', fontSize: 11 }}>{marcLabel(col, i18n.language)}</div>
                    )}
                  </td>
                  <td style={{ color: 'var(--fg-3)', maxWidth: 220, fontSize: 12 }}>
                    {cellText(uploaded.samples?.[col] ?? uploaded.preview[0]?.[col])}
                  </td>
                  <td>
                    <select
                      className="fld" style={{ height: 28, fontSize: 12 }}
                      value={mapped}
                      onChange={e => {
                        const target = e.target.value
                        const next: Record<string, MappingEntry> = { ...mapping }
                        if (target === '') {
                          delete next[col]
                        } else {
                          next[col] = { target, transforms: mapping[col]?.transforms }
                          // Repeatable targets keep their other columns (Genre1..3); others are exclusive.
                          const [groupName, childName] = target.split('.')
                          const targetField = fields.find(f => f.name === (childName ? groupName : target))
                          if (!targetField?.is_repeatable) {
                            for (const [otherCol, otherEntry] of Object.entries(next)) {
                              if (otherCol !== col && otherEntry.target === target) delete next[otherCol]
                            }
                          }
                        }
                        onMappingChange(next)
                      }}
                    >
                      <option value="">{t('mappingIgnore')}</option>
                      {mapped === '__idno__' && <option value="__idno__" disabled>{t('mappingIdnoCard')}</option>}
                      <optgroup label={RECORD_TYPES.find(t => t.id === recordType)?.label ?? 'Felder'}>
                        {fields.map(f => {
                          // Repeatable targets may be fed by several columns (e.g. Genre1..3).
                          const isMappedByOther = !f.is_repeatable && Object.entries(mapping).some(
                            ([otherCol, otherEntry]) => otherCol !== col && otherEntry.target === f.name
                          )
                          const isPending = f.id.startsWith('__pending__')
                          if (f.field_type === 'group') {
                            return (f.children ?? []).map(child => {
                              const target = `${f.name}.${child.name}`
                              const used = !f.is_repeatable && Object.entries(mapping).some(([otherCol, entry]) => otherCol !== col && entry.target === target)
                              return <option key={child.id} value={target} disabled={used}>
                                {getLabel(f, f.name)} → {getLabel(child, child.name)}{child.is_required ? ' *' : ''}{used ? ` ${t('mappingAlreadyAssigned')}` : ''}
                              </option>
                            })
                          }
                          return <option key={f.id} value={f.name} disabled={isMappedByOther}>
                            {getLabel(f, f.name)}{f.is_required ? ' *' : ''}{isPending ? ` ${t('mappingNewField')}` : ''}{isMappedByOther ? ` ${t('mappingAlreadyAssigned')}` : ''}
                          </option>
                        })}
                      </optgroup>
                    </select>
                    {recordType === 'place' && mapped === 'label' && (
                      <div style={{ marginTop: 6 }}>
                        <label className="lbl" htmlFor={`${formId}-path-sep-${col}`} style={{ display: 'block', fontSize: 11 }}>{t('mappingPathSeparator')}</label>
                        <input
                          id={`${formId}-path-sep-${col}`}
                          className="fld mono"
                          style={{ width: 80 }}
                          maxLength={8}
                          value={mapping[col]?.path_separator ?? ''}
                          placeholder=">"
                          onChange={e => {
                            const sep = e.target.value
                            const entry: MappingEntry = { ...mapping[col] }
                            if (sep.trim()) entry.path_separator = sep
                            else delete entry.path_separator
                            onMappingChange({ ...mapping, [col]: entry })
                          }}
                        />
                        <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 2 }}>{t('mappingPathSeparatorHint')}</div>
                      </div>
                    )}
                    {targetFieldDef(mapped)?.field_type === 'url' && (
                      <div style={{ marginTop: 6 }}>
                        <label className="lbl" htmlFor={`${formId}-url-label-${col}`} style={{ display: 'block', fontSize: 11 }}>
                          {xmlLabelMap ? t('mappingUrlLabelSelectorXml') : t('mappingUrlLabelSelector')}
                        </label>
                        <select
                          id={`${formId}-url-label-${col}`}
                          className="fld"
                          style={{ height: 28, fontSize: 12, width: '100%', maxWidth: 320 }}
                          value={mapping[col]?.label_selector ?? ''}
                          onChange={e => {
                            const sel = e.target.value
                            const entry: MappingEntry = { ...mapping[col] }
                            if (sel) entry.label_selector = sel
                            else delete entry.label_selector
                            onMappingChange({ ...mapping, [col]: entry })
                          }}
                        >
                          <option value="">{t('mappingUrlLabelNone')}</option>
                          {xmlLabelMap
                            ? Object.entries(
                                uploaded.headers
                                  .filter(h => h !== col)
                                  .reduce<Record<string, string[]>>((groups, h) => {
                                    const label = xmlLabelMap[h] ?? h
                                    const key = groupKey(label) || label
                                    ;(groups[key] ??= []).push(h)
                                    return groups
                                  }, {}),
                              ).map(([grp, selectors]) => (
                                <optgroup key={grp} label={grp}>
                                  {selectors.map(h => (
                                    <option key={h} value={h}>{shortSelectorLabel(xmlLabelMap[h] ?? h)}</option>
                                  ))}
                                </optgroup>
                              ))
                            : uploaded.headers.filter(h => h !== col).map(h => (
                                <option key={h} value={h}>{h}</option>
                              ))}
                        </select>
                        <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 2 }}>{t('mappingUrlLabelHint')}</div>
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      {!isIgnored && (
                        <button className="btn sm gh" onClick={() => setTransformModalCol(col)} title="Transformationen konfigurieren">
                          ⚙️ {transformCount > 0 && <span style={{ fontSize: 10, marginLeft: 2 }}>({transformCount})</span>}
                        </button>
                      )}
                      {!isIgnored && (
                        <button
                          className="btn sm gh"
                          onClick={() => { const next = { ...mapping }; delete next[col]; onMappingChange(next) }}
                          style={{ color: '#b91c1c' }}
                          title="Zuordnung entfernen"
                        >×</button>
                      )}
                      {isIgnored && (
                        <button className="btn sm gh" onClick={() => openNewFieldModal(col)}>+ Feld</button>
                      )}
                    </div>
                  </td>
                </tr>
              )
              if (!showGroupHeader) return [row]
              return [
                <tr key={`${col}__group`}>
                  <td colSpan={4} style={{ background: 'var(--bg-2)', fontSize: 11, fontWeight: 600, color: 'var(--fg-3)', padding: '4px 8px' }}>
                    {group}
                  </td>
                </tr>,
                row,
              ]
            }) })()}
          </tbody>
        </table>
      </div>

      {/* Transform modal */}
      {transformModalCol && (
        <TransformModal
          csvColumn={transformModalCol}
          sourceColumns={uploaded.headers}
          sampleValues={uploaded.preview.slice(0, 3).map(row => row[transformModalCol] ?? '').filter(v => v !== '')}
          sampleRows={uploaded.preview.slice(0, 3)}
          mappingEntry={mapping[transformModalCol] ?? { target: '' }}
          onSave={entry => {
            const combine = entry.transforms?.find(t => t.type === 'combine')
            const next = { ...mapping, [transformModalCol]: entry }
            for (const source of combine?.sources ?? []) {
              if (source !== transformModalCol) delete next[source]
            }
            onMappingChange(next)
            setTransformModalCol(null)
          }}
          onClose={() => setTransformModalCol(null)}
        />
      )}

      {/* New field modal */}
      {newFieldModal && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={e => { if (e.target === e.currentTarget) setNewFieldModal(null) }}
        >
          <div style={{ background: 'var(--panel)', borderRadius: 10, padding: 24, width: 400, maxWidth: '90vw' }}>
            <h3 style={{ margin: '0 0 16px' }}>Neues Feld erstellen</h3>
            <div style={{ fontSize: 12, color: 'var(--fg-3)', marginBottom: 12 }}>
              {xmlLabelMap ? 'Element' : 'Spalte'}: <span className="mono">{xmlLabelMap ? shortSelectorLabel(xmlLabelMap[newFieldModal] ?? newFieldModal) : newFieldModal}</span>
            </div>
            <div className="field">
              <label className="lbl" htmlFor={`${formId}-new-field-type`}>Feldtyp</label>
              <select id={`${formId}-new-field-type`} className="fld" value={newFieldType} onChange={e => setNewFieldType(e.target.value)}>
                {FIELD_TYPE_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label className="lbl" htmlFor={`${formId}-new-field-label-de`}>Label (Deutsch)</label>
              <input id={`${formId}-new-field-label-de`} className="fld" value={newFieldLabelDe} onChange={e => setNewFieldLabelDe(e.target.value)} />
            </div>
            <div className="field">
              <label className="lbl" htmlFor={`${formId}-new-field-label-en`}>Label (Englisch)</label>
              <input id={`${formId}-new-field-label-en`} className="fld" value={newFieldLabelEn} onChange={e => setNewFieldLabelEn(e.target.value)} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer', marginBottom: 8 }}>
              <input type="checkbox" checked={newFieldRepeatable} onChange={e => setNewFieldRepeatable(e.target.checked)} />
              Wiederholbar (mehrere Werte erlaubt)
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
              <button className="btn gh" onClick={() => setNewFieldModal(null)}>Abbrechen</button>
              <button className="btn pri" onClick={confirmCreateField}>Feld erstellen</button>
            </div>
          </div>
        </div>
      )}

      {(missingRequired.length > 0 || idnoMissing) && (
        <div style={{ marginTop: 12, fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 4, padding: '6px 10px' }}>
          {idnoMissing && <div>ID-Nummer: Bitte {xmlLabelMap ? 'ein Element' : 'eine Spalte'} auswählen oder "Automatisch" wählen.</div>}
          {missingRequired.length > 0 && <div>Pflichtfelder nicht gemappt (Import trotzdem möglich): {missingRequired.map(f => getLabel(f, f.name)).join(', ')}</div>}
        </div>
      )}

      <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn" onClick={onBack}>{t('back', 'Zurück')}</button>
        <button className="btn pri" onClick={onDryRun} disabled={dryRunning || mappedCount === 0 || idnoMissing}>
          {dryRunning
            ? <><span style={{ display: 'inline-block', width: 12, height: 12, border: '2px solid rgba(255,255,255,.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin .7s linear infinite', marginRight: 6 }} />{t('checking', 'Prüfe…')}</>
            : t('continueToDryRun')}
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {saveSuccessMsg && (
            <span style={{ fontSize: 12, color: '#166534', marginRight: 4 }}>
              ✓ {saveSuccessMsg}
            </span>
          )}
          {savedMappingName && !saveSuccessMsg && (
            <span style={{ fontSize: 12, color: 'var(--fg-3)', marginRight: 4, background: 'var(--panel-2)', padding: '3px 8px', borderRadius: 4 }}>
              {t('activeTemplate', 'Vorlage: {{name}}', { name: savedMappingName })}
            </span>
          )}
          <button className="btn gh" type="button" onClick={() => setShowLoadModal(true)}>
            {t('loadTemplateButton', 'Vorlage laden')}
          </button>
          {onProfileLoaded && (
            <>
              <button className="btn gh" type="button" onClick={() => profileRef.current?.click()}>
                {t('stepUpload:loadProfileButton')}
              </button>
              <input
                ref={profileRef}
                type="file"
                accept=".json"
                aria-label={t('stepUpload:loadProfileButton')}
                style={{ display: 'none' }}
                onChange={async e => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  setProfileErr(null)
                  let profile: ImportProfile
                  try {
                    profile = await readProfileFile(file)
                  } catch (err) {
                    setProfileErr(t(`stepUpload:${(err as Error).message}`))
                    return
                  }
                  onProfileLoaded(profile)
                }}
              />
            </>
          )}
          <button
            className="btn gh"
            type="button"
            onClick={() => setShowSaveModal(true)}
            disabled={Object.keys(mapping).length === 0}
          >
            {t('saveTemplateButton', 'Vorlage speichern')}
          </button>
          {profileErr && <span role="alert" style={{ fontSize: 12, color: '#dc2626' }}>{profileErr}</span>}
          {onProfileExport && Object.keys(mapping).length > 0 && (
            <button className="btn gh" type="button" onClick={onProfileExport}>
              {t('exportProfileButton', 'Profil exportieren')}
            </button>
          )}
        </div>
      </div>

      <SaveMappingModal
        isOpen={showSaveModal}
        onClose={() => setShowSaveModal(false)}
        recordType={recordType}
        subtype={subtype ?? null}
        mediaSelector={mediaSelector}
        mapping={mapping}
        savedMappingId={savedMappingId ?? null}
        savedMappingName={savedMappingName ?? null}
        onSaved={saved => {
          onMappingSaved?.(saved)
          setSaveSuccessMsg(t('templateSavedSuccess', 'Vorlage „{{name}}“ gespeichert.', { name: saved.name }))
          setTimeout(() => setSaveSuccessMsg(null), 4000)
        }}
      />
      <LoadMappingModal
        isOpen={showLoadModal}
        onClose={() => setShowLoadModal(false)}
        recordType={recordType}
        onSelect={saved => {
          onSavedMappingLoaded?.(saved)
          setSaveSuccessMsg(t('templateLoadedSuccess', 'Vorlage „{{name}}“ angewendet.', { name: saved.name }))
          setTimeout(() => setSaveSuccessMsg(null), 4000)
        }}
      />
    </>
  )
}
