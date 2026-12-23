# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx

from .authority import AuthorityHit, AuthoritySource

_RECONCILE = "https://services.getty.edu/vocab/reconcile/"
_RECORD = "https://vocab.getty.edu/aat/{id}.json"
# AAT concept IDs of the label languages, in order of preference.
_LANGUAGES = (("de", "300388344"), ("en", "300388277"))
_PREFERRED_TERM = "300404670"


def _as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else [value] if value else []


def _has_type(entries: Any, aat_id: str) -> bool:
    return any(str(e.get("id", "")).endswith(f"/{aat_id}") for e in _as_list(entries))


def _is_preferred(name: dict[str, Any], language_id: str) -> bool:
    return any(
        _has_type(a.get("assigned"), _PREFERRED_TERM)
        and _has_type(a.get("influenced_by"), language_id)
        for a in _as_list(name.get("attributed_by"))
    )


def _label(record: dict[str, Any]) -> tuple[str, str | None]:
    """Preferred German term of a Linked.Art record, else the English one."""
    names = [
        n for n in _as_list(record.get("identified_by"))
        if n.get("type") == "Name" and n.get("content")
    ]
    for lang, language_id in _LANGUAGES:
        in_language = [n for n in names if _has_type(n.get("language"), language_id)]
        if in_language:
            best = next(
                (n for n in in_language if _is_preferred(n, language_id)), in_language[0]
            )
            return str(best["content"]), lang
    return str(record.get("_label") or ""), None


class AATAdapter(AuthoritySource):
    source_id = "aat"

    async def search(self, query: str, limit: int = 10) -> list[AuthorityHit]:
        queries = {"q0": {"query": query, "type": "/aat", "limit": limit}}
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            r = await client.get(_RECONCILE, params={"queries": json.dumps(queries)})
            r.raise_for_status()
            results = r.json().get("q0", {}).get("result", [])
            # Reconcile only returns English names; the record carries the German term.
            return list(await asyncio.gather(*(self._enrich(client, row) for row in results)))

    async def _enrich(self, client: httpx.AsyncClient, row: dict[str, Any]) -> AuthorityHit:
        external_id = str(row.get("id", "")).split("/")[-1]
        try:
            hit = await self._fetch(client, external_id)
        except (httpx.HTTPError, ValueError):
            hit = None
        return hit or self._hit(external_id, str(row.get("name", "")), "en")

    async def fetch(self, external_id: str) -> AuthorityHit | None:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            return await self._fetch(client, external_id)

    async def _fetch(self, client: httpx.AsyncClient, external_id: str) -> AuthorityHit | None:
        r = await client.get(_RECORD.format(id=external_id))
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return self._hit(external_id, *_label(r.json()))

    def _hit(self, external_id: str, label: str, lang: str | None) -> AuthorityHit:
        extra = {"uri": f"https://vocab.getty.edu/aat/{external_id}"}
        if lang:
            extra["lang"] = lang
        return AuthorityHit(
            source=self.source_id,
            external_id=external_id,
            label=label,
            description="",
            extra=extra,
        )
