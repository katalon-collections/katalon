# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""allegro-C base files (.alg) and external text files (.adt, .cdt).

Base file: a record starts with 0x01, every field ends with 0x00, the record ends
with CR LF; 0x02 onwards start sub-records. External file: one field per line as
``#<category> <text>``, continuation lines start with a blank.

Category numbers depend on the database configuration; they are passed through as
selectors (``#20``, ``#30a``). Sub-record fields are prefixed with their level
(``1/#20``) and hold one slot per sub-record.
"""

import re
from collections.abc import Iterator

from .field_format import FieldFormat, FieldFormatError, FieldRecord

_SUBFIELD = "\x1f"  # shown as "▼" in allegro
_EXTERNAL = re.compile(rb"^(\xef\xbb\xbf)?(?:(?:[ \t][^\r\n]*)?\r?\n)*#\d{2}[0-9A-Za-z]{0,3}[ \t]")
_LINE = re.compile(r"^#(\S+)[ \t]?(.*)$")
# Categories that open a record respectively a sub-record in the common schemes
_RECORD_START = "00"
_SUBRECORD_START = "01"
# Letters that are umlauts and sharp s in DOS code pages / in Windows-1252
_DOS_UMLAUTS = bytes([0x81, 0x84, 0x8E, 0x94, 0x99, 0x9A, 0xE1])
_ANSI_UMLAUTS = bytes([0xC4, 0xD6, 0xDC, 0xDF, 0xE4, 0xF6, 0xFC])


def _count(content: bytes, chars: bytes) -> int:
    return len(content) - len(content.translate(None, chars))


def _pairs(prefix: str, category: str, text: str) -> list[tuple[str, str]]:
    # 0x14 ("¶") separates values inside a field; keep it visible for a split transform.
    text = text.replace("\x14", "\u00b6")
    base = f"{prefix}#{category}"
    head, *subfields = text.split(_SUBFIELD)
    pairs = [(base, head)] if head.strip() else []
    return pairs + [(f"{base}${part[0]}", part[1:]) for part in subfields if part]


class AllegroFormat(FieldFormat):
    source_type = "allegro"

    def _matches(self, content: bytes, filename: str) -> bool:
        if content.startswith(b"\x01") or filename.endswith(".alg"):
            return b"\x00" in content[:65536]
        return bool(_EXTERNAL.match(content[:4096]))

    def detect_encoding(self, content: bytes) -> str:
        try:
            content.decode("utf-8-sig")
        except UnicodeDecodeError:
            dos = _count(content, _DOS_UMLAUTS) > _count(content, _ANSI_UMLAUTS)
            return "cp437" if dos else "windows-1252"
        return "utf-8"

    def _records(self, content: bytes) -> Iterator[FieldRecord]:
        if b"\x00" in content:
            yield from self._base_file(content)
        else:
            yield from self._external_file(content)

    def _base_file(self, content: bytes) -> Iterator[FieldRecord]:
        # Split into lines before decoding: CR LF only occurs at record ends.
        encoding = self.encoding or self.detect_encoding(content)
        reader = type(self)(encoding)
        for number, raw in enumerate(content.split(b"\r\n"), start=1):
            if not raw.strip(b"\x1a "):
                continue
            # The first byte of a file may precede the first record.
            start = raw.find(b"\x01")
            if start < 0:
                raise FieldFormatError(f"allegro-Datensatz {number}: Satzanfang (0x01) fehlt")
            record: FieldRecord = []
            prefix, subrecord = "", 0
            for chunk in reader._text(raw[start + 1 :]).split("\x00"):
                marker = re.match(r"^([\x02-\x07])", chunk)
                if marker:
                    level = ord(marker.group(1)) - 1
                    prefix, subrecord = f"{level}/", subrecord + 1
                    chunk = chunk[1:]
                if not chunk:
                    continue
                # Three positions for the category: two digits plus letter or blank.
                category, text = chunk[:3].strip(), chunk[3:]
                group = f"{prefix}{subrecord}" if prefix else category
                if prefix and record and record[-1][0] == group:
                    record[-1][1].extend(_pairs(prefix, category, text))
                else:
                    record.append((group, _pairs(prefix, category, text)))
            yield _merge_subrecords(record)

    def _external_file(self, content: bytes) -> Iterator[FieldRecord]:
        fields: list[tuple[str, list[str]]] = []
        records: list[list[tuple[str, list[str]]]] = []

        def close() -> None:
            if fields:
                records.append(list(fields))
                fields.clear()

        for number, line in enumerate(self._text(content).split("\n"), start=1):
            if not line.strip():
                close()
            elif match := _LINE.match(line):
                category, text = match.groups()
                if category == _RECORD_START:
                    close()
                fields.append((category, [text]))
            elif line[0] in " \t":
                if fields:  # otherwise an indented sort line in front of a record
                    fields[-1][1].append(line)
            else:
                raise FieldFormatError(
                    f"allegro-Datei, Zeile {number}: Feld muss mit # beginnen: {line[:60]!r}"
                )
        close()

        for parsed in records:
            record: FieldRecord = []
            prefix, subrecord = "", 0
            for category, lines in parsed:
                if category == _SUBRECORD_START:
                    prefix, subrecord = "1/", subrecord + 1
                text = "".join(lines).replace("\u25bc", _SUBFIELD)
                group = f"{prefix}{subrecord}" if prefix else category
                pairs = _pairs(prefix, category, text)
                if prefix and record and record[-1][0] == group:
                    record[-1][1].extend(pairs)
                else:
                    record.append((group, pairs))
            yield _merge_subrecords(record)


def _merge_subrecords(record: FieldRecord) -> FieldRecord:
    """Put all sub-records of one level into one group, one occurrence each."""
    return [
        (group.split("/")[0] + "/" if "/" in group else group, pairs) for group, pairs in record
    ]
