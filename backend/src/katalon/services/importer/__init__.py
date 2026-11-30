# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

"""Import service module with backwards-compatible wrapper functions."""

from .formats import Selector, SourceFormat, SourceRecord, get_format_for
from .formats.csv_format import CsvFormat
from .formats.excel_format import ExcelFormat
from .formats.field_format import FieldFormat, FieldFormatError


def _parse_with_headers(fmt: SourceFormat, content: bytes) -> tuple[list[str], list[dict[str, str]]]:
    if isinstance(fmt, FieldFormat):
        return fmt.read(content)
    selectors = fmt.list_selectors(content)
    rows = list(fmt.parse(content))
    headers = [s.path for s in selectors]
    if not headers and rows:
        headers = list(rows[0].keys())
    return headers, rows


def parse_csv(content: bytes) -> tuple[list[str], list[dict[str, str]]]:
    """Parse CSV content (backwards-compatible wrapper).

    Returns:
        (headers, rows) tuple as before
    """
    return _parse_with_headers(CsvFormat(), content)


def parse_excel(content: bytes) -> tuple[list[str], list[dict[str, str]]]:
    """Parse Excel content (backwards-compatible wrapper).

    Returns:
        (headers, rows) tuple as before
    """
    return _parse_with_headers(ExcelFormat(), content)


def parse_file(
    filename: str, content: bytes, encoding: str | None = None
) -> tuple[list[str], list[dict[str, str]], SourceFormat]:
    """Parse content using the format registry. ``encoding`` applies to CSV/TSV, PICA and allegro.

    Returns:
        (headers, rows, format) tuple.
    """
    fmt = get_format_for(filename, content)
    if encoding and isinstance(fmt, (CsvFormat, FieldFormat)):
        fmt = type(fmt)(encoding)
    headers, rows = _parse_with_headers(fmt, content)
    return headers, rows, fmt


__all__ = [
    "parse_csv",
    "parse_excel",
    "FieldFormat",
    "FieldFormatError",
    "parse_file",
    "get_format_for",
    "SourceFormat",
    "SourceRecord",
    "Selector",
]
