// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import type { UploadResult, DryRunResult, TaskStatus, MappingEntry, XmlElementLevel, XmlSelector } from '../../../api/client'

export interface ImportProfile {
  version: 1
  record_type: string
  mediaSelector?: string | null
  idnoStrategy: string
  upsertStrategy: string
  autoPublish: boolean
  mapping: Record<string, MappingEntry>
  field_definitions: Record<string, {
    name: string
    field_type: string
    label: Record<string, string>
    is_required: boolean
    is_repeatable: boolean
    settings: Record<string, unknown>
  }>
}

export interface ProfileApplyResult {
  appliedMapping: Record<string, MappingEntry>
  mediaSelector: string | null
  newPendingFields: PendingField[]
  missedSelectors: string[]
  missingFieldNames: string[]
}

export type VocabMode = 'extend' | 'match_only'

/** How plain text in a relation field finds (or creates) the linked record. */
export interface RelationOption {
  lookup: 'idno' | 'label'
  on_missing: 'error' | 'create'
}
export const DEFAULT_RELATION_OPTION: RelationOption = { lookup: 'idno', on_missing: 'error' }

export interface PendingField {
  csvColumn: string
  name: string
  field_type: string
  label_de: string
  label_en: string
  is_repeatable: boolean
}

// ── Wizard state (managed by reducer) ─────────────────────────────────────────

export interface ImporterState {
  step: number
  recordType: string
  subtype: string | null
  // Upload
  uploading: boolean
  uploadErr: string | null
  uploaded: UploadResult | null
  // XML-specific upload state (step 0.5 between Upload and Mapping)
  sourceType: 'csv' | 'excel' | 'xml' | 'marc' | 'pica' | 'allegro' | null
  xmlUploadId: string | null
  xmlElementLevels: XmlElementLevel[] | null
  xmlSelectorsLoading: boolean
  xmlSelectors: XmlSelector[] | null
  // Mapping
  mapping: Record<string, MappingEntry>
  mappingId: string | null
  savedMappingName: string | null
  mediaSelector: string | null
  idnoStrategy: string
  idnoColumn: string | null
  upsertStrategy: string
  autoPublish: boolean
  pendingFields: PendingField[]
  /** Strict vocab field name → how unknown values are handled (default 'extend') */
  vocabModes: Record<string, VocabMode>
  /** Relation field name → lookup and missing-target handling (default: by ID no., error) */
  relationOptions: Record<string, RelationOption>
  // Dry run
  dryResult: DryRunResult | null
  dryRunning: boolean
  // Import
  taskId: string | null
  taskStatus: TaskStatus | null
  // Restore hint: rows were stripped from localStorage, user must re-upload
  needsReupload: boolean
}

export type ImporterAction =
  | { type: 'SET_RECORD_TYPE'; payload: string }
  | { type: 'SET_SUBTYPE'; payload: string | null }
  | { type: 'UPLOAD_STARTED' }
  | { type: 'UPLOADED'; payload: UploadResult }
  | { type: 'UPLOAD_ERROR'; payload: string }
  // XML two-step upload
  | { type: 'XML_UPLOAD_DONE'; payload: { uploadId: string; elementLevels: XmlElementLevel[] } }
  | { type: 'XML_SELECTORS_LOADING' }
  | { type: 'XML_RECORD_XPATH_SET'; payload: { uploaded: UploadResult; selectors: XmlSelector[] } }
  | { type: 'MAPPING_CHANGED'; payload: Record<string, MappingEntry> }
  | { type: 'MEDIA_SELECTOR_CHANGED'; payload: string | null }
  | { type: 'IDNO_STRATEGY_CHANGED'; payload: { strategy: string; column: string | null } }
  | { type: 'OPTIONS_CHANGED'; payload: Partial<Pick<ImporterState, 'upsertStrategy' | 'autoPublish'>> }
  | { type: 'PENDING_FIELDS_CHANGED'; payload: PendingField[] }
  | { type: 'VOCAB_MODE_CHANGED'; payload: { field: string; mode: VocabMode } }
  | { type: 'RELATION_OPTION_CHANGED'; payload: { field: string; option: RelationOption } }
  | { type: 'DRY_RUN_STARTED' }
  | { type: 'DRY_RUN_OK'; payload: DryRunResult }
  | { type: 'IMPORT_STARTED'; payload: string }
  | { type: 'TASK_STATUS_UPDATED'; payload: TaskStatus }
  | { type: 'STEP_SET'; payload: number }
  | { type: 'PROFILE_APPLIED'; payload: {
      mapping: Record<string, MappingEntry>
      mediaSelector: string | null
      pendingFields: PendingField[]
      upsertStrategy: string
      autoPublish: boolean
      idnoStrategy: string
    }}
  | { type: 'SAVED_MAPPING_APPLIED'; payload: {
      mapping: Record<string, MappingEntry>
      mediaSelector: string | null
      mappingId: string
      savedMappingName: string
      subtype?: string | null
    }}
  | { type: 'MAPPING_SAVED'; payload: { mappingId: string; savedMappingName: string } }
  | { type: 'RESET' }

// ── localStorage ───────────────────────────────────────────────────────────────

export type PersistedImporterState = Pick<
  ImporterState,
  'step' | 'recordType' | 'subtype' | 'mapping' | 'mappingId' | 'savedMappingName' | 'idnoStrategy' | 'idnoColumn'
  | 'mediaSelector' | 'upsertStrategy' | 'autoPublish' | 'uploaded' | 'dryResult' | 'taskId' | 'pendingFields' | 'vocabModes' | 'relationOptions'
>
export const RECORD_TYPES = [
  { id: 'object',     label: 'Objects' },
  { id: 'entity',     label: 'Entities' },
  { id: 'place',      label: 'Places' },
  { id: 'occurrence', label: 'Occurrences' },
] as const

export const UPSERT_STRATEGIES = [
  { id: 'skip',    label: 'Skip existing (only create new)' },
  { id: 'merge',   label: 'Merge (add new fields)' },
  { id: 'replace', label: 'Replace (overwrite completely)' },
] as const

export const FIELD_TYPE_OPTIONS = [
  { id: 'text',     label: 'Text' },
  { id: 'number',   label: 'Number' },
  { id: 'date',     label: 'Date' },
  { id: 'boolean',  label: 'Boolean' },
  { id: 'vocab',    label: 'Vocabulary' },
  { id: 'relation', label: 'Relation' },
  { id: 'url',      label: 'URL' },
  { id: 'richtext', label: 'Rich text' },
  { id: 'vocab_free', label: 'Free vocabulary' },
  { id: 'geo',      label: 'Geo (lat, lon)' },
] as const

// Steps 0=Upload, 1=Mapping (CSV/Excel) or XmlRecordSelector (XML), 2=Mapping (XML only), 3=DryRun, 4=Import
// For CSV/Excel the wizard has 4 steps; XML adds one extra step between Upload and Mapping
export const STEPS = ['Upload', 'Mapping', 'Dry run', 'Import'] as const
export const STEPS_XML = ['Upload', 'Element', 'Mapping', 'Dry run', 'Import'] as const

export { IMPORTER_STATE_KEY } from '../../../types'
