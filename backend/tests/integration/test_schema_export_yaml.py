# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

import uuid

import pytest
import yaml


async def _import(client, headers, doc: dict, **params):
    return await client.post(
        "/v1/schema/import",
        headers=headers,
        params=params,
        files={"file": ("schema.yaml", yaml.safe_dump(doc).encode(), "application/x-yaml")},
    )


async def _own_fields(client, headers, prefix: str) -> list[dict]:
    fields = (await client.get("/v1/schema/object", headers=headers)).json()
    return [f for f in fields if f["name"].startswith(prefix)]


@pytest.mark.asyncio
async def test_schema_export_roundtrips_through_import(async_client, auth_headers) -> None:
    # The test database is shared across tests: own names keep this test independent.
    p = f"exp_{uuid.uuid4().hex[:8]}_"
    relation_settings = {
        "target_type": "place",
        "relation_type_vocab": "relation_types",
        "fixed_relation_type": f"{p}found",
    }
    source = {
        "relation_types": [{"term": f"{p}found", "applies_from": ["object"], "applies_to": ["place"]}],
        "target_type": "object",
        "fields": [
            {"name": f"{p}mat", "field_type": "vocab", "settings": {"vocabulary": f"{p}vocab"}},
            {"name": f"{p}masse", "field_type": "group", "is_repeatable": True,
             "label": {"de": "Maße", "en": "Dimensions"},
             "children": [{"name": f"{p}wert", "field_type": "number"},
                          {"name": f"{p}einheit", "field_type": "text", "is_public": False}]},
            {"name": f"{p}ort", "field_type": "relation", "is_public": False, "is_facet": True,
             "show_in_list": True, "settings": relation_settings},
            {"name": f"{p}weg", "field_type": "text"},
        ],
    }
    assert (await _import(async_client, auth_headers, source)).json()["errors"] == []
    fields = {f["name"]: f for f in await _own_fields(async_client, auth_headers, p)}
    assert fields[f"{p}ort"]["is_public"] is False
    assert fields[f"{p}ort"]["is_facet"] is False  # facets need a public field
    deleted = await async_client.delete(f"/v1/schema/{fields[f'{p}weg']['id']}", headers=auth_headers)
    assert deleted.status_code in (200, 204), deleted.text
    snapshot = await _own_fields(async_client, auth_headers, p)

    res = await async_client.get("/v1/schema/object/export", headers=auth_headers)
    assert res.status_code == 200, res.text
    assert res.headers["content-disposition"] == 'attachment; filename="schema-object.yaml"'
    doc = yaml.safe_load(res.content)
    assert doc["target_type"] == "object"
    exported = {f["name"]: f for f in doc["fields"] if f["name"].startswith(p)}
    assert f"{p}weg" not in exported
    assert "id" not in exported[f"{p}masse"]
    assert [c["name"] for c in exported[f"{p}masse"]["children"]] == [f"{p}wert", f"{p}einheit"]
    assert exported[f"{p}masse"]["label"] == {"de": "Maße", "en": "Dimensions"}
    assert exported[f"{p}mat"]["settings"] == {"vocabulary": f"{p}vocab"}
    assert exported[f"{p}ort"]["is_public"] is False
    assert exported[f"{p}ort"]["settings"] == relation_settings

    # Change the schema, then restore it from the export.
    changed = {
        "target_type": "object",
        "fields": [
            {"name": f"{p}ort", "field_type": "relation", "label": {"de": "Anders"},
             "settings": relation_settings},
            {"name": f"{p}masse", "field_type": "group", "is_repeatable": True,
             "children": [{"name": f"{p}einheit", "field_type": "text"}]},
        ],
    }
    assert (await _import(async_client, auth_headers, changed, overwrite="true")).json()["errors"] == []
    assert await _own_fields(async_client, auth_headers, p) != snapshot

    roundtrip = {"target_type": "object", "fields": list(exported.values())}
    restored = await _import(async_client, auth_headers, roundtrip, overwrite="true")
    assert restored.status_code == 200, restored.text
    assert restored.json()["errors"] == []
    assert await _own_fields(async_client, auth_headers, p) == snapshot


@pytest.mark.asyncio
async def test_schema_export_rejects_unknown_type(async_client, auth_headers) -> None:
    res = await async_client.get("/v1/schema/nope/export", headers=auth_headers)
    assert res.status_code == 422
