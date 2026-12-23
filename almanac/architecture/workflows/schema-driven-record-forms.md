---
title: "Schema Driven Record Forms"
summary: "Admin record forms use one schema-driven React workflow for full editing and draft quick creation across objects, entities, places, occurrences, collections, and procedures."
topics: [architecture, workflows, frontend, records, schema]
sources:
  - id: screen-form
    type: file
    path: frontend/admin/src/components/screens/ScreenForm.tsx
  - id: schema-service
    type: file
    path: backend/src/katalon/services/schema_service.py
  - id: authority-input
    type: file
    path: frontend/admin/src/components/AuthorityInput.tsx
  - id: screen-list
    type: file
    path: frontend/admin/src/components/screens/ScreenList.tsx
  - id: admin-client
    type: file
    path: frontend/admin/src/api/client.ts
  - id: objects-api
    type: file
    path: backend/src/katalon/api/v1/objects.py
  - id: entities-api
    type: file
    path: backend/src/katalon/api/v1/entities.py
  - id: procedures-api
    type: file
    path: backend/src/katalon/api/v1/procedures.py
  - id: schema-screen
    type: file
    path: frontend/admin/src/components/screens/ScreenSchema.tsx
  - id: pid-service
    type: file
    path: backend/src/katalon/services/pid_service.py
  - id: admin-config-api
    type: file
    path: backend/src/katalon/api/v1/admin_config.py
  - id: form-variants-api
    type: file
    path: backend/src/katalon/api/v1/form_variants.py
  - id: form-variants-models
    type: file
    path: backend/src/katalon/core/models.py
  - id: form-variants-screen
    type: file
    path: frontend/admin/src/components/screens/ScreenFormVariants.tsx
  - id: form-variants-lib
    type: file
    path: frontend/admin/src/lib/formVariants.ts
  - id: form-variants-tests
    type: file
    path: backend/tests/test_form_variants_validation.py
  - id: form-sections-api
    type: file
    path: backend/src/katalon/api/v1/form_sections.py
  - id: relations-api
    type: file
    path: backend/src/katalon/api/v1/relations.py
  - id: changelog
    type: file
    path: CHANGELOG.md
  - id: translatable-input
    type: file
    path: frontend/admin/src/components/ui/TranslatableInput.tsx
  - id: portal-detail-layout
    type: file
    path: frontend/portal/src/components/DetailPageLayout.tsx
  - id: rich-text-editor
    type: file
    path: frontend/admin/src/components/ui/RichTextEditor.tsx
  - id: batch-edit-modal
    type: file
    path: frontend/admin/src/components/screens/BatchEditModal.tsx
---

Schema-driven record forms are the admin workflow that turns Katalon's configurable metadata model into editable screens. One `ScreenForm` component handles objects, entities, places, occurrences, collections, and procedures by selecting the correct API module, loading the record and field definitions, rendering inputs from `field_type`, validating the local draft, then saving a payload that combines record scalars with `metadata_` [@screen-form] [@admin-client]. The backend repeats the same contract for each record type: prepare metadata through schema rules, validate required fields unless the status is `draft`, synchronize schema relation fields, log the change, and update the search index [@objects-api] [@entities-api] [@procedures-api].

## List-To-Form Flow

The list screen chooses an API module from `recordType`, loads records with pagination, status filters, search, and procedure-specific filters, and opens the form with the selected id [@screen-list]. List columns are also schema-driven: `ScreenList` fetches `schema.list(recordType)`, keeps fields marked `show_in_list`, sorts them by `sort_order`, and reads display values from each record's metadata [@screen-list]. For collections, the unfiltered "Alle" browse view replaces flat pagination with a depth-first hierarchy: it fetches every collection in one request, orders records by `parent_id` with alphabetical siblings, and indents child rows under their parent with a `└` marker; any active search, subtype filter, status tab, or column sort falls back to the ordinary flat paginated list because a filtered result set can no longer guarantee every ancestor is present [@screen-list].

`ScreenForm` uses the same `recordType` to choose its endpoint wrapper and to enable type-specific scalars: object collection assignment (a `member_of` relation to a Collection, created/updated/deleted alongside the save) and media, place coordinates (edited through the shared `GeoInput` with interactive Leaflet map picker and Nominatim place search), procedure dates and reference number, a Collection's own optional `parent_id` (rendered as a select of other collections, excluding the record itself, for archival hierarchies), and subtype fields for the supported record types [@screen-form]. On new forms it asks the ID-number endpoint for the next id, loads subtypes when needed, and loads schema definitions for the current record type and subtype [@screen-form].

## Date Fields

Stored date values use ISO astronomical years (`-0042` is 43 BCE, `0000` is 1 BCE); API, import, and exports carry that form. The admin `DateInput` and list columns show the same human form as the portal (`43 v. Chr.`, `ca. 1900`, `vor 1800`). `parseDateText` converts typed text, where a leading minus counts BCE years the way people do (`-43` = 43 BCE); it applies to user input only, while `normalizeDateInput` and `isValidDateInput` work on stored values (`frontend/admin/src/lib/dateInput.ts`).

`parseDateText` accepts day-first numeric dates (`26.11.1980`, `26/11/1980`, `26-11-1980`), year-first dates (`1980/11/26`, `1980.11.26`, `1980-1-5`) and months (`11.1980`, `11/1980`). A single `/` still separates a range unless it sits inside such a date; ranges also split at `–`, ` - `, `bis` and `to`. Two-digit years stay unparsed and fail validation.

Display uses `formatDateValue` from `dateFormat.ts`, kept as identical copies in `frontend/admin/src/lib/` and `frontend/portal/src/utils/` with the same tests. A field's optional `settings.date_format` holds a Unicode/LDML pattern (`d dd M MM MMM MMMM y yy yyyy E EEE EEEE`, `'literal'`) per language (`{"de": "d. MMMM yyyy", "en": "MMMM d, yyyy"}`) or one string for all; `fieldDatePattern` picks the display language and otherwise the first pattern set. Without a pattern dates stay ISO. Month and weekday names come from `Intl.DateTimeFormat` in the display language. Tokens whose component the value lacks are dropped with their separators, so one pattern serves day, month and year values. Qualifiers, ranges and the BCE label wrap the formatted text. The token table (`TOKENS`) maps each token to the component it needs; a future date-time field adds time components there. The pattern applies to the portal detail views, subtitles, relation rows and facet tags, to the admin list, and as a preview below `DateInput`; the input itself keeps the parseable form. The backend accepts `date_format` only on date fields, as a string or a language map of strings, each at most 100 characters (`schema_admin._validate_field_settings`).

## Dynamic Metadata Inputs

Field definitions control both default values and rendered controls. The form applies `settings.default_value` on new records, reloads subtype-specific definitions when a new record's subtype changes, and renders specialized controls for vocabularies, free vocabulary text, authority links, schema relation fields, groups, read-only PID fields, URL fields (a `type="url"` input plus an optional link title), booleans, numbers (compact input with `maxWidth: 200px`, locale-aware placeholder hint, and numeric sanitization on save), dates, and text [@screen-form].

PID fields are system-managed in the form: values are displayed read-only as resolver links (URN via nbn-resolving.org, ARK via n2t.net), with a mint button whose label follows the field's `pid_provider` (`URN reservieren` for `dnb_urn`, `ARK vergeben` for `ark`) while the field is empty; manual entry is impossible in the UI and stripped server-side by `prepare_metadata` [@screen-form] [@pid-service]. The schema UI offers the PID field type only when `/v1/admin/config` reports at least one completely configured provider through `pid_providers`; existing PID fields stay readable if a provider is later disabled [@schema-screen] [@admin-config-api] [@pid-service]. PIDs are either minted through that button or automatically when the record is published (see [Record CRUD And Publishing](record-crud-and-publishing)). `url` fields are the counterpart for resources that already carry an external identifier or link: they store `{value, label}` and remain manually editable.

Repeatable fields are represented as arrays in local state, while group fields are arrays of child-field objects [@screen-form]. For field types whose add action is owned directly by the form, `settings.max_count` disables the add button once the local array reaches the configured limit; backend validation still enforces the same limit through the schema service, including for field paths without a client-side limit control [@screen-form] [@schema-service]. Vocabulary and relation fields call their own lookup endpoints through the admin API client; vocabulary suggestions retain parent-before-child ordering and indentation when the returned terms have `parent_id` links, while relation-field inputs use search results and relation-type vocabularies when configured [@screen-form] [@admin-client].

Vocabulary inputs (`VocabInput`, `VocabFreeInput`) offer two modes in the same dropdown: text search and a hierarchy browser. The browser renders the nested tree from `GET /v1/vocabularies/{id}/tree` with expand/collapse per level; the whole tree is loaded once when the mode is first opened, so very large vocabularies are the known scaling limit. A tree icon button next to the input opens the dropdown directly in browser mode, a tab bar switches between modes, and typing in the input returns to search mode. The selected value keeps showing its ancestor breadcrumb from `GET /v1/vocabularies/{id}/terms/{term_id}/ancestors` [@screen-form] [@admin-client].

`richtext` is a distinct `field_type` with a WYSIWYG editor: both translated richtext fields (via `TranslatableInput`) and non-translated richtext fields (via `ScreenForm`) render the shared `RichTextEditor` component, a Tiptap instance (`StarterKit` + `Link`) with a minimal toolbar (bold, italic, H2/H3, bullet/ordered list, link) [@screen-form] [@translatable-input] [@rich-text-editor]. The editor reads and writes Markdown strings through the `tiptap-markdown` extension, preserving the storage format the public portal already expects: portal rendering is unchanged — it still parses saved strings with `marked.parse` and sanitizes the generated HTML with `DOMPurify.sanitize` before rendering [@portal-detail-layout]. Batch editing (`BatchEditModal`) still edits richtext fields as plain single-line text, since bulk value-setting has no WYSIWYG need [@batch-edit-modal].

The component also handles object media after a record has an id. It loads existing media, uploads a selected or dropped file, patches rights and media type data, marks a primary image, deletes media, and polls until pending uploads finish processing [@screen-form] [@admin-client].

## Form Variants (#275)

Admins can configure multiple named form variants per record type and optional subtype (Konfiguration → Formularvarianten, `ScreenFormVariants`) [@form-variants-screen]. A variant is a `FormVariant` row (`target_type`, optional `target_subtype`, `name`, `label`, an ordered `field_names` array referencing existing `field_definitions.name` values, `is_default_global`, `sort_order`) — it never copies field definitions or introduces a second metadata store; records keep saving to the same `metadata_` JSONB regardless of which variant was active [@form-variants-models] [@changelog]. `FormVariantRoleDefault` rows map `(target_type, target_subtype, role)` to one variant, enforced unique at the database level so setting a new role default for a scope automatically supersedes the previous one [@form-variants-api] [@form-variants-models].

`ScreenForm` fetches available variants alongside field definitions for the active `recordType`/subtype and resolves which one is active through a priority chain, implemented as the pure function `resolveActiveVariant` [@form-variants-lib]: an optional context-override prop (`variantHint`, exposed as a hook for future workflow/quick-add callers but not yet wired to any caller) beats the current user's role-based default, which beats a variant flagged as the global default for that scope. If none match, the form falls back to the full schema — identical to pre-#275 behavior. A `Formularansicht` select above the form cards lets the user switch variants manually for the current view; the active variant filters and reorders the already-loaded `FieldDefinition[]` by `field_names`, so group parent/child rendering is unaffected as long as the group's own name is included [@screen-form]. This manual switch is session-only — it is not persisted, so the next record opened (or the same record reloaded) always re-resolves from the role/global default. An earlier version remembered the last manual choice per record type/subtype in `localStorage` and let it permanently override role/global defaults; this was removed because it made newly configured defaults silently appear not to work for whichever admin had once clicked "Vollständig" in their browser. Per-user remembered preferences may return later as an explicit user-setting, separate from the admin-configured defaults.

Form variants must include every required field path that could block saving. The backend validates create and update requests by loading active top-level field definitions (`parent_id IS NULL`), rejecting unknown `field_names`, rejecting omitted required top-level fields, and treating a group as required when any active child field under that group is required [@form-variants-api] [@form-variants-tests]. The admin variant editor mirrors that invariant by preselecting required fields and groups for new variants and disabling their checkboxes with a "Pflicht" marker [@form-variants-screen]. This keeps `validate_metadata` from requiring a field or group child that the selected variant has hidden from the editor [@schema-service].

## Form Sections (#250)

Form sections are a separate presentation layer from form variants. An admin creates named, ordered sections for a record type and optional subtype in `Schema → Formularlayout` and assigns existing top-level field names to them. A variant first filters visible fields; sections then partition that result into tabs within the metadata card. Record data such as ID, status, and subtype stays in its own card. An object's optional collection membership is edited in a separate sidebar card, shown only when collections exist. Fields without an assignment stay in the automatic “General” tab, which is rendered before configured section tabs when it is present, so adding sections never hides existing metadata or pushes unassigned fields behind custom groups [@screen-form] [@form-sections-api]. Saving still validates all fields; tabs display an error count and the form activates the first affected tab. Relations, media, audit, and other non-schema panels remain outside this layout layer.

## Embedded Field Behaviors

Current forms render group sub-fields, relation fields, authority fields, and AI settings [@screen-form]. Each group instance is a compact card: the remove button sits in its top-right corner, and the sub-fields flow in a responsive grid (`repeat(auto-fit, minmax(200px, 1fr))`), so short values such as length and width share a row and narrow screens fall back to one column. `richtext` sub-fields span the full row and use the same `RichTextEditor` as top-level richtext fields; the portal renders them as sanitized Markdown inside the group entry [@screen-form] [@portal-detail-layout]. Authority reaches group child fields through the shared keyboard-accessible `AuthorityInput` [@schema-screen] [@screen-form] [@authority-input]. Eligible group child fields can also carry the existing `ai_config`: each rendered group instance gets its own AI action, sends that instance and its index as context, and opens an editable proposal dialog before replacing a non-empty value; accepted suggestions still write only to local form state [@schema-screen] [@screen-form]. The backend provider call, usage logging, token limits, and image-size handling are covered in [AI Field Completion](ai-field-completion).

Schema relation inputs use the shared relation picker for top-level, repeatable, and group sub-fields. The field definition fixes the target record type and can also set `target_subtype`; the picker applies that subtype to search and to inline creation [@screen-form] [@admin-client]. Available records are displayed immediately upon focus without requiring a minimum query length, with search operating as a live filter over the dataset. When a relation-type vocabulary is configured, the picker asks the vocabulary API for terms allowed for the current source record type and the field's target type before rendering the relation-type select [@screen-form] [@admin-client]. Choosing an existing record or creating a new one writes `{id, label, relation_type}` only to the source form's local metadata. If the user typed search text before opening quick creation, `RelationInput` passes that trimmed query into `QuickCreateDialog`; the nested form uses it to prefill the first text field whose name matches the same title precedence used by `extractTitle` (`label`, `title`, `titel`, `name`, `display_name`, `place_name`, `bezeichnung`) [@screen-form]. The backend mirrors saved schema relation metadata into the relation table when that source record is later saved; immediate writes through the generic relation API separately validate relation-type applicability and reject disallowed pairs with HTTP 422 [@screen-form] [@relations-api].

## Draft Quick Creation (#277)

The relation picker can create any of the six record types in a native modal dialog without unmounting the source form. The dialog renders `ScreenForm` in quick-create mode, so it retains the target type's scalar fields, schema fields, subtype selector, and active form variant. It always creates a `draft`; status controls, media, audit history, snapshots, relation panels, and nested quick creation are omitted [@screen-form].

A configured `target_subtype` is preselected and locked. Otherwise the form selects the default subtype when one exists and leaves the subtype selector available. Procedure quick creation uses the configured Procedure subtypes, including the six protected system subtypes and locally configured types [@screen-form]. The dialog keeps its own dirty state for discard confirmation, and closing it restores focus without changing the source form [@screen-form].

## Validation And Save

Validation runs before each save. Ordinary draft forms treat missing `idno` and required metadata as warnings, while non-draft statuses treat them as errors. Subtypes remain optional unless a quick-create relation has locked a `target_subtype`; that structural constraint is still validated [@screen-form]. The form also validates date, number, text regex, repeatable values, and required group children on the client [@screen-form].

The save payload always sends `status` and `metadata_`, then adds the scalars relevant to the active record type [@screen-form]. New records call `create`; existing records call `update` with the loaded `version`, which the API client sends as `If-Match` [@screen-form] [@admin-client]. The backend object, entity, and procedure endpoints then prepare and validate metadata, increment `version` on updates, synchronize schema relations, write audit entries, and re-index records [@objects-api] [@entities-api] [@procedures-api].

If the backend reports an optimistic-locking conflict, the form fetches the current server record and performs a metadata-only three-way merge using loaded base values, server values, and the user's current values [@screen-form]. Fields changed only on one side are merged automatically; fields changed on both sides are shown in a conflict dialog and then committed with the server's newer version [@screen-form]. The reason this stays metadata-field scoped is recorded in [Optimistic Locking](../../decisions/workflows/optimistic-locking).

## Related Panels

Existing records load both incoming and outgoing generic relations, fetch display titles for related records, and let users add or remove relations from the form side panel [@screen-form]. Its add flow first chooses one of the six target types, then a relation type and target record. A newly created draft is linked immediately through the relation API; if linking fails, the picker keeps the draft selected and offers a retry [@screen-form] [@relations-api]. Procedure forms can add related objects, and object forms can add procedures through the same picker with the fixed relation type `concerns`; object-to-collection membership uses the same `relations` infrastructure with a dedicated `member_of` field on the object form instead of the generic picker [@screen-form].

For saved collection records, snapshots and audit history are part of the same editing surface. Procedure forms show audit history only: they do not load, create, or restore snapshots [@screen-form] [@admin-client]. Those persistence details are covered in [Audit And Snapshots](audit-and-snapshots).

When a procedure is moved to `completed`, the form saves ordinary procedure changes first and then calls the procedure completion endpoint. If linked objects exist and the procedure type has a suggested collection status, the user chooses whether completion should update those objects [@screen-form] [@procedures-api]. That makes procedure completion a workflow step rather than a plain status edit.
