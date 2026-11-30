# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""Shared base for field-based formats (MARC, PICA, allegro).

A parser turns each record into a list of *occurrences*: one per field in the
source, each a ``(group, [(selector, value), ...])`` pair. Flattening produces
the same ``{selector: str | list[str]}`` rows the XML import delivers.
"""

from abc import abstractmethod
from collections.abc import Iterator

from .base import Selector, SourceFormat, SourceRecord
from .encoding import decode

Occurrence = tuple[str, list[tuple[str, str]]]
FieldRecord = list[Occurrence]

_TABULAR_SUFFIXES = (".csv", ".tsv", ".xlsx", ".xml")


class FieldFormatError(ValueError):
    """A field-based file was recognised but cannot be read. The message is shown to the user."""


def flatten(record: FieldRecord) -> SourceRecord:
    """Merge repeated fields into lists.

    When a group (usually a tag) occurs several times, every selector of that group
    gets one slot per occurrence, empty where the occurrence lacks it, so that e.g.
    names and roles stay paired. A subfield repeated within one occurrence adds
    further values and shifts the pairing of that selector.
    """
    groups: dict[str, list[dict[str, list[str]]]] = {}
    for group, pairs in record:
        values: dict[str, list[str]] = {}
        for selector, value in pairs:
            values.setdefault(selector, []).append(value.strip())
        groups.setdefault(group, []).append(values)

    row: SourceRecord = {}
    for occurrences in groups.values():
        for selector in dict.fromkeys(s for occ in occurrences for s in occ):
            slots = [v for occ in occurrences for v in occ.get(selector, [""])]
            if any(slots):
                row[selector] = slots[0] if len(slots) == 1 else slots
    return row


class FieldFormat(SourceFormat):
    source_type: str

    def __init__(self, encoding: str | None = None) -> None:
        self.encoding = encoding

    def sniff(self, content: bytes, filename: str) -> bool:
        if filename.lower().endswith(_TABULAR_SUFFIXES):
            return False
        return self._matches(content, filename.lower())

    @abstractmethod
    def _matches(self, content: bytes, filename: str) -> bool:
        """Format-specific detection (``filename`` is lower-cased)."""

    @abstractmethod
    def _records(self, content: bytes) -> Iterator[FieldRecord]:
        """Yield the fields of each record."""

    def detect_encoding(self, content: bytes) -> str | None:
        """Encoding detected for formats where the user may override it, else None."""
        return None

    def _text(self, content: bytes) -> str:
        text = decode(content, self.encoding or self.detect_encoding(content))
        return text.replace("\r\n", "\n").replace("\r", "\n")

    def read(self, content: bytes) -> tuple[list[str], list[SourceRecord]]:
        rows = [row for row in map(flatten, self._records(content)) if row]
        if not rows:
            raise FieldFormatError("Die Datei enthält keine lesbaren Datensätze.")
        headers = sorted({selector for row in rows for selector in row})
        return headers, rows

    def parse(self, content: bytes) -> Iterator[SourceRecord]:
        yield from self.read(content)[1]

    def list_selectors(self, content: bytes) -> list[Selector]:
        headers, rows = self.read(content)
        return [
            Selector(
                path=h,
                label=h,
                sample="",
                kind="list" if any(isinstance(r.get(h), list) for r in rows) else "scalar",
            )
            for h in headers
        ]
