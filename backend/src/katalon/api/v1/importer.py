# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""CSV, Excel, and XML importer API.

Supports the four primary inventory record types: 'object', 'entity', 'place', and 'occurrence'.
Hierarchical collections, procedure workflows, and internal storage locations are intentionally
excluded from this generic tabular/XML import pipeline.
"""

from __future__ import annotations

import json
import re
import uuid
from typing import Any, Literal, cast

from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from katalon.config import settings
from katalon.core.dependencies import DBDep, has_record_permission, require_feature, require_role
from katalon.core.models import FieldDefinition, ImportMapping, RecordSubtype, User
from katalon.core.schemas import (
    FieldDefinitionRead,
    ImportMappingCreate,
    ImportMappingRead,
    ImportMappingUpdate,
)
from katalon.services import importer_service
from katalon.services.import_resolution import resolve_relations, resolve_vocab_terms
from katalon.services.importer import FieldFormat, FieldFormatError, parse_file
from katalon.services.importer.formats.csv_format import CsvFormat
from katalon.services.importer.formats.encoding import ENCODINGS, detect_encoding
from katalon.services.importer.formats.xml_format import XmlFormat
from katalon.services.place_path_import import place_path_separator, split_path
from katalon.services.schema_service import validate_metadata
from katalon.services.subtype_service import has_any_subtypes

router = APIRouter(prefix="/importer", tags=["importer"])

# Upload limits / staging TTL are configurable via Settings (see .env.example).
# Defaults: 500 MB upload size, 4 h TTL for the staged upload in Redis.

# Generic importer supports the 4 primary inventory record types.
# 'collection', 'procedure', and 'storage_location' have dedicated hierarchical
# or workflow requirements and are intentionally excluded.
VALID_TYPES = {"object", "entity", "place", "occurrence"}
IMPORT_TASK_TTL_SECONDS = 24 * 60 * 60


class TransformConfig(BaseModel):
    type: Literal["split", "replace", "regex_extract", "trim", "vocab_map", "expression"]
    # split
    delimiter: str | None = None
    filter_empty: bool = True
    # replace
    search: str | None = None
    replace: str | None = None
    case_sensitive: bool = True
    # regex_extract
    pattern: str | None = None
    group: int = 0
    # trim
    trim: bool = True
    # vocab_map
    vocab_map: dict[str, str] = Field(default_factory=dict[str, Any])
    strict: bool = False
    # expression
    expression: str | None = None


class MappingEntry(BaseModel):
    target: str
    transforms: list[TransformConfig] = Field(default_factory=list[Any])
    # Place label only: splits "Land>Region>Ort" at this separator into a place hierarchy.
    path_separator: str | None = Field(default=None, max_length=8)
    # URL fields only: optional second column/selector supplying the URL display label.
    label_selector: str | None = None


class MappingRequest(BaseModel):
    mapping: dict[str, MappingEntry] = Field(default_factory=dict[str, Any])  # selector -> {target, transforms?}
    mapping_id: uuid.UUID | None = None  # optional saved mapping template
    # selector = CSV/Excel column header OR Clark-notation XPath for XML
    upload_id: str
    record_type: str = Field(
        default="object",
        description="Target record type ('object', 'entity', 'place', 'occurrence').",
    )
    subtype: str | None = None
    media_selector: str | None = None
    # Fields the user will create on-the-fly. In dry-run these are merged as
    # transient (unpersisted) field defs so clustering/type-validation see them.
    fields_to_create: list[dict[str, Any]] = Field(default_factory=list[Any])
    # Per strict vocab field: "extend" creates missing terms (default), "match_only" drops them.
    vocab_modes: dict[str, Literal["extend", "match_only"]] = Field(default_factory=dict)
    # Per relation field: how text values find (or create) the linked record.
    relation_options: dict[str, RelationImportOption] = Field(default_factory=dict)


class RelationImportOption(BaseModel):
    """How plain text in a relation field is turned into a link to an existing record."""

    lookup: Literal["idno", "label"] = "idno"
    on_missing: Literal["error", "create"] = "error"


class ImportRequest(MappingRequest):
    idno_strategy: str = "auto"   # "auto" | "column" | "skip"
    upsert_strategy: str = "skip"  # "skip" | "merge" | "replace"
    auto_publish: bool = False  # if True, publish records that pass validation after import


class CreateFieldsRequest(BaseModel):
    record_type: str = Field(
        description="Target record type ('object', 'entity', 'place', 'occurrence').",
    )
    fields: list[dict[str, Any]]  # [{"name": "...", "field_type": "...", "label_de": "...", "label_en": "...", "is_repeatable": true/false}]


class XmlSelectorsRequest(BaseModel):
    upload_id: str
    record_xpath: str  # Clark-notation tag e.g. "{http://...}mods" or "*"


def _get_redis() -> Any:
    import redis as redis_lib

    from katalon.config import settings
    return redis_lib.from_url(settings.redis_url, decode_responses=False)  # type: ignore[no-untyped-call]  # redis stubs untyped


def _first_values(headers: list[str], rows: list[dict[str, Any]]) -> dict[str, Any]:
    """First filled value per column: field-based formats are too sparse for a row preview."""
    samples: dict[str, Any] = {}
    for row in rows:
        for key, value in row.items():
            samples.setdefault(key, value)
        if len(samples) == len(headers):
            break
    return samples


def _store_rows(r: Any, rows: list[dict[str, Any]]) -> str:
    import json
    upload_id = str(uuid.uuid4())
    r.setex(f"file_upload:{upload_id}", settings.importer_upload_ttl_seconds, json.dumps(rows))
    return upload_id


def _load_rows(upload_id: str) -> list[dict[str, Any]]:
    import json
    r = _get_redis()
    data = r.get(f"file_upload:{upload_id}")
    if data is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Upload nicht gefunden oder abgelaufen "
                f"(max {settings.importer_upload_ttl_seconds // 3600} Stunde(n))"
            ),
        )
    return cast(list[dict[str, Any]], json.loads(data))


_XML_PROLOG_RE = re.compile(rb"^\s*<\?xml[^>]*\?>")
_BATCH_ROOT_OPEN = b'<katalon:__batch__ xmlns:katalon="urn:katalon:import-batch">'
_BATCH_ROOT_CLOSE = b"</katalon:__batch__>"


def _combine_xml_files(contents: list[bytes]) -> bytes:
    """Wrap multiple single-record XML files (e.g. one LIDO record per file) into
    one synthetic document, so the existing element-level/record-xpath selection
    flow works unchanged: each file's root becomes a repeated child element.
    """
    bodies = [_XML_PROLOG_RE.sub(b"", c).strip() for c in contents]
    return _BATCH_ROOT_OPEN + b"".join(bodies) + _BATCH_ROOT_CLOSE


def _normalize_transform(value: Any) -> dict[str, Any]:
    if isinstance(value, TransformConfig):
        return value.model_dump()
    if isinstance(value, dict):
        return dict(value)
    return {}


def _normalize_mapping_entry(value: Any) -> dict[str, Any]:
    """Convert a MappingEntry model or a stored dict into normalized form."""
    if isinstance(value, MappingEntry):
        entry: dict[str, Any] = {
            "target": value.target,
            "transforms": [_normalize_transform(t) for t in value.transforms],
        }
        if value.path_separator:
            entry["path_separator"] = value.path_separator
        if value.label_selector:
            entry["label_selector"] = value.label_selector
        return entry
    if isinstance(value, dict):
        transforms = value.get("transforms") or []
        entry = {
            "target": value.get("target"),
            "transforms": [_normalize_transform(t) for t in transforms],
        }
        if value.get("path_separator"):
            entry["path_separator"] = value["path_separator"]
        if value.get("label_selector"):
            entry["label_selector"] = value["label_selector"]
        return entry
    return {"target": str(value), "transforms": []}


def _normalize_mapping(mapping: dict[str, Any]) -> dict[str, Any]:
    return {k: _normalize_mapping_entry(v) for k, v in mapping.items()}


async def _resolve_mapping(
    body: MappingRequest,
    db: AsyncSession,
) -> tuple[dict[str, Any], str | None, str | None]:
    """Return normalized mapping, subtype and media_selector.

    If ``mapping_id`` is given, load the saved mapping and merge any inline
    ``mapping`` entries on top.  Inline ``subtype`` / ``media_selector`` win
    over the stored values.
    """
    mapping = _normalize_mapping(body.mapping or {})
    subtype = body.subtype
    media_selector = body.media_selector

    if body.mapping_id:
        result = await db.execute(
            select(ImportMapping).where(ImportMapping.id == body.mapping_id)
        )
        stored = result.scalar_one_or_none()
        if stored is None:
            raise HTTPException(status_code=404, detail="Import-Mapping nicht gefunden")
        if stored.record_type != body.record_type:
            raise HTTPException(
                status_code=422,
                detail="Import-Mapping passt nicht zum gewählten Datensatz-Typ",
            )
        stored_mapping = _normalize_mapping(stored.mapping or {})
        mapping = {**stored_mapping, **mapping}
        if subtype is None:
            subtype = stored.subtype
        if media_selector is None:
            media_selector = stored.media_selector

    return mapping, subtype, media_selector


@router.post(
    "/upload",
    summary="Upload one or more files for import (CSV, Excel, XML, MARC, PICA, allegro)",
    description=(
        "Upload tabular files (CSV, TSV, Excel), XML files or field-based files "
        "(MARC 21 ISO 2709 / MARCMaker, PICA+, allegro-C) to temporary staging for "
        "importing 'object', 'entity', 'place', or 'occurrence' records."
    ),
    responses={
        403: {"description": "Insufficient permissions"},
        413: {"description": "File too large"},
        422: {"description": "Unsupported file format or unparseable XML"},
    },
)
async def upload_file(
    files: list[UploadFile] = File(alias="file"),
    encoding: str | None = Form(
        default=None,
        description=(
            "CSV/TSV, PICA and allegro only: force one of 'utf-8', 'windows-1252', "
            "'iso-8859-1', 'cp437' or 'cp850' instead of detecting it."
        ),
    ),
    current_user: User = require_feature("import"),
) -> dict[str, Any]:
    if encoding is not None and encoding not in ENCODINGS:
        raise HTTPException(
            status_code=422, detail=f"Ungültige Zeichenkodierung: {encoding}. Erlaubt: {', '.join(ENCODINGS)}"
        )
    if not files:
        raise HTTPException(status_code=422, detail="Keine Datei hochgeladen")

    max_size = settings.importer_max_upload_size_mb * 1024 * 1024
    contents: list[bytes] = []
    total_size = 0
    for f in files:
        c = await f.read(max_size + 1)
        total_size += len(c)
        if total_size > max_size:
            raise HTTPException(
                status_code=413,
                detail=(
                    f"Dateien zu groß (max {settings.importer_max_upload_size_mb} MB "
                    "insgesamt)"
                ),
            )
        contents.append(c)

    xml_fmt = XmlFormat()

    if len(files) > 1:
        # Multiple files: only supported for XML (one record per file, e.g. LIDO exports)
        for f, c in zip(files, contents, strict=True):
            if not xml_fmt.sniff(c, f.filename or ""):
                raise HTTPException(
                    status_code=422,
                    detail="Mehrere Dateien gleichzeitig werden nur für XML unterstützt (eine Datei pro Datensatz)",
                )
        content = _combine_xml_files(contents)
        filename = "batch.xml"
    else:
        content = contents[0]
        filename = files[0].filename or ""

    # XML gets a two-step flow: upload returns element levels, user picks record element
    if xml_fmt.sniff(content, filename):
        try:
            element_levels = xml_fmt.list_element_levels(content)
        except Exception as exc:
            raise HTTPException(status_code=422, detail=f"XML konnte nicht geparst werden: {exc}") from exc
        upload_id = str(uuid.uuid4())
        r = _get_redis()
        r.setex(f"xml_upload:{upload_id}", settings.importer_upload_ttl_seconds, content)
        return {
            "source_type": "xml",
            "upload_id": upload_id,
            "element_levels": element_levels,
        }

    if len(files) > 1:
        raise HTTPException(
            status_code=422,
            detail="Mehrere Dateien gleichzeitig werden nur für XML unterstützt (eine Datei pro Datensatz)",
        )

    try:
        headers, rows, fmt = parse_file(filename, content, encoding)
    except FieldFormatError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (ValueError, NotImplementedError):
        raise HTTPException(
            status_code=422,
            detail="Unterstützt werden CSV, TSV, Excel (.xlsx), XML, MARC 21, PICA+ und allegro",
        )

    r = _get_redis()
    upload_id = _store_rows(r, rows)
    suggestions = importer_service.suggest_field_types(headers, rows)
    if isinstance(fmt, FieldFormat):
        source_type = fmt.source_type
        detected = fmt.detect_encoding(content)
    else:
        source_type = "excel" if filename.lower().endswith((".xlsx", ".xls")) else "csv"
        detected = detect_encoding(content) if isinstance(fmt, CsvFormat) else None
    return {
        "source_type": source_type,
        # Text formats only: the encoding in effect and the one detected (they differ after an override)
        "encoding": (encoding or detected) if detected else None,
        "encoding_detected": detected,
        "upload_id": upload_id,
        "headers": headers,
        "row_count": len(rows),
        "preview": rows[:5],
        "samples": _first_values(headers, rows) if isinstance(fmt, FieldFormat) else None,
        "suggestions": suggestions,
    }


@router.post(
    "/xml-selectors",
    summary="Resolve XML selectors and rows after choosing the record element",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Upload not found or expired"},
        422: {"description": "XML could not be processed"},
    },
)
async def xml_selectors(body: XmlSelectorsRequest, current_user: User = require_feature("import")) -> dict[str, Any]:
    """Resolve selectors and rows for XML after the user has chosen the record element."""
    r = _get_redis()
    content = r.get(f"xml_upload:{body.upload_id}")
    if content is None:
        raise HTTPException(
            status_code=404,
            detail=(
                "Upload nicht gefunden oder abgelaufen "
                f"(max {settings.importer_upload_ttl_seconds // 3600} Stunde(n))"
            ),
        )

    xml_fmt = XmlFormat()
    try:
        selectors = xml_fmt.list_selectors(content, record_xpath=body.record_xpath)
        rows = list(xml_fmt.parse_flat(content, record_xpath=body.record_xpath))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"XML konnte nicht verarbeitet werden: {exc}") from exc

    r = _get_redis()
    upload_id = _store_rows(r, rows)
    headers = [s.path for s in selectors]
    suggestions = importer_service.suggest_field_types(headers, rows)
    return {
        "source_type": "xml",
        "upload_id": upload_id,
        "headers": headers,
        "selectors": [{"path": s.path, "label": s.label, "sample": s.sample, "kind": s.kind} for s in selectors],
        "row_count": len(rows),
        "preview": rows[:5],
        "suggestions": suggestions,
    }


async def _ensure_import_write_permission(db: AsyncSession, user: User, record_type: str) -> None:
    """Import may create new records or upsert existing ones — require both
    create and update permission for the chosen type, not just the coarse
    `import` feature (#389).
    """
    if not (
        await has_record_permission(db, user, record_type, "create")
        and await has_record_permission(db, user, record_type, "update")
    ):
        raise HTTPException(status_code=403, detail="Keine Schreibberechtigung für diesen Datensatztyp.")

def _apply_place_paths(
    dry_result: dict[str, Any], records: list[dict[str, Any]], separator: str
) -> None:
    """Preview of a place-path import: leaf labels, path errors, count of implicit levels."""
    full: set[tuple[str, ...]] = set()
    implicit: set[tuple[str, ...]] = set()
    for index, meta in enumerate(records):
        label = meta.get("label")
        if not isinstance(label, str):
            continue
        try:
            segments = split_path(label, separator)
        except ValueError as exc:
            dry_result["errors"].append({"row": index + 2, "message": str(exc)})
            continue
        meta["label"] = segments[-1]
        full.add(tuple(segments))
        implicit.update(tuple(segments[:depth]) for depth in range(1, len(segments)))
    # The path itself serves as ID number when a row has none.
    dry_result["errors"] = [e for e in dry_result["errors"] if "'idno'" not in e["message"]]
    dry_result["warnings"] = [
        w for w in dry_result["warnings"] if "keine ID-Nummer" not in w["message"]
    ]
    dry_result["valid"] = dry_result["total"] - len(
        {e["row"] for e in dry_result["errors"] if e.get("row")}
    )
    if len(implicit - full):
        dry_result["warnings"].append(
            {
                "row": None,
                "message": f"{len(implicit - full)} Zwischenebenen werden als eigene Orte angelegt.",
            }
        )


@router.post(
    "/dry-run",
    summary="Preview an import without persisting records",
    description=(
        "Validate mappings, required fields, and schema constraints without persisting records. "
        "Supported record types are 'object', 'entity', 'place', and 'occurrence'."
    ),
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid record type or subtype"},
        404: {"description": "Upload not found or expired"},
    },
)
async def dry_run(body: MappingRequest, db: DBDep, current_user: User = require_feature("import")) -> dict[str, Any]:
    """Validate mappings, required fields, and schema constraints without persisting records.

    Supported record types: 'object', 'entity', 'place', 'occurrence'.
    Collections, procedures, and storage locations are intentionally unsupported.
    """
    if body.record_type not in VALID_TYPES:
        raise HTTPException(status_code=422, detail=f"Ungültiger Typ: {body.record_type}")
    await _ensure_import_write_permission(db, current_user, body.record_type)

    mapping, subtype, media_selector = await _resolve_mapping(body, db)

    if media_selector and body.record_type != "object":
        raise HTTPException(status_code=422, detail="Medienzuordnung ist nur für Objekte möglich")

    # Validate subtype if provided
    if subtype:
        subtype_result = await db.execute(
            select(RecordSubtype).where(
                RecordSubtype.primary_type == body.record_type,
                RecordSubtype.name == subtype,
            )
        )
        if subtype_result.scalar_one_or_none() is None:
            raise HTTPException(status_code=422, detail=f"Ungültiger Subtyp: {subtype}")

    result = await db.execute(
        select(FieldDefinition).where(
            FieldDefinition.target_type == body.record_type,
            FieldDefinition.is_deleted.is_(False),
        )
    )
    field_defs = {f.name: f for f in result.scalars().all()}

    # Merge on-the-fly fields as transient (not persisted) defs so clustering,
    # type- and required-validation see them in the preview. DB fields win on name clash.
    for f in body.fields_to_create:
        name = str(f.get("name", "")).strip()
        if not name or name in field_defs:
            continue
        label: dict[str, str] = {}
        if f.get("label_de"):
            label["de"] = str(f["label_de"]).strip()
        if f.get("label_en"):
            label["en"] = str(f["label_en"]).strip()
        field_defs[name] = FieldDefinition(
            target_type=body.record_type,
            name=name,
            label=label,
            field_type=str(f.get("field_type", "text")).strip(),
            is_required=False,
            is_repeatable=bool(f.get("is_repeatable", False)),
            sort_order=0,
        )

    rows = _load_rows(body.upload_id)

    # mapping is already normalized to {selector -> {"target": ..., "transforms": [...]}}
    norm_mapping = mapping

    dry_result = importer_service.dry_run(rows, norm_mapping, field_defs)

    # Warn if type has subtypes but none was provided
    if not subtype and await has_any_subtypes(db, body.record_type):
        dry_result["warnings"].insert(0, {
            "row": None,
            "message": "Dieser Typ hat Subtypen – bitte einen Subtyp auswählen.",
        })

    # Run full schema validation per row (catches pid/relation/regex/required errors)
    from katalon.services.importer_service import apply_mapping
    all_records, _ = apply_mapping(rows, norm_mapping, field_defs)
    path_sep = place_path_separator(norm_mapping) if body.record_type == "place" else None
    if path_sep:
        _apply_place_paths(dry_result, all_records, path_sep)
    # Resolve text to vocabulary terms and relation targets exactly like the worker.
    # Missing terms/targets are created inside a savepoint that is rolled back, so the
    # preview validates the real result without persisting anything.
    savepoint = await db.begin_nested()
    try:
        vocab_report = await resolve_vocab_terms(db, field_defs, all_records, body.vocab_modes)
        relation_report = await resolve_relations(
            db,
            field_defs,
            all_records,
            {name: opt.model_dump() for name, opt in body.relation_options.items()},
            user_id=current_user.id,
        )
        row_errors: dict[int, list[str]] = {}
        for report in (vocab_report, relation_report):
            for index, messages in report.row_errors.items():
                row_errors.setdefault(index, []).extend(messages)
        for i, metadata in enumerate(all_records):
            row_num = i + 2
            for err in row_errors.get(i, []):
                dry_result["errors"].append({"row": row_num, "message": err})
            val_errors = await validate_metadata(db, body.record_type, metadata, subtype)
            for err in val_errors:
                dry_result["errors"].append({"row": row_num, "message": err})
    finally:
        await savepoint.rollback()
    for text in (*vocab_report.warnings, *relation_report.warnings):
        dry_result["warnings"].append({"row": None, "message": text})
    created_targets: dict[str, int] = {}
    for target_type, _ in relation_report.created_records:
        created_targets[target_type] = created_targets.get(target_type, 0) + 1
    for target_type, count in created_targets.items():
        dry_result["warnings"].append({
            "row": None,
            "message": f"{count} verknüpfte Datensätze ({target_type}) würden als Entwurf angelegt.",
        })

    if media_selector:
        from katalon.services.media_batch_import_service import media_references_for_rows

        _, media_stats = media_references_for_rows(rows, media_selector)
        dry_result["media_references"] = media_stats
        if not media_stats["selector_found"]:
            dry_result["errors"].append({
                "row": None,
                "message": f"Medienzuordnung '{media_selector}' wurde nicht gefunden",
            })
        else:
            for conflict in media_stats["conflicts"]:
                for row_num in conflict["rows"]:
                    dry_result["errors"].append({
                        "row": row_num,
                        "message": (
                            f"Dateiname '{conflict['filename']}' ist mehreren Datensätzen zugeordnet"
                        ),
                    })
    else:
        dry_result["media_references"] = None

    # Recompute valid count after full validation
    dry_result["valid"] = dry_result["total"] - len(dry_result["errors"])

    # Resolve vocab_stats against DB: count existing vs. new terms per vocab field
    vocab_warnings = []
    vocab_stats: dict[str, list[str]] = dry_result.pop("vocab_stats", {})
    for field_name, unique_values in vocab_stats.items():
        fd = field_defs.get(field_name)
        if not fd:
            continue
        vocab_id = (fd.settings or {}).get("vocabulary_id")
        if not vocab_id:
            continue
        from katalon.services.importer_service import normalize_term_key
        new_keys = {normalize_term_key(t) for t in vocab_report.new_terms.get(field_name, set())}
        new_keys |= vocab_report.unmatched.get(field_name, set())
        mode = body.vocab_modes.get(field_name, "extend")
        label_text = (fd.label or {}).get("de") or field_name
        vocab_warnings.append({
            "field": field_name,
            "label": label_text,
            "unique_count": len({normalize_term_key(v) for v in unique_values}),
            "new_count": len(new_keys),
            "mode": mode,
            "high_cardinality": mode == "extend" and len(new_keys) > 100,
        })

    dry_result["vocab_warnings"] = vocab_warnings

    # Group fuzzy-clustered vocab variant suggestions by field, with field labels attached
    vocab_clusters_raw: dict[str, list[dict[str, Any]]] = dry_result.pop("vocab_clusters", {})
    vocab_clusters = []
    for field_name, clusters in vocab_clusters_raw.items():
        fd = field_defs.get(field_name)
        label_text = ((fd.label or {}).get("de") or field_name) if fd else field_name
        vocab_clusters.append({"field": field_name, "label": label_text, "clusters": clusters})
    dry_result["vocab_clusters"] = vocab_clusters

    return dry_result


@router.post(
    "/import",
    summary="Queue a background import job",
    description=(
        "Queue a Celery background task to import staged records. "
        "Supported record types are 'object', 'entity', 'place', and 'occurrence'."
    ),
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid record type"},
        404: {"description": "Upload not found or expired"},
        503: {"description": "Background task queue unavailable (broker down)"},
    },
)
async def run_import(body: ImportRequest, db: DBDep, current_user: User = require_feature("import")) -> dict[str, Any]:
    """Queue a Celery task to import records for 'object', 'entity', 'place', or 'occurrence'.

    Collections, procedures, and storage locations are intentionally unsupported.
    """
    if body.record_type not in VALID_TYPES:
        raise HTTPException(status_code=422, detail=f"Ungültiger Typ: {body.record_type}")
    await _ensure_import_write_permission(db, current_user, body.record_type)

    mapping, subtype, media_selector = await _resolve_mapping(body, db)

    if media_selector and body.record_type != "object":
        raise HTTPException(status_code=422, detail="Medienzuordnung ist nur für Objekte möglich")
    rows = _load_rows(body.upload_id)
    if media_selector:
        from katalon.services.media_batch_import_service import media_references_for_rows

        _, media_stats = media_references_for_rows(rows, media_selector)
        if not media_stats["selector_found"]:
            raise HTTPException(
                status_code=422,
                detail=f"Medienzuordnung '{media_selector}' wurde nicht gefunden",
            )
        if media_stats["conflicts"]:
            raise HTTPException(
                status_code=422,
                detail="Ein Dateiname ist mehreren Datensätzen zugeordnet",
            )
    # mapping is already a normalized, serializable dict
    from katalon.workers.enqueue import enqueue_or_503
    from katalon.workers.import_tasks import import_records_task
    task_id = enqueue_or_503(
        import_records_task,
        body.record_type,
        rows,
        mapping,
        idno_strategy=body.idno_strategy,
        upsert_strategy=body.upsert_strategy,
        auto_publish=body.auto_publish,
        user_id=str(current_user.id),
        subtype=subtype,
        fields_to_create=body.fields_to_create,
        media_selector=media_selector,
        vocab_modes=body.vocab_modes,
        relation_options={name: opt.model_dump() for name, opt in body.relation_options.items()},
    )
    _get_redis().setex(f"import_task:{task_id}", IMPORT_TASK_TTL_SECONDS, "1")
    return {"status": "queued", "task_id": task_id}


@router.get(
    "/mappings",
    response_model=list[ImportMappingRead],
    summary="List saved import mappings",
    description="Return saved import mappings, optionally filtered by record type ('object', 'entity', 'place', 'occurrence').",
    responses={403: {"description": "Insufficient permissions"}},
)
async def list_import_mappings(
    db: DBDep,
    record_type: str | None = None,
    current_user: User = require_feature("import"),
) -> list[ImportMapping]:
    """Return saved import mappings, optionally filtered by record type ('object', 'entity', 'place', 'occurrence')."""
    query = select(ImportMapping).order_by(ImportMapping.updated_at.desc())
    if record_type:
        if record_type not in VALID_TYPES:
            raise HTTPException(status_code=422, detail=f"Ungültiger Typ: {record_type}")
        query = query.where(ImportMapping.record_type == record_type)
    result = await db.execute(query)
    return list(result.scalars().all())


@router.post(
    "/mappings",
    response_model=ImportMappingRead,
    status_code=201,
    summary="Save an import mapping",
    description="Persist an import mapping template for 'object', 'entity', 'place', or 'occurrence'.",
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid record type or missing name"},
    },
)
async def create_import_mapping(
    body: ImportMappingCreate,
    db: DBDep,
    current_user: User = require_feature("import"),
) -> ImportMapping:
    """Persist an import mapping template for 'object', 'entity', 'place', or 'occurrence'."""
    if body.record_type not in VALID_TYPES:
        raise HTTPException(status_code=422, detail=f"Ungültiger Typ: {body.record_type}")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Name darf nicht leer sein")

    mapping = ImportMapping(
        name=name,
        record_type=body.record_type,
        subtype=body.subtype,
        media_selector=body.media_selector,
        mapping=_normalize_mapping(body.mapping or {}),
        created_by=current_user.id,
    )
    db.add(mapping)
    await db.flush()
    await db.refresh(mapping)
    return mapping


@router.get(
    "/mappings/{mapping_id}",
    response_model=ImportMappingRead,
    summary="Get a saved import mapping",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Mapping not found"},
    },
)
async def get_import_mapping(
    mapping_id: uuid.UUID,
    db: DBDep,
    current_user: User = require_feature("import"),
) -> ImportMapping:
    result = await db.execute(select(ImportMapping).where(ImportMapping.id == mapping_id))
    mapping = result.scalar_one_or_none()
    if mapping is None:
        raise HTTPException(status_code=404, detail="Import-Mapping nicht gefunden")
    return mapping


@router.put(
    "/mappings/{mapping_id}",
    response_model=ImportMappingRead,
    summary="Update a saved import mapping",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Mapping not found"},
        422: {"description": "Invalid payload"},
    },
)
async def update_import_mapping(
    mapping_id: uuid.UUID,
    body: ImportMappingUpdate,
    db: DBDep,
    current_user: User = require_feature("import"),
) -> ImportMapping:
    result = await db.execute(select(ImportMapping).where(ImportMapping.id == mapping_id))
    mapping = result.scalar_one_or_none()
    if mapping is None:
        raise HTTPException(status_code=404, detail="Import-Mapping nicht gefunden")

    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise HTTPException(status_code=422, detail="Name darf nicht leer sein")
        mapping.name = name
    if body.subtype is not None:
        mapping.subtype = body.subtype
    if body.media_selector is not None:
        mapping.media_selector = body.media_selector
    if body.mapping is not None:
        mapping.mapping = _normalize_mapping(body.mapping)

    await db.flush()
    await db.refresh(mapping)
    return mapping


@router.delete(
    "/mappings/{mapping_id}",
    status_code=204,
    summary="Delete a saved import mapping",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Mapping not found"},
    },
)
async def delete_import_mapping(
    mapping_id: uuid.UUID,
    db: DBDep,
    current_user: User = require_feature("import"),
) -> None:
    result = await db.execute(select(ImportMapping).where(ImportMapping.id == mapping_id))
    mapping = result.scalar_one_or_none()
    if mapping is None:
        raise HTTPException(status_code=404, detail="Import-Mapping nicht gefunden")
    await db.delete(mapping)
    await db.commit()


@router.get(
    "/mappings/{mapping_id}/download",
    summary="Download a saved import mapping as JSON",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Mapping not found"},
    },
)
async def download_import_mapping(
    mapping_id: uuid.UUID,
    db: DBDep,
    current_user: User = require_feature("import"),
) -> Response:
    result = await db.execute(select(ImportMapping).where(ImportMapping.id == mapping_id))
    mapping = result.scalar_one_or_none()
    if mapping is None:
        raise HTTPException(status_code=404, detail="Import-Mapping nicht gefunden")

    return Response(
        content=json.dumps(mapping.mapping, indent=2, ensure_ascii=False),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="import-mapping-{mapping.id}.json"',
        },
    )


@router.post(
    "/create-fields",
    dependencies=[require_role("admin")],
    summary="Create field definitions on-the-fly for unmapped import columns",
    description=(
        "Create new field definitions on-the-fly for unmapped import columns. "
        "Supported record types are 'object', 'entity', 'place', and 'occurrence'."
    ),
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid record type"},
    },
)
async def create_fields(body: CreateFieldsRequest, db: DBDep) -> dict[str, Any]:
    """Create new field definitions on-the-fly for unmapped import columns.

    Supported for 'object', 'entity', 'place', and 'occurrence'.
    If a field was soft-deleted, it will be undeleted and updated.
    """
    if body.record_type not in VALID_TYPES:
        raise HTTPException(status_code=422, detail=f"Ungültiger Typ: {body.record_type}")

    created_fields: list[FieldDefinitionRead] = []
    restored_names: list[str] = []

    for f in body.fields:
        name = f.get("name", "").strip()
        field_type = f.get("field_type", "text").strip()
        label_de = f.get("label_de", "").strip()
        label_en = f.get("label_en", "").strip()
        is_repeatable = bool(f.get("is_repeatable", False))
        if not name:
            continue

        # Check if field already exists (including soft-deleted)
        existing_result = await db.execute(
            select(FieldDefinition).where(
                FieldDefinition.target_type == body.record_type,
                FieldDefinition.name == name,
            )
        )
        existing = existing_result.scalar_one_or_none()

        if existing:
            if existing.is_deleted:
                # Undelete and update the soft-deleted field
                existing.is_deleted = False
                existing.field_type = field_type
                existing.is_repeatable = is_repeatable
                if label_de:
                    existing.label = {**existing.label, "de": label_de}
                if label_en:
                    existing.label = {**existing.label, "en": label_en}
                await db.flush()
                restored_names.append(name)
                created_fields.append(FieldDefinitionRead.model_validate(existing))
            else:
                # Field already exists and is active — skip
                restored_names.append(name)
            continue

        label: dict[str, str] = {}
        if label_de:
            label["de"] = label_de
        if label_en:
            label["en"] = label_en

        field = FieldDefinition(
            target_type=body.record_type,
            name=name,
            label=label,
            field_type=field_type,
            is_required=False,
            is_repeatable=is_repeatable,
            sort_order=0,
        )
        db.add(field)
        try:
            await db.flush()
        except IntegrityError:
            await db.rollback()
            restored_names.append(name)
            continue
        created_fields.append(FieldDefinitionRead.model_validate(field))

    await db.commit()
    return {"created": len(created_fields), "fields": created_fields, "restored": restored_names}


@router.post(
    "/task/{task_id}/cancel",
    summary="Request cancellation of a running import task",
    responses={403: {"description": "Insufficient permissions"}},
)
async def cancel_task(task_id: str, current_user: User = require_feature("import")) -> dict[str, Any]:
    r = _get_redis()
    r.setex(f"cancel:{task_id}", 3600, "1")
    return {"cancelled": True}


@router.get(
    "/task/{task_id}",
    summary="Get the status of an import task",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Import task not found or expired"},
    },
)
async def task_status(task_id: str, current_user: User = require_feature("import")) -> dict[str, Any]:
    from celery.result import AsyncResult

    from katalon.workers.celery_app import celery_app
    result: AsyncResult[Any] = AsyncResult(task_id, app=celery_app)
    state = result.state
    if state == "PENDING" and not _get_redis().exists(f"import_task:{task_id}"):
        raise HTTPException(status_code=404, detail="Import-Aufgabe nicht gefunden oder abgelaufen")
    if state == "SUCCESS":
        return {"state": state, "result": result.result}
    if state == "FAILURE":
        return {"state": state, "error": str(result.result)}
    # Include progress meta if available
    info = result.info if hasattr(result, "info") else None
    if isinstance(info, dict) and "current" in info:
        return {"state": state, "meta": info}
    return {"state": state}
