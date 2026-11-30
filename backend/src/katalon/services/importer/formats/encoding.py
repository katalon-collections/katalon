# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""Character sets of text-based import files."""

ENCODINGS = ("utf-8", "windows-1252", "iso-8859-1", "cp437", "cp850")
_PYTHON_CODECS = {
    "utf-8": "utf-8-sig",
    "windows-1252": "cp1252",
    "iso-8859-1": "latin-1",
    "cp437": "cp437",
    "cp850": "cp850",
}


def detect_encoding(content: bytes) -> str:
    """UTF-8 (with or without BOM) if the bytes are valid, else Windows-1252, else ISO-8859-1."""
    for name in ("utf-8", "windows-1252"):
        try:
            content.decode(_PYTHON_CODECS[name])
        except UnicodeDecodeError:
            continue
        return name
    return "iso-8859-1"


def decode(content: bytes, encoding: str | None = None) -> str:
    """Decode with the chosen encoding, or the detected one. A forced encoding the bytes do
    not fit keeps working: undecodable bytes become U+FFFD, which the dry run reports."""
    name = encoding if encoding in ENCODINGS else detect_encoding(content)
    return content.decode(_PYTHON_CODECS[name], errors="replace")
