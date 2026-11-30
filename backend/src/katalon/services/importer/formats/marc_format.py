# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""MARC 21: exchange format (ISO 2709) and MARCMaker line format (.mrk).

MARCXML goes through the generic XML import.
"""

import re
from collections.abc import Iterator
from typing import cast

from pymarc import MARCMakerReader, MARCReader, Record

from .encoding import decode
from .field_format import FieldFormat, FieldFormatError, FieldRecord

# Leader: 5 digits record length ... entry map "4500" at position 20
_ISO2709 = re.compile(rb"^\d{5}.{15}45", re.DOTALL)
_MRK = re.compile(rb"^(\xef\xbb\xbf)?\s*=(LDR|\d{3})  ")


def _is_utf8(content: bytes) -> bool:
    """Non-ASCII bytes forming valid UTF-8. Pure ASCII may carry MARC-8 escape sequences."""
    if content.isascii():
        return False
    try:
        content.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def _indicator(value: str) -> str:
    return "#" if value in (" ", "\\", "") else value


class MarcFormat(FieldFormat):
    source_type = "marc"

    def _matches(self, content: bytes, filename: str) -> bool:
        head = content[:200].lstrip()
        return bool(_ISO2709.match(head) or _MRK.match(head))

    def _binary(self, content: bytes) -> Iterator[Record]:
        # MARC-8 or UTF-8 by leader position 9; UTF-8 bytes win over a wrong or
        # differently defined leader (e.g. UNIMARC).
        content = content.rstrip(b"\r\n\x1a ")
        reader = MARCReader(content, to_unicode=True, force_utf8=_is_utf8(content))
        for number, record in enumerate(reader, start=1):
            if record is None:
                raise FieldFormatError(
                    f"MARC-Datensatz {number} ist fehlerhaft: {reader.current_exception}"
                )
            yield record

    def _maker(self, content: bytes) -> Iterator[Record]:
        text = decode(content).replace("\r\n", "\n")
        chunks = [c.strip("\n") for c in re.split(r"\n\s*\n", text) if c.strip()]
        for number, chunk in enumerate(chunks, start=1):
            try:
                yield cast(Record, next(MARCMakerReader(chunk)))
            except Exception as exc:
                raise FieldFormatError(f"MARC-Datensatz {number} ist fehlerhaft: {exc}") from exc

    def _records(self, content: bytes) -> Iterator[FieldRecord]:
        maker = bool(_MRK.match(content[:200]))
        records = list(self._maker(content) if maker else self._binary(content))

        # Indicator selectors only for tags that carry different indicators in this file.
        seen: dict[str, set[tuple[str, str]]] = {}
        for record in records:
            for field in record.fields:
                if field.indicators is not None:
                    first, second = field.indicators
                    seen.setdefault(field.tag, set()).add(
                        (_indicator(first), _indicator(second))
                    )
        mixed = {tag for tag, combos in seen.items() if len(combos) > 1}

        def value(text: str) -> str:
            return text.replace("{dollar}", "$") if maker else text

        for record in records:
            fields: FieldRecord = [("LDR", [("LDR", str(record.leader))])]
            for field in record.fields:
                if field.indicators is None:  # control field
                    data = field.data or ""
                    if maker:
                        data = value(data).replace("\\", " ")
                    fields.append((field.tag, [(field.tag, data)]))
                    continue
                prefixes = [field.tag]
                if field.tag in mixed:
                    first, second = field.indicators
                    prefixes.append(f"{field.tag}_{_indicator(first)}{_indicator(second)}")
                fields.append(
                    (
                        field.tag,
                        [
                            (f"{prefix}${sub.code}", value(sub.value))
                            for prefix in prefixes
                            for sub in field.subfields
                        ],
                    )
                )
            yield fields
