# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

import pytest


class _Redis:
    def __init__(self) -> None:
        self.values: dict[str, str] = {}

    def setex(self, key: str, _ttl: int, value: str) -> None:
        self.values[key] = value

    def get(self, key: str) -> str | None:
        return self.values.get(key)


@pytest.mark.asyncio
async def test_pica_upload_runs_through_dry_run(
    async_client, auth_headers, monkeypatch: pytest.MonkeyPatch
) -> None:
    from katalon.api.v1 import importer

    redis = _Redis()
    monkeypatch.setattr(importer, "_get_redis", lambda: redis)
    content = "003@ $0123\n021A $aGrößenlehre\n044K $aA\n044K $aB\n".encode()

    upload = await async_client.post(
        "/v1/importer/upload", headers=auth_headers, files={"file": ("a.pp", content)}
    )
    assert upload.status_code == 200, upload.text
    body = upload.json()
    assert body["source_type"] == "pica"
    assert body["encoding"] == "utf-8"
    assert body["headers"] == ["003@$0", "021A$a", "044K$a"]
    assert body["preview"][0]["044K$a"] == ["A", "B"]
    assert body["samples"]["044K$a"] == ["A", "B"]

    dry_run = await async_client.post(
        "/v1/importer/dry-run",
        headers=auth_headers,
        json={
            "record_type": "object",
            "upload_id": body["upload_id"],
            "mapping": {"003@$0": {"target": "__idno__"}, "021A$a": {"target": "title"}},
            "fields_to_create": [{"name": "title", "field_type": "text"}],
        },
    )
    assert dry_run.status_code == 200, dry_run.text
    assert dry_run.json()["preview"][0]["title"] == "Größenlehre"

    broken = await async_client.post(
        "/v1/importer/upload",
        headers=auth_headers,
        files={"file": ("a.pp", b"003@ $01\nkaputt\n")},
    )
    assert broken.status_code == 422
    assert "PICA-Datensatz 1" in broken.json()["detail"]
