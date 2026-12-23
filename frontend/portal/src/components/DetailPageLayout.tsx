// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { Fragment, type ReactNode, Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import type { FieldDefinition } from '../hooks/useFieldDefinitions'
import { useRelationTypeLabels } from '../hooks/useRelationTypeLabels'
import { usePortalConfig } from '../hooks/usePortalConfig'
import { externalHref, facetItems, renderFieldValue } from '../utils/renderFieldValue'
import { fieldDatePattern } from '../utils/dateFormat'
import { RelationFieldRow, type RelationEntry } from './RelationFieldRow'
import { AttachmentList } from './AttachmentField'
import { attachmentFiles } from '../utils/attachments'
import { api, recordView, type FacetKind, type UsageCounts, type VocabTerm } from '../api/client'
import { useI18n } from '../i18n'
import { dateBucketOf, matchRelationFacet, relationFacetHref, type RelationFacetConfig } from '../utils/facets'

/** Search-page link for one facet value of a field marked `is_facet`, scoped to the
 *  record's own type. Numeric fields use the range filter (exact value as both bounds);
 *  everything else uses the single-value metadata filter. */
export function facetHref(
  recordType: string,
  field: Pick<FieldDefinition, 'name' | 'field_type'>,
  raw: string,
  kind?: FacetKind,
  id?: string,
): string {
  // Hierarchical vocabulary facets filter by term id (incl. narrower terms),
  // date facets by the value's bucket (decade/century/year).
  const value = kind?.kind === 'tree' && id
    ? id
    : kind?.kind === 'date'
      ? dateBucketOf(raw, kind.granularity) ?? raw
      : raw
  const encoded = encodeURIComponent(value)
  const query = field.field_type === 'number'
    ? `range_${field.name}_from=${encoded}&range_${field.name}_to=${encoded}`
    : `meta_${field.name}=${encoded}`
  return `/search?type=${encodeURIComponent(recordType)}&${query}`
}

/** Pre-filtered search for one relation field entry: the field's own relation facet, else a
 *  relation facet of the record type covering the entry's relation type. */
export function relationFilterHref(
  recordType: string,
  field: Pick<FieldDefinition, 'name' | 'field_type' | 'is_facet' | 'settings'>,
  entry: RelationEntry,
  kind: FacetKind | undefined,
  relationFacets: Record<string, RelationFacetConfig[]> | undefined,
): string | undefined {
  if (field.is_facet && kind?.kind === 'relation') return facetHref(recordType, field, entry.id, kind)
  const targetType = field.settings?.target_type as string | undefined
  if (!targetType || !entry.relation_type) return undefined
  const facet = matchRelationFacet(relationFacets?.[recordType], targetType, entry.relation_type, 'outgoing')
  return facet ? relationFacetHref(recordType, facet, entry.id) : undefined
}

export function MetaRow({ label, value, href, items, children }: {
  label: ReactNode
  value?: ReactNode
  href?: string
  /** Extra content shown inside the row below the value (e.g. a map). */
  children?: ReactNode
  /** Renders each value as its own click-to-filter pill instead of plain text. */
  items?: { text: string; href: string }[]
}) {
  if (items) {
    if (items.length === 0) return null
    return (
      <div className="meta-row">
        <span className="key">{label}</span>
        <span className="val" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {items.map((item, i) => <Link key={i} className="tag tag-link" to={item.href}>{item.text}</Link>)}
        </span>
      </div>
    )
  }
  if (!value) return null
  return (
    <div className="meta-row">
      <span className="key">{label}</span>
      <span className="val">
        {href ? <a href={href} target="_blank" rel="noreferrer">{value}</a> : value}
        {children}
      </span>
    </div>
  )
}

type VocabularyTermRequest = { fieldName: string; termIds: string[] }

function useVocabularyLabels(
  recordType: string,
  fields: FieldDefinition[],
  metadata: Record<string, unknown>,
  locale: string,
): ReadonlyMap<string, string> {
  const requests = useMemo((): VocabularyTermRequest[] => {
    const idsByField = new Map<string, Set<string>>()
    for (const field of fields) {
      if (field.field_type !== 'vocab') continue
      const rawValue = metadata[field.name]
      const values = Array.isArray(rawValue) ? rawValue : [rawValue]
      for (const value of values) {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
        const id = (value as Record<string, unknown>).id
        if (typeof id !== 'string') continue
        const ids = idsByField.get(field.name) ?? new Set<string>()
        ids.add(id)
        idsByField.set(field.name, ids)
      }
    }
    return Array.from(idsByField, ([fieldName, termIds]) => ({
      fieldName,
      termIds: Array.from(termIds),
    }))
  }, [fields, metadata])
  const [terms, setTerms] = useState<ReadonlyMap<string, VocabTerm>>(() => new Map())

  useEffect(() => {
    let cancelled = false
    if (requests.length === 0) {
      setTerms(new Map())
      return () => { cancelled = true }
    }
    Promise.all(
      requests.map(({ fieldName, termIds }) =>
        api.portal.searchFieldTerms(recordType, fieldName, termIds).catch(() => [] as VocabTerm[])
      )
    ).then(results => {
      if (cancelled) return
      const nextTerms = new Map<string, VocabTerm>()
      for (const result of results) {
        for (const term of result) nextTerms.set(term.id, term)
      }
      setTerms(nextTerms)
    })
    return () => { cancelled = true }
  }, [recordType, requests])

  return useMemo(() => new Map(
    Array.from(terms, ([id, term]) => [
      id,
      term.label[locale] ?? term.label.de ?? term.label.en ?? term.term,
    ])
  ), [locale, terms])
}

function GeoNamesMaps({ value }: { value: unknown }) {
  const entries = Array.isArray(value) ? value : [value]
  const maps = entries.flatMap(entry => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return []
    const authority = entry as Record<string, unknown>
    const coordinates = authority.coordinates
    if (authority.source !== 'geonames' || typeof coordinates !== 'object' || coordinates === null) return []
    const { lat, lng } = coordinates as Record<string, unknown>
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)
      || Math.abs(lat) > 90 || Math.abs(lng) > 180) return []
    return [{ label: String(typeof authority.label === 'string' ? authority.label : authority.external_id), lat, lng }]
  })

  return maps.map((map, index) => <OsmEmbed key={`${map.label}-${index}`} {...map} />)
}

function OsmEmbed({ label, lat, lng }: { label: string; lat: number; lng: number }) {
  const bbox = `${lng - 0.05},${lat - 0.03},${lng + 0.05},${lat + 0.03}`
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat},${lng}`
  return (
    <details style={{ margin: '-6px 0 14px' }}>
      <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--fg-2)' }}>OpenStreetMap</summary>
      <iframe
        src={src}
        title={`OpenStreetMap: ${label}`}
        width="100%"
        height="240"
        style={{ border: '1px solid var(--border)', borderRadius: 6, display: 'block', marginTop: 6 }}
        loading="lazy"
      />
    </details>
  )
}

const GeoMap = lazy(() => import('./GeoMap'))

/** Map per geo field value {lat, lon, accuracy_m?}; invalid values are skipped. */
function GeoMaps({ value, label }: { value: unknown; label: string }) {
  const entries = Array.isArray(value) ? value : [value]
  return entries.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) return null
    const { lat, lon, accuracy_m: accuracy } = entry as Record<string, unknown>
    if (typeof lat !== 'number' || typeof lon !== 'number' || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
    return (
      <Suspense key={index} fallback={null}>
        <GeoMap lat={lat} lon={lon} accuracy={typeof accuracy === 'number' ? accuracy : undefined} label={label} />
      </Suspense>
    )
  })
}

/** Keeps fields without a subtype and those of the record's own subtype, so equally named
 *  fields of other subtypes (e.g. a relation on one subtype, a group on another) never mix. */
export function fieldsForSubtype(fieldDefs: FieldDefinition[], subtype: string | null | undefined): FieldDefinition[] {
  return fieldDefs.filter(f => !f.target_subtype || f.target_subtype === subtype)
}

/** Drops top-level fields the page already shows elsewhere (title/name in the H1, plus `hidden`).
 *  Group sub-fields keep their own names, so only top-level fields are filtered. */
export function withoutTitleFields(fieldDefs: FieldDefinition[], hidden: string[] = []): FieldDefinition[] {
  const skip = new Set(['title', 'name', ...hidden])
  return fieldDefs.filter(f => f.parent_id || !skip.has(f.name))
}

function fieldLabel(f: FieldDefinition, locale: string): string {
  return f.label?.[locale] ?? f.label?.de ?? f.label?.en ?? f.name
}

/** Public disclosure that a field's value was populated via the KI-Assistent.
 *  Only reaches the portal for fields that also passed public-metadata filtering
 *  (see backend public_metadata_service.filter_public_ai_provenance). */
function AiDisclosureNote({ model, at, locale }: { model: string; at: string; locale: string }) {
  const { t } = useI18n()
  return (
    <span
      title={t('ai.generatedTooltip', { model, date: new Date(at).toLocaleDateString(locale) })}
      style={{ fontSize: 10, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'var(--fg-3)', border: '1px solid var(--border)', borderRadius: 4, padding: '1px 5px', marginLeft: 6, cursor: 'help' }}
    >
      {t('ai.badge')}
    </span>
  )
}

/** Renders one sub-field value of a group entry: facet links for sub-fields marked
 *  `is_facet` (filtered as `<group>__<child>`), external links for url/authority/pid,
 *  formatted text otherwise. Returns null when the entry has no value for it. */
function GroupChildValue({ group, child, value, locale, recordType, vocabularyLabels }: { group: FieldDefinition; child: FieldDefinition; value: unknown; locale: string; recordType: string; vocabularyLabels: ReadonlyMap<string, string> }) {
  const facetKinds = usePortalConfig().facet_kinds
  if (child.is_facet) {
    const items = facetItems(value, locale, child.field_type, vocabularyLabels, fieldDatePattern(child, locale))
    if (items.length === 0) return null
    const facetField = { name: `${group.name}__${child.name}`, field_type: child.field_type }
    const kind = facetKinds?.[recordType]?.[facetField.name]
    return <>{items.map((item, i) => <Link key={i} className="tag tag-link" to={facetHref(recordType, facetField, item.raw, kind, item.id)} style={{ marginRight: 4 }}>{item.display}</Link>)}</>
  }
  if (child.field_type === 'richtext' && typeof value === 'string') return richText(value)
  if (child.field_type === 'file') return <AttachmentList files={attachmentFiles(value)} />
  return linkedValues(value, locale, child.field_type, vocabularyLabels, fieldDatePattern(child, locale))
}

/** Value(s) of a field as text, each url/pid/authority entry linked on its own.
 *  Returns null without any value. */
function linkedValues(value: unknown, locale: string, fieldType: string, vocabularyLabels: ReadonlyMap<string, string>, datePattern?: string): ReactNode {
  const isLinkType = fieldType === 'url' || fieldType === 'authority' || fieldType === 'pid'
  const entries = isLinkType && Array.isArray(value) ? value : [value]
  const nodes = entries.map((entry, i) => {
    const rendered = renderFieldValue(entry, locale, fieldType, vocabularyLabels, datePattern)
    if (!rendered) return null
    const href = externalHref(entry, fieldType)
    return <Fragment key={i}>{i > 0 && ', '}{href ? <a href={href} target="_blank" rel="noreferrer">{rendered}</a> : rendered}</Fragment>
  }).filter(Boolean)
  return nodes.length > 0 ? <>{nodes}</> : null
}

/** One line per group entry: "Sub-field: value · Sub-field: value"; a group with a
 *  single visible sub-field shows the value alone. Returns null without any value. */
function groupEntryLines(group: FieldDefinition, children: FieldDefinition[], value: unknown, locale: string, recordType: string, vocabularyLabels: ReadonlyMap<string, string>): ReactNode[] {
  if (children.length === 0) return []
  const entries = (Array.isArray(value) ? value : [value])
    .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && !Array.isArray(entry))
  return entries.flatMap((entry, index) => {
    const parts = children.flatMap(child => {
      const raw = entry[child.name]
      if (raw == null || raw === '' || (Array.isArray(raw) && raw.length === 0)) return []
      if (child.field_type !== 'boolean' && !renderFieldValue(raw, locale, child.field_type, vocabularyLabels, fieldDatePattern(child, locale))) return []
      return [{ child, node: <GroupChildValue group={group} child={child} value={raw} locale={locale} recordType={recordType} vocabularyLabels={vocabularyLabels} /> }]
    })
    if (parts.length === 0) return []
    return [
      <div key={index} className="group-entry">
        {parts.map(({ child, node }, i) => (
          <Fragment key={child.name}>
            {i > 0 && <span className="group-sep" aria-hidden="true"> · </span>}
            {children.length > 1 && <span className="group-key">{fieldLabel(child, locale)}: </span>}
            {group.settings?.emphasize_first_child === true && child === children[0] ? <strong>{node}</strong> : node}
          </Fragment>
        ))}
      </div>,
    ]
  })
}

/** Sidebar row for a group field, for pages that render their fields themselves. */
export function GroupMetaRow({ field, fieldDefs, value, locale, recordType }: { field: FieldDefinition; fieldDefs: FieldDefinition[]; value: unknown; locale: string; recordType: string }) {
  const children = fieldDefs.filter(f => f.parent_id === field.id && f.show_in_detail)
  const lines = groupEntryLines(field, children, value, locale, recordType, new Map())
  if (lines.length === 0) return null
  return (
    <div className="meta-row">
      <span className="key">{fieldLabel(field, locale)}</span>
      <span className="val">{lines}</span>
    </div>
  )
}

export function richText(value: string): ReactNode {
  return (
    <div className="prose" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse(value) as string) }} />
  )
}

/** A field placed in the main column: labeled block, markdown for richtext fields. */
function MainField({ field, value, locale, recordType, aiProvenance, resolveRelationType, vocabularyLabels, groupChildren }: { field: FieldDefinition; value: unknown; locale: string; recordType: string; aiProvenance?: { model: string; at: string }; resolveRelationType: (code: string) => string; vocabularyLabels: ReadonlyMap<string, string>; groupChildren: FieldDefinition[] }) {
  const { facet_kinds: facetKinds, relation_facets: relationFacets } = usePortalConfig()
  if (field.field_type === 'group') {
    const lines = groupEntryLines(field, groupChildren, value, locale, recordType, vocabularyLabels)
    if (lines.length === 0) return null
    return (
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-3)', marginBottom: 6 }}>
          {fieldLabel(field, locale)}
        </div>
        <div style={{ fontSize: 14, lineHeight: 1.65, color: 'var(--fg-2)' }}>{lines}</div>
      </div>
    )
  }
  if (field.field_type === 'relation') {
    return (
      <RelationFieldRow
        label={fieldLabel(field, locale)}
        value={value}
        targetType={field.settings?.target_type as string | undefined}
        inheritedFields={(field.settings?.inherited_fields as string[] | undefined) ?? []}
        showPlaceMap={Boolean(field.settings?.show_place_map)}
        locale={locale}
        resolveRelationType={resolveRelationType}
        filterHref={entry => relationFilterHref(recordType, field, entry, facetKinds?.[recordType]?.[field.name], relationFacets)}
      />
    )
  }
  if (field.field_type === 'file') {
    const files = attachmentFiles(value)
    if (files.length === 0) return null
    return (
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-3)', marginBottom: 6 }}>
          {fieldLabel(field, locale)}
        </div>
        <AttachmentList files={files} />
      </div>
    )
  }
  if (field.is_facet) {
    const items = facetItems(value, locale, field.field_type, vocabularyLabels, fieldDatePattern(field, locale))
    if (items.length === 0) return null
    const kind = facetKinds?.[recordType]?.[field.name]
    return (
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-3)', marginBottom: 6 }}>
          {fieldLabel(field, locale)}
          {aiProvenance && <AiDisclosureNote {...aiProvenance} locale={locale} />}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {items.map((item, i) => <Link key={i} className="tag tag-link" to={facetHref(recordType, field, item.raw, kind, item.id)}>{item.display}</Link>)}
        </div>
      </div>
    )
  }
  const rendered = renderFieldValue(value, locale, field.field_type, vocabularyLabels, fieldDatePattern(field, locale))
  if (!rendered) return null
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--fg-3)', marginBottom: 6 }}>
        {fieldLabel(field, locale)}
        {aiProvenance && <AiDisclosureNote {...aiProvenance} locale={locale} />}
      </div>
      {field.field_type === 'richtext' ? richText(rendered) : (
        <div style={{ fontSize: 14, lineHeight: 1.65, color: 'var(--fg-2)' }}>
          {linkedValues(value, locale, field.field_type, vocabularyLabels, fieldDatePattern(field, locale))}
        </div>
      )}
      {field.field_type === 'authority' && <GeoNamesMaps value={value} />}
      {field.field_type === 'geo' && <GeoMaps value={value} label={fieldLabel(field, locale)} />}
    </div>
  )
}

/** A field placed in the sidebar: compact key/value row. */
function SidebarField({ field, value, locale, recordType, aiProvenance, resolveRelationType, vocabularyLabels, groupChildren }: { field: FieldDefinition; value: unknown; locale: string; recordType: string; aiProvenance?: { model: string; at: string }; resolveRelationType: (code: string) => string; vocabularyLabels: ReadonlyMap<string, string>; groupChildren: FieldDefinition[] }) {
  const { facet_kinds: facetKinds, relation_facets: relationFacets } = usePortalConfig()
  if (field.field_type === 'group') {
    const lines = groupEntryLines(field, groupChildren, value, locale, recordType, vocabularyLabels)
    if (lines.length === 0) return null
    return (
      <div className="meta-row">
        <span className="key">{fieldLabel(field, locale)}</span>
        <span className="val">{lines}</span>
      </div>
    )
  }
  if (field.field_type === 'relation') {
    return (
      <RelationFieldRow
        label={fieldLabel(field, locale)}
        value={value}
        targetType={field.settings?.target_type as string | undefined}
        inheritedFields={(field.settings?.inherited_fields as string[] | undefined) ?? []}
        showPlaceMap={Boolean(field.settings?.show_place_map)}
        locale={locale}
        resolveRelationType={resolveRelationType}
        filterHref={entry => relationFilterHref(recordType, field, entry, facetKinds?.[recordType]?.[field.name], relationFacets)}
      />
    )
  }
  if (field.field_type === 'file') {
    const files = attachmentFiles(value)
    if (files.length === 0) return null
    return (
      <div className="meta-row">
        <span className="key">{fieldLabel(field, locale)}</span>
        <div className="val"><AttachmentList files={files} /></div>
      </div>
    )
  }
  const label = <>{fieldLabel(field, locale)}{aiProvenance && <AiDisclosureNote {...aiProvenance} locale={locale} />}</>
  if (field.is_facet) {
    const items = facetItems(value, locale, field.field_type, vocabularyLabels, fieldDatePattern(field, locale))
    const kind = facetKinds?.[recordType]?.[field.name]
    return <MetaRow label={label} items={items.map(item => ({ text: item.display, href: facetHref(recordType, field, item.raw, kind, item.id) }))} />
  }
  const content = linkedValues(value, locale, field.field_type, vocabularyLabels, fieldDatePattern(field, locale))
  return content ? <>
    <MetaRow label={label} value={content}>
      {field.field_type === 'geo' && <GeoMaps value={value} label={fieldLabel(field, locale)} />}
    </MetaRow>
    {field.field_type === 'authority' && <GeoNamesMaps value={value} />}
  </> : null
}

/**
 * Counts the detail page view once per record and shows the counts as sidebar
 * rows when the portal displays them. Renders nothing otherwise or on error —
 * the page never depends on the statistics.
 */
export function UsageStats({ recordType, recordId }: { recordType: string; recordId: string }) {
  const { t, locale } = useI18n()
  const [counts, setCounts] = useState<UsageCounts | null>(null)

  useEffect(() => {
    let active = true
    setCounts(null)
    void recordView(recordType, recordId).then(result => { if (active) setCounts(result) })
    return () => { active = false }
  }, [recordType, recordId])

  if (!counts) return null
  return (
    <>
      <MetaRow label={t('usage.views')} value={counts.views.toLocaleString(locale)} />
      {counts.downloads !== null && (
        <MetaRow label={t('usage.downloads')} value={counts.downloads.toLocaleString(locale)} />
      )}
    </>
  )
}

interface DetailPageLayoutProps {
  /** Media/viewer area (IIIF viewer, map, image grid, or null) — rendered above the description. */
  media?: ReactNode
  fieldDefs: FieldDefinition[]
  metadata: Record<string, unknown>
  /** Field-path -> KI-Assistent disclosure info, already filtered to public fields server-side. */
  aiProvenance?: Record<string, { model: string; at: string }>
  locale: string
  /** The record's own type, used to scope facet-click filter links to matching records. */
  recordType: string
  sidebarPosition: 'left' | 'right'
  metaRowLayout?: 'stacked' | 'inline'
  /** Extra content rendered in the main column, after generic main fields and before relations (e.g. keyword tags, linked-objects grid). */
  mainExtra?: ReactNode
  /** Extra content rendered in the sidebar, before generic sidebar fields (e.g. inventory number). */
  sidebarBefore?: ReactNode
  /** Extra content rendered in the sidebar, after generic sidebar fields (e.g. type label, coordinates). */
  sidebarExtra?: ReactNode
  relations?: ReactNode
  /** Record id: counts the page view and shows view/download counts when the portal enables them. */
  recordId?: string
}

/**
 * Renders a portal record's detail page body (media + description + fields + relations,
 * with a metadata sidebar) from field_definitions' detail_slot/detail_role, so schema
 * admins control layout instead of it being hardcoded per record type.
 */
export function DetailPageLayout({
  media, fieldDefs, metadata, aiProvenance, locale, recordType, sidebarPosition, metaRowLayout, mainExtra, sidebarBefore, sidebarExtra, relations, recordId,
}: DetailPageLayoutProps) {
  const { meta_label_uppercase } = usePortalConfig()
  const vocabularyLabels = useVocabularyLabels(recordType, fieldDefs, metadata, locale)
  const resolveRelationType = useRelationTypeLabels(locale)
  // Sub-fields of groups are rendered inside their group, never as top-level fields.
  const groupChildren = useMemo(() => {
    const byParent = new Map<string, FieldDefinition[]>()
    for (const f of fieldDefs) {
      if (!f.parent_id || !f.show_in_detail) continue
      byParent.set(f.parent_id, [...(byParent.get(f.parent_id) ?? []), f])
    }
    return byParent
  }, [fieldDefs])
  const detailFields = fieldDefs.filter(f => f.show_in_detail && !f.parent_id)
  const descriptionField = detailFields.find(f => f.detail_role === 'description')
  const description = descriptionField
    ? renderFieldValue(metadata[descriptionField.name], locale, descriptionField.field_type, vocabularyLabels, fieldDatePattern(descriptionField, locale))
    : null
  const otherFields = detailFields.filter(f => f !== descriptionField)
  const mainFields = otherFields.filter(f => f.detail_slot === 'main')
  const sidebarFields = otherFields.filter(f => f.detail_slot !== 'main')
  // MainField can render nothing (empty facet, no value, no relation entries) even for a
  // configured field — resolve actual output up front so "is there main content" reflects
  // what's really on screen, not how many fields happen to be configured for the slot.
  const mainFieldNodes = mainFields
    .map(f => ({
      key: f.name,
      node: MainField({
        field: f,
        value: metadata[f.name],
        locale,
        recordType,
        aiProvenance: aiProvenance?.[f.name],
        resolveRelationType,
        vocabularyLabels,
        groupChildren: groupChildren.get(f.id) ?? [],
      }),
    }))

  const sidebar = (
    <aside className={`detail-meta${metaRowLayout === 'inline' ? ' detail-meta--inline' : ''}`}>
      {sidebarBefore}
      {sidebarFields.map(f => <SidebarField key={f.name} field={f} value={metadata[f.name]} locale={locale} recordType={recordType} aiProvenance={aiProvenance?.[f.name]} resolveRelationType={resolveRelationType} vocabularyLabels={vocabularyLabels} groupChildren={groupChildren.get(f.id) ?? []} />)}
      {recordId && <UsageStats recordType={recordType} recordId={recordId} />}
      {sidebarExtra}
    </aside>
  )

  // Media, description, extra content and relations are all optional per record type/record —
  // a metadata-only record (no media, nothing in the main slot, no relations) shouldn't leave
  // a wide empty column next to a narrow sidebar. Callers pass falsy (not an always-truthy
  // wrapper element) for mainExtra/relations when there's nothing to render, so this is reliable.
  const hasMainContent = Boolean(media) || Boolean(description) || mainFieldNodes.length > 0 || Boolean(mainExtra) || Boolean(relations)
  if (!hasMainContent) {
    return <div className="detail-layout detail-layout--metadata-only">{sidebar}</div>
  }

  return (
    <div className={`detail-layout${sidebarPosition === 'left' ? ' detail-layout--sidebar-left' : ''}${media ? '' : ' detail-layout--no-media'}${meta_label_uppercase ? ' detail-layout--caps' : ''}`}>
      <div className="detail-main">
        {media}
        {description && (descriptionField!.field_type === 'richtext' ? richText(description) : (
          <div style={{ marginTop: media ? 20 : 0, fontSize: 14, lineHeight: 1.65, color: 'var(--fg-2)' }}>{description}</div>
        ))}
        {mainFieldNodes.map(({ key, node }) => <Fragment key={key}>{node}</Fragment>)}
        {mainExtra}
        {relations && (
          <div style={{ marginTop: (media || description || mainFieldNodes.length > 0 || mainExtra) ? 24 : 0 }}>
            {relations}
          </div>
        )}
      </div>
      {sidebar}
    </div>
  )
}
