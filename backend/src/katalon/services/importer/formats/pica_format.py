# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""PICA+ in its serialisations normalized, binary, import and plain."""

import re
from collections.abc import Iterator

from .encoding import detect_encoding
from .field_format import FieldFormat, FieldFormatError, FieldRecord

_TAG = r"[012]\d{2}[A-Z@](?:/\d{2,3})?"
_CONTROL = re.compile(rb"(?:^|[\x1d\x1e\n])" + _TAG.encode() + rb" \x1f")
_PLAIN = re.compile(rb"^(\xef\xbb\xbf)?\s*" + _TAG.encode() + rb" (\$|\xc6\x92|\x83|\x9f)[0-9A-Za-z]")
_FIELD = re.compile(rf"^({_TAG}) (.*)$", re.DOTALL)
# "$$" stands for a literal dollar sign in PICA Plain
_PLAIN_SUBFIELD = re.compile(r"\$([0-9A-Za-z])((?:\$\$|[^$])*)")


class PicaFormat(FieldFormat):
    source_type = "pica"

    def _matches(self, content: bytes, filename: str) -> bool:
        head = content[:4096]
        return bool(_CONTROL.search(head) or _PLAIN.match(head))

    def detect_encoding(self, content: bytes) -> str:
        return detect_encoding(content)

    def _records(self, content: bytes) -> Iterator[FieldRecord]:
        text = self._text(content)
        if "\x1f" in text:
            # Binary and import format end records with 0x1D, normalized with a newline.
            chunks = text.split("\x1d") if "\x1d" in text else text.split("\n")
            records = [[f.strip("\n") for f in c.split("\x1e")] for c in chunks]
        else:
            records = [c.split("\n") for c in re.split(r"\n\s*\n", text)]
        number = 0
        for lines in records:
            lines = [line for line in lines if line.strip()]
            if not lines:
                continue
            number += 1
            yield [self._field(line, number) for line in lines]

    def _field(self, line: str, number: int) -> tuple[str, list[tuple[str, str]]]:
        match = _FIELD.match(line)
        if match:
            tag, data = match.groups()
            if data.startswith("\x1f"):
                subfields = [(part[0], part[1:]) for part in data.split("\x1f") if part]
            elif data.startswith("$"):
                subfields = [
                    (code, value.replace("$$", "$"))
                    for code, value in _PLAIN_SUBFIELD.findall(data)
                ]
            elif data.startswith("\u0192"):  # WinIBW download: "ƒ" marks subfields
                subfields = [(part[0], part[1:]) for part in data.split("\u0192") if part]
            else:
                subfields = []
            if subfields:
                return tag, [(f"{tag}${code}", value) for code, value in subfields]
        raise FieldFormatError(
            f"PICA-Datensatz {number}: Zeile ist kein PICA+-Feld: {line[:60]!r}"
        )
