# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

import copy
import json
import re
import uuid
from collections import defaultdict
from typing import Any, cast

import yaml
from fastapi import APIRouter, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import CursorResult, func, or_, select, update
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.exc import IntegrityError

from katalon.core.dependencies import CurrentUser, DBDep, require_role
from katalon.core.models import AuthoritySource, FieldDefinition, Vocabulary, VocabularyTerm
from katalon.core.schemas import FieldDefinitionCreate, FieldDefinitionRead
from katalon.services import authority_service
from katalon.services.attachment_service import ATTACHMENT_RECORD_TYPES
from katalon.services.pid_service import PID_PROVIDERS, available_pid_providers
from katalon.services.schema_ai_service import schema_chat
from katalon.services.subtype_service import ensure_subtype_exists

SCHEMA_TARGET_TYPES = {
    "object",
    "entity",
    "place",
    "occurrence",
    "procedure",
    "collection",
    "storage_location",
    "vocabulary_term",
}
VOCABULARY_TERM_FIELD_TYPES = {"text", "number", "boolean", "authority"}


def _validate_schema_target_type(target_type: str) -> None:
    if target_type not in SCHEMA_TARGET_TYPES:
        raise HTTPException(status_code=422, detail="Ungültiger Primärtyp.")


async def _ensure_schema_subtype_exists(db: DBDep, target_type: str, subtype: str | None) -> None:
    if target_type == "vocabulary_term":
        if not subtype:
            raise HTTPException(status_code=422, detail="Vokabular ist erforderlich.")
        try:
            vocab_id = uuid.UUID(subtype)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Ungültige Vokabular-ID.") from exc
        if not await db.get(Vocabulary, vocab_id):
            raise HTTPException(status_code=422, detail="Vokabular nicht gefunden.")
        return
    await ensure_subtype_exists(db, target_type, subtype)


async def _validate_unique_detail_role(
    db: DBDep, data: FieldDefinitionCreate, exclude_id: uuid.UUID | None
) -> None:
    if data.detail_role == "none":
        return
    conflict_query = select(FieldDefinition.id).where(
        FieldDefinition.target_type == data.target_type,
        (
            FieldDefinition.target_subtype.is_(None)
            if data.target_subtype is None
            else FieldDefinition.target_subtype == data.target_subtype
        ),
        FieldDefinition.detail_role == data.detail_role,
        FieldDefinition.is_deleted.is_(False),
    )
    if exclude_id is not None:
        conflict_query = conflict_query.where(FieldDefinition.id != exclude_id)
    if await db.scalar(conflict_query.limit(1)) is not None:
        raise HTTPException(
            status_code=422,
            detail=f"Es gibt bereits ein Feld mit der Rolle '{data.detail_role}' für diesen Typ/Subtyp.",
        )


async def _check_field_name_collision(
    db: DBDep,
    *,
    target_type: str,
    target_subtype: str | None,
    parent_id: uuid.UUID | None,
    name: str,
    exclude_id: uuid.UUID | None = None,
) -> None:
    conditions = [
        FieldDefinition.target_type == target_type,
        FieldDefinition.name == name,
        FieldDefinition.is_deleted.is_(False),
    ]
    if parent_id is not None:
        conditions.append(FieldDefinition.parent_id == parent_id)
    else:
        conditions.append(FieldDefinition.parent_id.is_(None))
        if target_subtype is None:
            conditions.append(FieldDefinition.target_subtype.is_(None))
        else:
            conditions.append(FieldDefinition.target_subtype == target_subtype)

    if exclude_id is not None:
        conditions.append(FieldDefinition.id != exclude_id)

    existing = await db.scalar(select(FieldDefinition.id).where(*conditions).limit(1))
    if existing is not None:
        detail = (
            "Ein Unterfeld mit diesem internen Namen existiert bereits in dieser Gruppe."
            if parent_id is not None
            else "Ein Feld mit diesem internen Namen existiert bereits für diesen Typ/Subtyp."
        )
        raise HTTPException(status_code=409, detail=detail)


async def _validate_field_settings(
    db: DBDep, data: FieldDefinitionCreate, existing: FieldDefinition | None = None
) -> None:
    granularity = data.settings.get("facet_granularity")
    if granularity not in (None, ""):
        from katalon.services.facet_service import DATE_GRANULARITIES

        if data.field_type != "date" or granularity not in DATE_GRANULARITIES:
            raise HTTPException(
                status_code=422,
                detail="'facet_granularity' ist nur für Datumsfelder erlaubt: "
                + ", ".join(DATE_GRANULARITIES),
            )
    date_format = data.settings.get("date_format")
    if date_format is not None:
        # One pattern for all languages, or one per language code.
        patterns = date_format.values() if isinstance(date_format, dict) else [date_format]
        if data.field_type != "date" or not all(
            isinstance(p, str) and len(p) <= 100 for p in patterns
        ):
            raise HTTPException(
                status_code=422,
                detail="'date_format' ist nur für Datumsfelder erlaubt: "
                "ein Muster bis 100 Zeichen, auch je Sprache.",
            )
    for setting_name in ("validation_regex", "pattern"):
        pattern = data.settings.get(setting_name)
        if pattern is None:
            continue
        if not isinstance(pattern, str):
            raise HTTPException(
                status_code=422,
                detail=f"'{setting_name}' muss ein regulärer Ausdruck als Text sein.",
            )
        try:
            re.compile(pattern)
        except re.error as exc:
            raise HTTPException(
                status_code=422,
                detail=f"Ungültiger regulärer Ausdruck für '{setting_name}': {exc}.",
            ) from exc

    if data.target_type == "vocabulary_term" and data.field_type not in VOCABULARY_TERM_FIELD_TYPES:
        raise HTTPException(
            status_code=422,
            detail="Dieser Feldtyp ist für Vokabularterme nicht erlaubt.",
        )

    if data.field_type == "file" and data.target_type not in ATTACHMENT_RECORD_TYPES:
        raise HTTPException(
            status_code=422,
            detail="Der Feldtyp 'Datei' ist nur für Objekte, Personen, Orte, Werke, Sammlungen, Standorte und Vorgänge erlaubt.",
        )

    if data.field_type == "group" and not data.is_repeatable:
        raise HTTPException(
            status_code=422,
            detail="Containerfelder (Gruppe) sind immer wiederholbar; Werte werden als Array gespeichert.",
        )

    if data.is_translatable:
        if data.is_repeatable:
            raise HTTPException(
                status_code=422,
                detail="Übersetzbare Felder können nicht wiederholbar sein.",
            )
        if data.field_type not in {"text", "richtext"}:
            raise HTTPException(
                status_code=422,
                detail="Nur Text- und Rich-Text-Felder können übersetzbar sein.",
            )
        if data.parent_id:
            raise HTTPException(
                status_code=422,
                detail="Unterfelder von Containerfeldern können nicht übersetzbar sein.",
            )

    if data.field_type == "pid":
        provider = data.settings.get("pid_provider")
        if provider is not None and provider not in PID_PROVIDERS:
            raise HTTPException(
                status_code=422,
                detail=f"Unbekannter PID-Provider. Erlaubt: {', '.join(PID_PROVIDERS)}.",
            )
        current_provider = (existing.settings or {}).get("pid_provider") if existing else None
        if provider not in available_pid_providers() and provider != current_provider:
            raise HTTPException(
                status_code=422,
                detail="Dieser PID-Provider ist nicht vollständig konfiguriert.",
            )

    if data.field_type == "authority":
        source = data.settings.get("source")
        unchanged = existing is not None and source == (existing.settings or {}).get("source")
        if not unchanged:
            db_sources = list((await db.execute(select(AuthoritySource))).scalars().all())
            enabled = (
                {item.id for item in db_sources if item.is_enabled}
                if db_sources
                else set(authority_service.list_sources())
            )
            if source not in enabled:
                raise HTTPException(
                    status_code=422,
                    detail="Unbekannte oder deaktivierte Authority-Quelle.",
                )

    vocab_id = data.settings.get("vocabulary_id")
    expected_kind = "term"
    if data.field_type == "relation":
        vocab_id = data.settings.get("relation_type_vocab")
        expected_kind = "relation"
        if not vocab_id:
            raise HTTPException(
                status_code=422,
                detail="Ein Relationsfeld benötigt ein Relationstyp-Vokabular.",
            )
    if not vocab_id:
        return
    try:
        vocab = await db.get(Vocabulary, uuid.UUID(str(vocab_id)))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Ungültige Vokabular-ID.") from exc
    if not vocab or vocab.kind != expected_kind:
        raise HTTPException(
            status_code=422,
            detail=f"Vokabular muss vom Typ '{expected_kind}' sein.",
        )
    fixed_relation_type = data.settings.get("fixed_relation_type")
    if data.field_type == "relation":
        target_type = data.settings.get("target_type")
        matching_terms = select(VocabularyTerm.id).where(
            VocabularyTerm.vocabulary_id == vocab.id,
            (VocabularyTerm.applies_from == [])
            | VocabularyTerm.applies_from.contains([data.target_type]),
            (VocabularyTerm.applies_to == []) | VocabularyTerm.applies_to.contains([target_type]),
        )
        if fixed_relation_type:
            matching_terms = matching_terms.where(VocabularyTerm.term == fixed_relation_type)
        if await db.scalar(matching_terms.limit(1)) is None:
            if fixed_relation_type:
                detail = "Der feste Relationstyp ist für Quell- und Zieltyp nicht erlaubt."
            else:
                detail = "Das Relationstyp-Vokabular enthält keinen Typ für diese Quell- und Zieltypkombination."
            raise HTTPException(status_code=422, detail=detail)


def _fd_read(
    f: FieldDefinition, children: list[FieldDefinitionRead] | None = None
) -> FieldDefinitionRead:
    """Validate a FieldDefinition ORM object into FieldDefinitionRead without triggering lazy loads."""
    cols = {attr.key: getattr(f, attr.key) for attr in sa_inspect(type(f)).mapper.column_attrs}
    cols["children"] = children or []
    return FieldDefinitionRead.model_validate(cols)


router = APIRouter(prefix="/schema", tags=["schema"])


def _enqueue_reindex(db: DBDep, target_type: str) -> None:
    """Request a type-specific ES reindex once ``db`` commits (#392).

    bulk_reindex_type_task always rebuilds from current DB state regardless of
    which field triggered it, so request_bulk_reindex coalesces: at most one
    waiting job per type, and changes made while a job runs produce exactly
    one follow-up (see workers/reindex_state.py). Bulk edits should still go
    through PUT /schema/{target_type}/bulk — one transaction, one request.
    """
    if target_type == "vocabulary_term":
        return
    from katalon.workers.enqueue import after_commit
    from katalon.workers.reindex_state import request_bulk_reindex

    after_commit(db, request_bulk_reindex, target_type)


class ImportResult(BaseModel):
    created: int
    updated: int
    skipped: int
    errors: list[str]
    fields: list[FieldDefinitionRead]


class SchemaAiAssistMessage(BaseModel):
    role: str
    content: str


class SchemaAiAssistRequest(BaseModel):
    target_type: str
    target_subtype: str | None = None
    messages: list[SchemaAiAssistMessage]


class SchemaAiAssistResponse(BaseModel):
    reply: str
    proposal: dict[str, Any] | None = None
    usage: dict[str, int]


class RelationCounterpartRequest(BaseModel):
    target_type: str
    target_subtype: str | None = None
    relation_target_type: str
    relation_target_subtype: str | None = None
    exclude_field_id: uuid.UUID | None = None


class RelationCounterpart(BaseModel):
    id: uuid.UUID
    name: str
    label: dict[str, str]
    target_subtype: str | None
    relation_target_subtype: str | None
    parent_name: str | None = None


class SchemaResetSummary(BaseModel):
    deletable_fields: int


class SchemaResetResult(SchemaResetSummary):
    deleted_fields: int


async def _embed_children(
    db: DBDep, target_type: str, top_fields: list[FieldDefinition], include_deleted: bool = False
) -> list[FieldDefinitionRead]:
    """Load sub-fields for all group fields and embed them as children."""
    group_ids = [f.id for f in top_fields if f.field_type == "group"]
    children_map: dict[uuid.UUID, list[FieldDefinition]] = defaultdict(list[Any])
    if group_ids:
        sub_query = select(FieldDefinition).where(
            FieldDefinition.target_type == target_type,
            FieldDefinition.parent_id.in_(group_ids),
        )
        if not include_deleted:
            sub_query = sub_query.where(FieldDefinition.is_deleted.is_(False))
        sub_result = await db.execute(sub_query.order_by(FieldDefinition.sort_order))
        for sf in sub_result.scalars().all():
            if sf.parent_id is not None:
                children_map[sf.parent_id].append(sf)

    out: list[FieldDefinitionRead] = []
    for f in top_fields:
        children = (
            [_fd_read(c) for c in children_map.get(f.id, [])] if f.field_type == "group" else []
        )
        out.append(_fd_read(f, children))
    return out


@router.get(
    "/{target_type}",
    response_model=list[FieldDefinitionRead],
    summary="List field definitions for a target type",
    responses={422: {"description": "Invalid target type or subtype"}},
)
async def list_fields(
    target_type: str,
    db: DBDep,
    subtype: str | None = Query(default=None, description="Filter to generic + this subtype"),
    include_deleted: bool = Query(False, description="Include soft-deleted fields"),
) -> list[FieldDefinitionRead]:
    _validate_schema_target_type(target_type)
    if subtype is not None:
        await _ensure_schema_subtype_exists(db, target_type, subtype)
    q = select(FieldDefinition).where(
        FieldDefinition.target_type == target_type,
        FieldDefinition.parent_id.is_(None),  # top-level only; sub-fields embedded via children
    )
    if subtype:
        q = q.where(
            or_(FieldDefinition.target_subtype.is_(None), FieldDefinition.target_subtype == subtype)
        )
    if not include_deleted:
        q = q.where(FieldDefinition.is_deleted.is_(False))
    result = await db.execute(q.order_by(FieldDefinition.sort_order))
    top_fields = list(result.scalars().all())
    return await _embed_children(db, target_type, top_fields, include_deleted=include_deleted)


@router.get(
    "/{target_type}/reset-summary",
    response_model=SchemaResetSummary,
    dependencies=[require_role("admin")],
    summary="Count field definitions that a schema reset would soft-delete",
)
async def schema_reset_summary(
    target_type: str, db: DBDep, subtype: str | None = Query(default=None)
) -> SchemaResetSummary:
    _validate_schema_target_type(target_type)
    if subtype is not None:
        await _ensure_schema_subtype_exists(db, target_type, subtype)
    conditions = [
        FieldDefinition.target_type == target_type,
        FieldDefinition.name.notin_(["label", "idno"]),
        FieldDefinition.is_deleted.is_(False),
    ]
    if subtype is not None:
        conditions.append(FieldDefinition.target_subtype == subtype)
    deletable_fields = await db.scalar(
        select(func.count()).select_from(FieldDefinition).where(*conditions)
    )
    return SchemaResetSummary(deletable_fields=deletable_fields or 0)


@router.post(
    "/{target_type}/reset",
    response_model=SchemaResetResult,
    dependencies=[require_role("admin")],
    summary="Soft-delete all custom field definitions for a target type",
)
async def reset_schema(
    target_type: str, db: DBDep, subtype: str | None = Query(default=None)
) -> SchemaResetResult:
    _validate_schema_target_type(target_type)
    if subtype is not None:
        await _ensure_schema_subtype_exists(db, target_type, subtype)
    conditions = [
        FieldDefinition.target_type == target_type,
        FieldDefinition.name.notin_(["label", "idno"]),
        FieldDefinition.is_deleted.is_(False),
    ]
    if subtype is not None:
        conditions.append(FieldDefinition.target_subtype == subtype)
    result = await db.execute(update(FieldDefinition).where(*conditions).values(is_deleted=True))
    deleted_fields = cast("CursorResult[Any]", result).rowcount or 0
    await db.flush()
    if deleted_fields > 0:
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(db, target_type, subtype)
    _enqueue_reindex(db, target_type)
    return SchemaResetResult(deletable_fields=deleted_fields, deleted_fields=deleted_fields)


async def _validate_parent(db: DBDep, parent_id: uuid.UUID, field_type: str) -> None:
    """Validate parent_id: parent must exist, be a group field, and sub-fields cannot be groups."""
    if field_type == "group":
        raise HTTPException(
            status_code=422,
            detail="Verschachtelte Containerfelder (Gruppe in Gruppe) sind nicht erlaubt.",
        )
    result = await db.execute(
        select(FieldDefinition).where(
            FieldDefinition.id == parent_id,
            FieldDefinition.is_deleted.is_(False),
        )
    )
    parent = result.scalar_one_or_none()
    if not parent:
        raise HTTPException(status_code=404, detail="Übergeordnetes Feld nicht gefunden.")
    if parent.field_type != "group":
        raise HTTPException(
            status_code=422,
            detail="Sub-Felder können nur unter einem Containerfeld (Gruppe) angelegt werden.",
        )


@router.post(
    "",
    response_model=FieldDefinitionRead,
    status_code=201,
    dependencies=[require_role("admin")],
    summary="Create a new field definition",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Parent field not found"},
        422: {"description": "Invalid field name, target type, subtype, parent, or settings"},
    },
)
async def create_field(data: FieldDefinitionCreate, db: DBDep) -> FieldDefinitionRead:
    if not data.name or not data.name.strip():
        raise HTTPException(status_code=422, detail="Feldname darf nicht leer sein")
    # Facet values come from the public facet_all_* index fields, so a facet
    # needs a public field. show_in_detail is display only and independent: a
    # field can be filtered on without being repeated on the detail page.
    if not data.is_public:
        data.is_facet = False
    # Sub-fields (parent_id set) are embedded as `children` on their group field and are
    # never returned by the top-level schema.list() query the record list view reads from
    # (schema_admin.list_fields filters parent_id IS NULL) — show_in_list has no effect on
    # them, so never let it linger and imply a list column that will never render.
    if data.parent_id:
        data.show_in_list = False
    _validate_schema_target_type(data.target_type)
    if data.parent_id:
        await _validate_parent(db, data.parent_id, data.field_type)
    else:
        await _ensure_schema_subtype_exists(db, data.target_type, data.target_subtype)
    await _validate_field_settings(db, data)
    await _validate_unique_detail_role(db, data, exclude_id=None)
    await _check_field_name_collision(
        db,
        target_type=data.target_type,
        target_subtype=data.target_subtype,
        parent_id=data.parent_id,
        name=data.name,
    )

    # Soft-deleted Felder blockieren ihren Namen per Unique-Constraint. Statt zu kollidieren,
    # reaktiviere die alte Zeile (gleiche ID, gleiche Historie) und übernehme die neuen Werte.
    reused_conditions = [
        FieldDefinition.target_type == data.target_type,
        FieldDefinition.name == data.name,
        FieldDefinition.is_deleted.is_(True),
    ]
    if data.parent_id is not None:
        reused_conditions.append(FieldDefinition.parent_id == data.parent_id)
    else:
        reused_conditions.append(FieldDefinition.parent_id.is_(None))
        if data.target_subtype is None:
            reused_conditions.append(FieldDefinition.target_subtype.is_(None))
        else:
            reused_conditions.append(FieldDefinition.target_subtype == data.target_subtype)

    reused = await db.scalar(select(FieldDefinition).where(*reused_conditions))
    if reused is not None:
        for key, value in data.model_dump().items():
            setattr(reused, key, value)
        reused.is_deleted = False
        await db.flush()
        if reused.is_required:
            from katalon.services.schema_service import recheck_schema_incomplete

            await recheck_schema_incomplete(
                db, data.target_type, None if reused.parent_id else reused.target_subtype
            )
        _enqueue_reindex(db, data.target_type)
        return _fd_read(reused)

    field = FieldDefinition(**data.model_dump())
    db.add(field)
    try:
        await db.flush()
    except IntegrityError as exc:
        raise HTTPException(
            status_code=409,
            detail="Ein Feld mit diesem internen Namen existiert bereits für diesen Typ/Subtyp.",
        ) from exc
    if field.is_required:
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(
            db, data.target_type, None if field.parent_id else field.target_subtype
        )
    _enqueue_reindex(db, data.target_type)
    return _fd_read(field)


@router.put(
    "/{field_id}",
    response_model=FieldDefinitionRead,
    dependencies=[require_role("admin")],
    summary="Update an existing field definition",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Field definition or parent field not found"},
        422: {"description": "Invalid field name, target type, subtype, parent, or settings"},
    },
)
async def update_field(
    field_id: uuid.UUID, data: FieldDefinitionCreate, db: DBDep, current_user: CurrentUser
) -> FieldDefinitionRead:
    field, needs_reindex, recheck_scope = await _apply_field_update(
        db, field_id, data, current_user.id
    )
    if recheck_scope is not None:
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(db, field.target_type, recheck_scope[0])
    if needs_reindex:
        _enqueue_reindex(db, field.target_type)
    return _fd_read(field)


class FieldBulkUpdateItem(FieldDefinitionCreate):
    id: uuid.UUID


@router.put(
    "/{target_type}/bulk",
    response_model=list[FieldDefinitionRead],
    dependencies=[require_role("admin")],
    summary="Update several field definitions of one target type in one transaction",
    description=(
        "Applies every item with the same validation as PUT /schema/{field_id}. "
        "Either all items are saved or none (first error aborts with its status). "
        "Content-affecting changes trigger at most one reindex of the type."
    ),
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Field definition or parent field not found"},
        409: {"description": "Field name collision"},
        422: {"description": "Invalid item, or an item belongs to another target type"},
    },
)
async def bulk_update_fields(
    target_type: str, items: list[FieldBulkUpdateItem], db: DBDep, current_user: CurrentUser
) -> list[FieldDefinitionRead]:
    _validate_schema_target_type(target_type)
    if len({item.id for item in items}) != len(items):
        raise HTTPException(status_code=422, detail="Feld-IDs müssen eindeutig sein")
    updated: list[FieldDefinition] = []
    needs_reindex = False
    needs_recheck = False
    recheck_subtypes: set[str | None] = set()
    for item in items:
        if item.target_type != target_type:
            raise HTTPException(
                status_code=422,
                detail=f"Feld {item.id} gehört nicht zum Typ {target_type}",
            )
        data = FieldDefinitionCreate.model_validate(item.model_dump(exclude={"id"}))
        field, changed, recheck_scope = await _apply_field_update(
            db, item.id, data, current_user.id
        )
        updated.append(field)
        needs_reindex = needs_reindex or changed
        if recheck_scope is not None:
            needs_recheck = True
            recheck_subtypes.add(recheck_scope[0])
    if needs_recheck:
        from katalon.services.schema_service import recheck_schema_incomplete

        scope = next(iter(recheck_subtypes)) if len(recheck_subtypes) == 1 else None
        await recheck_schema_incomplete(db, target_type, scope)
    if needs_reindex:
        _enqueue_reindex(db, target_type)
    return [_fd_read(field) for field in updated]


async def _apply_field_update(
    db: DBDep, field_id: uuid.UUID, data: FieldDefinitionCreate, user_id: uuid.UUID
) -> tuple[FieldDefinition, bool, tuple[str | None] | None]:
    """Validate and apply one field update; returns (field, needs_reindex, recheck_scope)."""
    if not data.name or not data.name.strip():
        raise HTTPException(status_code=422, detail="Feldname darf nicht leer sein")
    if not data.is_public:
        data.is_facet = False
    if data.parent_id:
        data.show_in_list = False
    _validate_schema_target_type(data.target_type)
    result = await db.execute(
        select(FieldDefinition).where(
            FieldDefinition.id == field_id, FieldDefinition.is_deleted.is_(False)
        )
    )
    field = result.scalar_one_or_none()
    if not field:
        raise HTTPException(status_code=404, detail="Felddefinition nicht gefunden")
    if data.parent_id:
        await _validate_parent(db, data.parent_id, data.field_type)
    else:
        await _ensure_schema_subtype_exists(db, data.target_type, data.target_subtype)
    await _validate_field_settings(db, data, field)
    await _validate_unique_detail_role(db, data, exclude_id=field_id)
    if (
        data.name != field.name
        or data.target_subtype != field.target_subtype
        or data.parent_id != field.parent_id
    ):
        await _check_field_name_collision(
            db,
            target_type=data.target_type,
            target_subtype=data.target_subtype,
            parent_id=data.parent_id,
            name=data.name,
            exclude_id=field.id,
        )
    if data.target_subtype is None and field.target_subtype is not None and not field.parent_id:
        # A field for all subtypes shares its metadata key with every subtype.
        same_name = await db.scalar(
            select(FieldDefinition.id)
            .where(
                FieldDefinition.target_type == data.target_type,
                FieldDefinition.name == data.name,
                FieldDefinition.parent_id.is_(None),
                FieldDefinition.is_deleted.is_(False),
                FieldDefinition.id != field.id,
            )
            .limit(1)
        )
        if same_name is not None:
            raise HTTPException(
                status_code=409,
                detail=(
                    "Ein anderer Subtyp hat ein Feld mit diesem internen Namen. "
                    "Für die Erweiterung auf alle Subtypen muss der Name eindeutig sein."
                ),
            )
    moved_children: list[FieldDefinition] = []
    if data.target_subtype != field.target_subtype and not field.parent_id:
        # Values stay in record metadata under the field name; a move would hide them
        # from records of the old subtype, so only unused fields (and groups) may move.
        # Widening to all subtypes keeps every value visible and is always allowed.
        from katalon.services.schema_service import count_field_usage

        moved_children = list(
            (
                await db.execute(
                    select(FieldDefinition).where(
                        FieldDefinition.parent_id == field.id,
                        FieldDefinition.is_deleted.is_(False),
                    )
                )
            )
            .scalars()
            .all()
        )
        used = await count_field_usage(db, field)
        for child in moved_children:
            used += await count_field_usage(db, child)
        if used and data.target_subtype is not None:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Das Feld wird in {used} Datensätzen verwendet und kann nicht in einen "
                    "anderen Subtyp verschoben werden. Möglich ist die Erweiterung auf alle "
                    "Subtypen oder ein Duplikat im Ziel-Subtyp."
                ),
            )
    old_is_public = field.is_public
    old_settings = field.settings or {}
    old_is_required = field.is_required
    old_name = field.name
    old_target_subtype = field.target_subtype
    old_is_translatable = field.is_translatable
    old_is_repeatable = field.is_repeatable
    old_field_type = field.field_type
    for k, v in data.model_dump().items():
        setattr(field, k, v)
    for child in moved_children:
        child.target_subtype = data.target_subtype
    try:
        await db.flush()
    except IntegrityError as exc:
        raise HTTPException(
            status_code=409,
            detail="Ein Feld mit diesem internen Namen existiert bereits für diesen Typ/Subtyp.",
        ) from exc
    inherited_settings_changed = field.field_type == "relation" and any(
        old_settings.get(key) != field.settings.get(key)
        for key in ("target_type", "fixed_relation_type", "inherited_fields")
    )
    # Date facet buckets are materialized in the index.
    facet_granularity_changed = field.field_type == "date" and old_settings.get(
        "facet_granularity"
    ) != (field.settings or {}).get("facet_granularity")
    if old_is_translatable != field.is_translatable and not field.parent_id:
        # A field's is_translatable flag is reversible in both directions (#399):
        # existing records are reshaped in the same transaction so the schema and
        # the stored data never drift apart. Toggling on is lossless (wraps the
        # legacy plain-string value); toggling off is lossy (keeps only the
        # primary language) — the admin UI warns and asks for confirmation
        # before sending a downgrade, based on the field's usage count.
        from katalon.services.ai_service import get_admin_ai_config
        from katalon.services.schema_service import migrate_translatable_shape

        ai_config = await get_admin_ai_config(db)
        primary_language = (ai_config.supported_languages or ["de", "en"])[0]
        await migrate_translatable_shape(
            db,
            field,
            enable=field.is_translatable,
            primary_language=primary_language,
            user_id=user_id,
        )
        await db.flush()
    if old_is_repeatable != field.is_repeatable and not field.parent_id:
        # Same reversibility contract for is_repeatable (#399): scalar <-> list is
        # reshaped automatically. Enabling wraps the scalar in a single-item list
        # (lossless); disabling collapses to the first list entry — the admin UI
        # warns first when any affected record would actually lose entries.
        from katalon.services.schema_service import migrate_repeatable_shape

        await migrate_repeatable_shape(
            db, field, enable=field.is_repeatable, user_id=user_id
        )
        await db.flush()
    # is_facet toggles need no reindex: docs carry facet_all_* for every public
    # field and the portal whitelists aggregations against is_facet at query
    # time. Only content-affecting changes (visibility, inherited relation
    # settings, translatable/repeatable shape, field type) require a rebuild.
    requires_recheck = (
        old_is_required != field.is_required
        or (old_name != field.name and (old_is_required or field.is_required))
        or (old_target_subtype != field.target_subtype and (old_is_required or field.is_required))
        or (
            field.is_required
            and (old_is_translatable != field.is_translatable or old_is_repeatable != field.is_repeatable)
        )
    )
    recheck_scope: tuple[str | None] | None = None
    if requires_recheck:
        if field.parent_id is not None or old_target_subtype != field.target_subtype:
            recheck_scope = (None,)
        else:
            recheck_scope = (field.target_subtype,)
    return (
        field,
        (
            field.is_public != old_is_public
            or inherited_settings_changed
            or old_is_translatable != field.is_translatable
            or old_is_repeatable != field.is_repeatable
            or old_field_type != field.field_type
            or facet_granularity_changed
        ),
        recheck_scope,
    )


class FieldUsageResponse(BaseModel):
    field_id: uuid.UUID
    field_name: str
    target_type: str
    usage_count: int
    # Populated only when the matching `new_*` query param was supplied — the
    # frontend uses these to decide whether a pending schema change needs a
    # data-loss confirmation before it is sent (#399).
    repeatable_collapse_count: int | None = None
    type_change_risk_count: int | None = None


class FieldUsageSummaryItem(BaseModel):
    field_id: uuid.UUID
    field_name: str
    parent_id: uuid.UUID | None
    usage_count: int


@router.get(
    "/{target_type}/usage-summary",
    response_model=list[FieldUsageSummaryItem],
    dependencies=[require_role("admin")],
    summary="Get record usage counts for all fields of a target type in one scan",
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid target type"},
    },
)
async def get_type_usage_summary(target_type: str, db: DBDep) -> list[FieldUsageSummaryItem]:
    from katalon.services.schema_service import count_usage_by_field

    _validate_schema_target_type(target_type)
    counts = await count_usage_by_field(db, target_type)
    fields = (
        (
            await db.execute(
                select(FieldDefinition)
                .where(FieldDefinition.id.in_(counts))
                .order_by(FieldDefinition.sort_order, FieldDefinition.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        FieldUsageSummaryItem(
            field_id=f.id, field_name=f.name, parent_id=f.parent_id, usage_count=counts[f.id]
        )
        for f in fields
    ]


@router.get(
    "/{field_id}/usage",
    response_model=FieldUsageResponse,
    dependencies=[require_role("admin")],
    summary="Get record usage count for a field definition, optionally previewing the impact of a pending reconfiguration",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Field definition not found"},
    },
)
async def get_field_usage(
    field_id: uuid.UUID,
    db: DBDep,
    new_is_repeatable: bool | None = Query(
        default=None,
        description="If False and the field is currently repeatable, also returns repeatable_collapse_count.",
    ),
    new_field_type: str | None = Query(
        default=None,
        description="If different from the field's current type, also returns type_change_risk_count.",
    ),
) -> FieldUsageResponse:
    from katalon.services.schema_service import (
        count_field_type_change_risk,
        count_field_usage,
        count_repeatable_collapse_loss,
    )

    result = await db.execute(
        select(FieldDefinition).where(FieldDefinition.id == field_id)
    )
    field = result.scalar_one_or_none()
    if not field:
        raise HTTPException(status_code=404, detail="Felddefinition nicht gefunden")
    usage_count = await count_field_usage(db, field)
    repeatable_collapse_count = (
        await count_repeatable_collapse_loss(db, field)
        if new_is_repeatable is False and field.is_repeatable
        else None
    )
    type_change_risk_count = (
        await count_field_type_change_risk(db, field, new_field_type)
        if new_field_type is not None and new_field_type != field.field_type
        else None
    )
    return FieldUsageResponse(
        field_id=field.id,
        field_name=field.name,
        target_type=field.target_type,
        usage_count=usage_count,
        repeatable_collapse_count=repeatable_collapse_count,
        type_change_risk_count=type_change_risk_count,
    )


@router.delete(
    "/{field_id}",
    status_code=204,
    dependencies=[require_role("admin")],
    summary="Soft-delete a field definition",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Field definition not found"},
        422: {"description": "Field 'label'/'idno' is a system field and cannot be deleted"},
    },
)
async def delete_field(
    field_id: uuid.UUID,
    db: DBDep,
    current_user: CurrentUser,
    purge_data: bool = Query(
        default=False,
        description="If True, also deletes all values for this field from existing records.",
    ),
) -> None:
    result = await db.execute(
        select(FieldDefinition).where(
            FieldDefinition.id == field_id, FieldDefinition.is_deleted.is_(False)
        )
    )
    field = result.scalar_one_or_none()
    if not field:
        raise HTTPException(status_code=404, detail="Felddefinition nicht gefunden")
    if field.name in ("label", "idno"):
        raise HTTPException(
            status_code=422,
            detail=f"Das Feld '{field.name}' ist ein Systemfeld und kann nicht gelöscht werden.",
        )
    field.is_deleted = True
    if field.field_type == "group":
        await db.execute(
            update(FieldDefinition)
            .where(FieldDefinition.parent_id == field.id)
            .values(is_deleted=True)
        )
    target_type = field.target_type

    if purge_data:
        from katalon.services.schema_service import purge_field_data

        await purge_field_data(db, field, user_id=current_user.id)

    await db.flush()
    if field.is_required or field.field_type == "group":
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(
            db, target_type, None if field.parent_id else field.target_subtype
        )
    _enqueue_reindex(db, target_type)



@router.post(
    "/{field_id}/restore",
    response_model=FieldDefinitionRead,
    dependencies=[require_role("admin")],
    summary="Restore a soft-deleted field definition",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Deleted field definition not found"},
        422: {"description": "Parent group field is deleted or detail_role conflict"},
    },
)
async def restore_field(
    field_id: uuid.UUID,
    db: DBDep,
    restore_children: bool = Query(
        default=True, description="If True and field is a group, also restores its subfields"
    ),
) -> FieldDefinitionRead:
    result = await db.execute(
        select(FieldDefinition).where(
            FieldDefinition.id == field_id, FieldDefinition.is_deleted.is_(True)
        )
    )
    field = result.scalar_one_or_none()
    if not field:
        raise HTTPException(status_code=404, detail="Gelöschte Felddefinition nicht gefunden")

    # If field is a sub-field, verify its parent group exists and is active
    if field.parent_id is not None:
        parent = await db.get(FieldDefinition, field.parent_id)
        if not parent or parent.is_deleted:
            parent_name = parent.name if parent else ""
            raise HTTPException(
                status_code=422,
                detail=f"Das übergeordnete Feld '{parent_name}' ist gelöscht. Bitte stellen Sie zuerst das übergeordnete Feld wieder her.",
            )

    # Validate detail role uniqueness against active fields
    await _validate_unique_detail_role(db, field, exclude_id=field.id)

    # Validate field name collision against active fields
    await _check_field_name_collision(
        db,
        target_type=field.target_type,
        target_subtype=field.target_subtype,
        parent_id=field.parent_id,
        name=field.name,
        exclude_id=field.id,
    )

    field.is_deleted = False

    # If group field, re-activate children
    if field.field_type == "group" and restore_children:
        await db.execute(
            update(FieldDefinition)
            .where(FieldDefinition.parent_id == field.id)
            .values(is_deleted=False)
        )

    target_type = field.target_type
    await db.flush()
    if field.is_required or field.field_type == "group":
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(
            db, target_type, None if field.parent_id else field.target_subtype
        )
    _enqueue_reindex(db, target_type)

    children_reads = []
    if field.field_type == "group":
        sub_res = await db.execute(
            select(FieldDefinition)
            .where(
                FieldDefinition.target_type == target_type,
                FieldDefinition.parent_id == field.id,
                FieldDefinition.is_deleted.is_(False),
            )
            .order_by(FieldDefinition.sort_order)
        )
        children_reads = [_fd_read(c) for c in sub_res.scalars().all()]

    return _fd_read(field, children=children_reads)


@router.delete(
    "/{field_id}/hard",
    status_code=204,
    dependencies=[require_role("admin")],
    summary="Permanently hard-delete a field definition",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Field definition not found"},
        409: {"description": "Field is still in use by existing records"},
        422: {"description": "System fields cannot be deleted"},
    },
)
async def hard_delete_field(field_id: uuid.UUID, db: DBDep) -> None:
    from katalon.services.schema_service import count_field_usage

    result = await db.execute(select(FieldDefinition).where(FieldDefinition.id == field_id))
    field = result.scalar_one_or_none()
    if not field:
        raise HTTPException(status_code=404, detail="Felddefinition nicht gefunden")
    if field.name in ("label", "idno"):
        raise HTTPException(
            status_code=422,
            detail=f"Das Feld '{field.name}' ist ein Systemfeld und kann nicht endgültig gelöscht werden.",
        )

    usage_count = await count_field_usage(db, field)
    if usage_count > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Feld kann nicht endgültig gelöscht werden: Es wird noch in {usage_count} Datensätzen verwendet. Bitte bereinigen Sie die Felddaten zuerst.",
        )

    if field.field_type == "group":
        sub_res = await db.execute(
            select(FieldDefinition).where(FieldDefinition.parent_id == field.id)
        )
        for sf in sub_res.scalars().all():
            sub_usage = await count_field_usage(db, sf)
            if sub_usage > 0:
                raise HTTPException(
                    status_code=409,
                    detail=f"Feldgruppe kann nicht endgültig gelöscht werden: Das Unterfeld '{sf.name}' wird noch in {sub_usage} Datensätzen verwendet.",
                )

    target_type = field.target_type
    was_required_or_group = field.is_required or field.field_type == "group"
    scope_subtype = None if field.parent_id else field.target_subtype
    await db.delete(field)
    await db.flush()
    if was_required_or_group:
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(db, target_type, scope_subtype)
    _enqueue_reindex(db, target_type)


@router.post(
    "/{field_id}/duplicate",
    response_model=FieldDefinitionRead,
    status_code=201,
    dependencies=[require_role("admin")],
    summary="Duplicate a field definition including sub-fields if group",
    responses={
        403: {"description": "Insufficient permissions"},
        404: {"description": "Field definition not found"},
    },
)
async def duplicate_field(field_id: uuid.UUID, db: DBDep) -> FieldDefinitionRead:
    result = await db.execute(
        select(FieldDefinition).where(
            FieldDefinition.id == field_id, FieldDefinition.is_deleted.is_(False)
        )
    )
    field = result.scalar_one_or_none()
    if not field:
        raise HTTPException(status_code=404, detail="Felddefinition nicht gefunden")

    all_names_result = await db.execute(
        select(FieldDefinition.name).where(
            FieldDefinition.target_type == field.target_type,
            (
                FieldDefinition.target_subtype.is_(None)
                if field.target_subtype is None
                else FieldDefinition.target_subtype == field.target_subtype
            ),
        )
    )
    used_names = set(all_names_result.scalars().all())

    def _next_unique_name(base: str, used: set[str]) -> str:
        candidate = f"{base}_copy"
        counter = 2
        while candidate in used:
            candidate = f"{base}_copy_{counter}"
            counter += 1
        used.add(candidate)
        return candidate

    new_name = _next_unique_name(field.name, used_names)

    new_label = dict(field.label or {})
    if new_label.get("de"):
        new_label["de"] = f"{new_label['de']} (Kopie)"
    elif "de" not in new_label:
        new_label["de"] = f"{field.name} (Kopie)"

    if new_label.get("en"):
        new_label["en"] = f"{new_label['en']} (Copy)"
    elif "en" not in new_label:
        new_label["en"] = f"{field.name} (Copy)"

    for lang, val in list(new_label.items()):
        if lang not in ("de", "en") and isinstance(val, str) and val:
            new_label[lang] = f"{val} (Copy)"

    max_sort = await db.scalar(
        select(func.coalesce(func.max(FieldDefinition.sort_order), 0)).where(
            FieldDefinition.target_type == field.target_type,
            (
                FieldDefinition.target_subtype.is_(None)
                if field.target_subtype is None
                else FieldDefinition.target_subtype == field.target_subtype
            ),
            (
                FieldDefinition.parent_id.is_(None)
                if field.parent_id is None
                else FieldDefinition.parent_id == field.parent_id
            ),
        )
    )
    new_sort_order = max(field.sort_order + 1, (max_sort or 0) + 1)

    new_field = FieldDefinition(
        target_type=field.target_type,
        target_subtype=field.target_subtype,
        name=new_name,
        label=new_label,
        help_text=copy.deepcopy(field.help_text or {}),
        field_type=field.field_type,
        is_required=field.is_required,
        is_repeatable=field.is_repeatable,
        is_translatable=field.is_translatable,
        is_searchable=field.is_searchable,
        sort_order=new_sort_order,
        settings=copy.deepcopy(field.settings or {}),
        show_in_detail=field.show_in_detail,
        show_in_list=field.show_in_list,
        detail_slot=field.detail_slot,
        detail_role="none" if field.detail_role == "description" else field.detail_role,
        is_public=field.is_public,
        is_facet=field.is_facet,
        parent_id=field.parent_id,
    )
    db.add(new_field)
    await db.flush()

    cloned_children: list[FieldDefinition] = []
    if field.field_type == "group":
        children_result = await db.execute(
            select(FieldDefinition)
            .where(
                FieldDefinition.parent_id == field.id,
                FieldDefinition.is_deleted.is_(False),
            )
            .order_by(FieldDefinition.sort_order)
        )
        original_children = list(children_result.scalars().all())
        for child in original_children:
            child_name = _next_unique_name(child.name, used_names)
            child_label = dict(child.label or {})
            if child_label.get("de"):
                child_label["de"] = f"{child_label['de']} (Kopie)"
            if child_label.get("en"):
                child_label["en"] = f"{child_label['en']} (Copy)"
            new_child = FieldDefinition(
                target_type=child.target_type,
                target_subtype=child.target_subtype,
                name=child_name,
                label=child_label,
                help_text=copy.deepcopy(child.help_text or {}),
                field_type=child.field_type,
                is_required=child.is_required,
                is_repeatable=child.is_repeatable,
                is_translatable=child.is_translatable,
                is_searchable=child.is_searchable,
                sort_order=child.sort_order,
                settings=copy.deepcopy(child.settings or {}),
                show_in_detail=child.show_in_detail,
                show_in_list=child.show_in_list,
                detail_slot=child.detail_slot,
                detail_role="none" if child.detail_role == "description" else child.detail_role,
                is_public=child.is_public,
                is_facet=child.is_facet,
                parent_id=new_field.id,
            )
            db.add(new_child)
            cloned_children.append(new_child)
        await db.flush()

    if new_field.is_required or any(c.is_required for c in cloned_children):
        from katalon.services.schema_service import recheck_schema_incomplete

        await recheck_schema_incomplete(
            db, field.target_type, None if field.parent_id else field.target_subtype
        )
    _enqueue_reindex(db, field.target_type)
    children_read = [_fd_read(c) for c in cloned_children] if field.field_type == "group" else []
    return _fd_read(new_field, children_read)


@router.post(
    "/relation-counterparts",
    response_model=list[RelationCounterpart],
    dependencies=[require_role("admin")],
    summary="Find relation fields that model the opposite direction of a planned relation field",
    description=(
        "Heuristic hint for the schema editor: a field X -> Y is suspicious when a relation field "
        "Y -> X already exists. A NULL subtype matches every subtype. Nothing is blocked."
    ),
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid target type"},
    },
)
async def relation_counterparts(
    data: RelationCounterpartRequest, db: DBDep
) -> list[RelationCounterpart]:
    from katalon.services.schema_service import find_counter_direction_relation_fields

    _validate_schema_target_type(data.target_type)
    _validate_schema_target_type(data.relation_target_type)
    fields = await find_counter_direction_relation_fields(
        db,
        owner_type=data.target_type,
        owner_subtype=data.target_subtype,
        target_type=data.relation_target_type,
        target_subtype=data.relation_target_subtype,
        exclude_field_id=data.exclude_field_id,
    )
    parent_ids = {f.parent_id for f in fields if f.parent_id}
    parents = (
        {
            p.id: p.name
            for p in (
                await db.execute(select(FieldDefinition).where(FieldDefinition.id.in_(parent_ids)))
            )
            .scalars()
            .all()
        }
        if parent_ids
        else {}
    )
    return [
        RelationCounterpart(
            id=f.id,
            name=f.name,
            label=f.label or {},
            target_subtype=f.target_subtype,
            relation_target_subtype=(f.settings or {}).get("target_subtype") or None,
            parent_name=parents.get(f.parent_id) if f.parent_id else None,
        )
        for f in fields
    ]


async def _resolve_named_vocabularies(
    db: DBDep, settings: dict[str, Any], *, create: bool
) -> dict[str, Any]:
    """Replace vocabulary names in field settings by ids so schema files are portable.

    ``vocabulary: <name>`` becomes ``vocabulary_id`` (a missing term vocabulary is created);
    a ``relation_type_vocab`` that is not an id is looked up as a relation vocabulary by name.
    """
    out = dict(settings)
    name = out.pop("vocabulary", None)
    if name:
        vocab = (
            await db.execute(select(Vocabulary).where(Vocabulary.name == str(name)))
        ).scalar_one_or_none()
        if vocab is None and create:
            vocab = Vocabulary(name=str(name), kind="term")
            db.add(vocab)
            await db.flush()
        if vocab is not None:
            out["vocabulary_id"] = str(vocab.id)
    ref = out.get("relation_type_vocab")
    if ref:
        try:
            uuid.UUID(str(ref))
        except ValueError:
            vocab = (
                await db.execute(
                    select(Vocabulary).where(Vocabulary.name == str(ref), Vocabulary.kind == "relation")
                )
            ).scalar_one_or_none()
            if vocab is None:
                raise HTTPException(
                    status_code=422, detail=f"Relationstyp-Vokabular '{ref}' existiert nicht."
                ) from None
            out["relation_type_vocab"] = str(vocab.id)
    return out


async def _ensure_relation_types(db: DBDep, entries: list[Any]) -> None:
    """Create relation types listed in a schema file (into the ``relation_types`` vocabulary)."""
    vocab = (
        await db.execute(select(Vocabulary).where(Vocabulary.name == "relation_types"))
    ).scalar_one_or_none()
    if vocab is None:
        raise HTTPException(status_code=422, detail="Vokabular 'relation_types' fehlt.")
    for entry in entries:
        if not isinstance(entry, dict) or not str(entry.get("term") or "").strip():
            raise HTTPException(status_code=422, detail="relation_types: 'term' fehlt.")
        term = str(entry["term"]).strip()
        exists = (
            await db.execute(
                select(VocabularyTerm.id).where(
                    VocabularyTerm.vocabulary_id == vocab.id, VocabularyTerm.term == term
                )
            )
        ).first()
        if exists:
            continue
        db.add(
            VocabularyTerm(
                vocabulary_id=vocab.id,
                term=term,
                label=entry.get("label") or {},
                inverse_label=entry.get("inverse_label") or {},
                applies_from=entry.get("applies_from") or [],
                applies_to=entry.get("applies_to") or [],
            )
        )
    await db.flush()


# Display and visibility flags a schema file may carry; missing keys keep the model defaults.
_IMPORT_OPTIONAL_FLAGS = (
    "is_translatable",
    "is_searchable",
    "show_in_detail",
    "show_in_list",
    "detail_slot",
    "detail_role",
    "is_public",
    "is_facet",
)


@router.post(
    "/import",
    response_model=ImportResult,
    status_code=200,
    dependencies=[require_role("admin")],
    summary="Import field definitions from a YAML or JSON file",
    responses={
        403: {"description": "Insufficient permissions"},
        422: {"description": "File could not be parsed or has an invalid format"},
    },
)
async def import_schema(
    file: UploadFile,
    db: DBDep,
    dry_run: bool = Query(False, description="Preview changes without writing to DB"),
    overwrite: bool = Query(False, description="Overwrite existing fields"),
) -> ImportResult:
    """Import field definitions from a YAML or JSON file.

    One record type per document (``target_type`` + ``fields``) or several in ``schemas``:

      relation_types:                  # optional; created in the relation_types vocabulary
        - {term: found_at, label: {de: Fundort}, applies_from: [object], applies_to: [place]}
      schemas:
        - target_type: object
          fields:
            - name: material
              field_type: vocab
              settings: {vocabulary: material}          # by name, created if missing
            - name: masse
              field_type: group
              is_repeatable: true
              children:                                  # sub-fields of a group
                - {name: wert, field_type: number}
            - name: fundort
              field_type: relation
              settings: {target_type: place, relation_type_vocab: relation_types,
                         fixed_relation_type: found_at}
    """
    content = await file.read()
    try:
        filename = file.filename or ""
        if filename.endswith(".yaml") or filename.endswith(".yml"):
            data = yaml.safe_load(content)
        else:
            data = json.loads(content)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Datei konnte nicht geparst werden: {exc}")

    if isinstance(data, dict) and isinstance(data.get("schemas"), list):
        documents = data["schemas"]
    elif isinstance(data, dict) and "target_type" in data and "fields" in data:
        documents = [data]
    else:
        raise HTTPException(
            status_code=422,
            detail="Ungültiges Format. Erwartet: {target_type, fields: [...]} oder {schemas: [...]}",
        )
    # A dry run still creates vocabularies/relation types (fields validate against them) but
    # inside a savepoint that is rolled back at the end.
    savepoint = await db.begin_nested() if dry_run else None
    if isinstance(data.get("relation_types"), list):
        await _ensure_relation_types(db, data["relation_types"])

    created = updated = skipped = 0
    errors: list[str] = []
    result_fields: list[FieldDefinition] = []

    for document in documents:
        if not isinstance(document, dict) or "target_type" not in document:
            raise HTTPException(status_code=422, detail="Jedes Schema braucht 'target_type'.")
        target_type: str = document["target_type"]
        _validate_schema_target_type(target_type)
        raw_fields: list[Any] = document.get("fields", [])
        if not isinstance(raw_fields, list):
            raise HTTPException(status_code=422, detail="'fields' muss eine Liste sein")

        # Load existing fields (by target_type + name) for upsert logic
        existing_result = await db.execute(
            select(FieldDefinition).where(FieldDefinition.target_type == target_type)
        )
        all_existing = list(existing_result.scalars().all())
        existing_map: dict[tuple[str | None, str], FieldDefinition] = {
            (f.target_subtype, f.name): f for f in all_existing if f.parent_id is None
        }
        child_map: dict[tuple[uuid.UUID, str], FieldDefinition] = {
            (f.parent_id, f.name): f for f in all_existing if f.parent_id is not None
        }

        async def upsert(
            raw: Any,
            idx: int,
            parent: FieldDefinition | None,
            target_type: str = target_type,
            existing_map: dict[tuple[str | None, str], FieldDefinition] = existing_map,
            child_map: dict[tuple[uuid.UUID, str], FieldDefinition] = child_map,
        ) -> FieldDefinition | None:
            nonlocal created, updated, skipped
            if not isinstance(raw, dict):
                errors.append(f"Feld #{idx}: kein Objekt")
                return None
            name = str(raw.get("name", "")).strip()
            if not name:
                errors.append(f"Feld #{idx}: 'name' fehlt oder leer")
                return None

            field_data = FieldDefinitionCreate(
                target_type=target_type,
                target_subtype=raw.get("target_subtype"),
                name=name,
                label=raw.get("label", {}),
                help_text=raw.get("help_text", {}),
                field_type=raw.get("field_type", "text"),
                is_required=raw.get("is_required", False),
                is_repeatable=raw.get("is_repeatable", False),
                sort_order=raw.get("sort_order", idx),
                settings=await _resolve_named_vocabularies(
                    db, raw.get("settings", {}), create=True
                ),
                parent_id=parent.id if parent is not None else None,
                **{k: raw[k] for k in _IMPORT_OPTIONAL_FLAGS if k in raw},
            )
            # Same normalisation as create_field: facets need a public field, sub-fields
            # never show as list columns.
            if not field_data.is_public:
                field_data.is_facet = False
            if parent is not None:
                field_data.show_in_list = False
            await _ensure_schema_subtype_exists(db, target_type, field_data.target_subtype)
            await _validate_field_settings(db, field_data)

            existing = (
                child_map.get((parent.id, name)) if parent is not None
                else existing_map.get((field_data.target_subtype, name))
            )
            await _validate_unique_detail_role(
                db, field_data, exclude_id=existing.id if existing is not None else None
            )
            if existing is not None:
                if not overwrite:
                    skipped += 1
                    result_fields.append(existing)
                    return existing
                if not dry_run:
                    for k, v in field_data.model_dump().items():
                        setattr(existing, k, v)
                    existing.is_deleted = False
                updated += 1
                result_fields.append(existing)
                return existing
            # Explicit id/is_deleted: a dry run never flushes, yet the result is serialised.
            field = FieldDefinition(**field_data.model_dump(), id=uuid.uuid4(), is_deleted=False)
            if not dry_run:
                db.add(field)
                await db.flush()
            created += 1
            result_fields.append(field)
            return field

        for idx, raw in enumerate(raw_fields):
            field = await upsert(raw, idx, None)
            children = raw.get("children") if isinstance(raw, dict) else None
            if field is not None and children:
                if field.field_type != "group":
                    errors.append(f"Feld '{field.name}': 'children' nur bei field_type group")
                    continue
                for child_idx, child in enumerate(children):
                    await upsert(child, child_idx, field)
        if not dry_run:
            await db.flush()
            from katalon.services.schema_service import recheck_schema_incomplete

            await recheck_schema_incomplete(db, target_type)
            _enqueue_reindex(db, target_type)

    if savepoint is not None:
        await savepoint.rollback()
    return ImportResult(
        created=created,
        updated=updated,
        skipped=skipped,
        errors=errors,
        fields=[_fd_read(f) for f in result_fields],
    )


def _export_field(f: FieldDefinitionRead, vocab_names: dict[str, str]) -> dict[str, Any]:
    """One field in the import file format, with vocabulary ids replaced by names."""
    out = f.model_dump(
        mode="json", exclude={"id", "is_deleted", "target_type", "parent_id", "children"}
    )
    if out["target_subtype"] is None:
        del out["target_subtype"]
    settings = out["settings"]
    vocab_id = settings.pop("vocabulary_id", None)
    if vocab_id:
        # Unknown ids stay ids; the import accepts both.
        if str(vocab_id) in vocab_names:
            settings["vocabulary"] = vocab_names[str(vocab_id)]
        else:
            settings["vocabulary_id"] = vocab_id
    ref = settings.get("relation_type_vocab")
    if ref and str(ref) in vocab_names:
        settings["relation_type_vocab"] = vocab_names[str(ref)]
    if f.field_type == "group":
        out["children"] = [_export_field(c, vocab_names) for c in f.children]
    return out


@router.get(
    "/{target_type}/export",
    dependencies=[require_role("admin")],
    summary="Export field definitions of a target type as a YAML file for the schema import",
    responses={
        200: {"content": {"application/x-yaml": {}}, "description": "Schema file"},
        403: {"description": "Insufficient permissions"},
        422: {"description": "Invalid target type or subtype"},
    },
)
async def export_schema(
    target_type: str,
    db: DBDep,
    subtype: str | None = Query(default=None, description="Generic fields + this subtype"),
) -> Response:
    """Active fields (soft-deleted ones are left out) in the format ``POST /schema/import`` reads."""
    fields = await list_fields(target_type, db, subtype=subtype, include_deleted=False)
    vocab_names = {
        str(vid): name for vid, name in (await db.execute(select(Vocabulary.id, Vocabulary.name)))
    }
    content = yaml.safe_dump(
        {"target_type": target_type, "fields": [_export_field(f, vocab_names) for f in fields]},
        allow_unicode=True,
        sort_keys=False,
    )
    suffix = f"-{re.sub(r'[^A-Za-z0-9_-]', '_', subtype)}" if subtype else ""
    return Response(
        content=content,
        media_type="application/x-yaml",
        headers={"Content-Disposition": f'attachment; filename="schema-{target_type}{suffix}.yaml"'},
    )


@router.post(
    "/ai-assist",
    response_model=SchemaAiAssistResponse,
    dependencies=[require_role("admin")],
    summary="Chat with the AI schema assistant to draft new field definitions",
    responses={
        403: {"description": "Insufficient permissions"},
        409: {"description": "AI assistance disabled or not fully configured"},
        422: {"description": "Invalid target type/subtype or malformed AI response"},
        429: {"description": "AI token usage limit exceeded"},
        502: {"description": "AI provider request failed"},
    },
)
async def ai_assist_schema(
    data: SchemaAiAssistRequest, db: DBDep, current_user: CurrentUser
) -> SchemaAiAssistResponse:
    _validate_schema_target_type(data.target_type)
    if data.target_subtype is not None:
        await _ensure_schema_subtype_exists(db, data.target_type, data.target_subtype)
    result = await schema_chat(
        db,
        user_id=current_user.id,
        target_type=data.target_type,
        subtype=data.target_subtype,
        messages=[m.model_dump() for m in data.messages],
    )
    return SchemaAiAssistResponse.model_validate(result)
