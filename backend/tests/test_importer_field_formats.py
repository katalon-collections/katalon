# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

from types import SimpleNamespace

import pytest
from pymarc import Field, Indicators, Record, Subfield

from katalon.services import importer_service
from katalon.services.importer import FieldFormatError, parse_file


def _marc_field(tag: str, indicators: str, *subfields: tuple[str, str]) -> Field:
    return Field(
        tag=tag,
        indicators=Indicators(*indicators),
        subfields=[Subfield(code, value) for code, value in subfields],
    )


def _marc_bytes() -> bytes:
    first = Record()
    first.add_field(Field(tag="001", data="1001"))
    first.add_field(_marc_field("245", "10", ("a", "Über Bücher"), ("c", "Müller")))
    first.add_field(_marc_field("264", " 1", ("a", "Berlin")))
    first.add_field(_marc_field("700", "1 ", ("a", "Ohne Rolle")))
    first.add_field(_marc_field("700", "1 ", ("a", "Mit Rolle"), ("4", "edt")))
    second = Record()
    second.add_field(Field(tag="001", data="1002"))
    second.add_field(_marc_field("264", " 4", ("c", "1999")))
    return first.as_marc() + second.as_marc()


def test_marc_binary_fields_repeats_and_indicators():
    headers, rows, fmt = parse_file("export.mrc", _marc_bytes())

    assert fmt.source_type == "marc"
    assert [row["001"] for row in rows] == ["1001", "1002"]
    assert rows[0]["245$a"] == "Über Bücher"
    # slots stay paired across repeated fields
    assert rows[0]["700$a"] == ["Ohne Rolle", "Mit Rolle"]
    assert rows[0]["700$4"] == ["", "edt"]
    # indicator selectors only where a tag has differing indicators
    assert rows[0]["264_#1$a"] == "Berlin"
    assert rows[1]["264_#4$c"] == "1999"
    assert "245_10$a" not in headers


def test_marc_utf8_wins_over_leader_flag():
    content = bytearray(_marc_bytes())
    content[9:10] = b" "  # leader claims MARC-8, bytes are UTF-8

    _, rows, _ = parse_file("export.mrc", bytes(content))

    assert rows[0]["245$a"] == "Über Bücher"


def test_marc_binary_reports_broken_record():
    content = _marc_bytes()
    with pytest.raises(FieldFormatError, match="Datensatz 2"):
        parse_file("export.mrc", content[:-20])


def test_marcmaker():
    content = (
        "=LDR  00000nam a2200000 a 4500\r\n=001  1\r\n=008  800101\\\\de\r\n"
        "=245  10$aKosten in {dollar}$bÜbersicht\r\n\r\n=001  2\r\n=245  10$aZwei\r\n"
    ).encode()

    _, rows, fmt = parse_file("export.mrk", content)

    assert fmt.source_type == "marc"
    assert rows[0]["245$a"] == "Kosten in $"
    assert rows[0]["245$b"] == "Übersicht"
    assert rows[0]["008"] == "800101  de"
    assert rows[1]["001"] == "2"


@pytest.mark.parametrize(
    "content",
    [
        # normalized
        "003@ \x1f01\x1e021A \x1faTítel $5\x1e028C/01 \x1faA\x1e\n003@ \x1f02\x1e\n",
        # binary
        "003@ \x1f01\x1e021A \x1faTítel $5\x1e028C/01 \x1faA\x1e\x1d003@ \x1f02\x1e\x1d",
        # import format
        "\x1d\n\x1e003@ \x1f01\n\x1e021A \x1faTítel $5\n\x1e028C/01 \x1faA\n"
        "\x1d\n\x1e003@ \x1f02\n",
        # plain
        "003@ $01\n021A $aTítel $$5\n028C/01 $aA\n\n003@ $02\n",
    ],
    ids=["normalized", "binary", "import", "plain"],
)
def test_pica_serialisations(content: str):
    _, rows, fmt = parse_file("export.pp", content.encode())

    assert fmt.source_type == "pica"
    assert [row["003@$0"] for row in rows] == ["1", "2"]
    assert rows[0]["021A$a"] == "Títel $5"
    assert rows[0]["028C/01$a"] == "A"


def test_pica_reports_unreadable_line():
    with pytest.raises(FieldFormatError, match="Datensatz 1"):
        parse_file("export.txt", b"003@ $01\nkaputt\n")


def test_allegro_base_file_with_subrecords():
    content = (
        b"\x0100 a1\x0020 \xaaDie\xaa Natur\x0040 M\x81ller\x0040 Sch\x94n\x00"
        b"\x0201 1\x0020 Band eins\x0025 Zusatz\x00\x0201 2\x0020 Band zwei\x00\r\n"
        b"\x0100 a2\x00245\x1faTitel\x1fbRest\x0030aSchlagwort\x00\r\n"
    )

    _, rows, fmt = parse_file("export.alg", content)

    assert fmt.source_type == "allegro"
    assert fmt.detect_encoding(content) == "cp437"
    assert rows[0]["#00"] == "a1"
    assert rows[0]["#20"] == "¬Die¬ Natur"
    assert rows[0]["#40"] == ["Müller", "Schön"]
    assert rows[0]["1/#20"] == ["Band eins", "Band zwei"]
    assert rows[0]["1/#25"] == ["Zusatz", ""]
    assert rows[1]["#245$a"] == "Titel"
    assert rows[1]["#245$b"] == "Rest"
    assert rows[1]["#30a"] == "Schlagwort"


def test_allegro_external_file():
    content = (
        "  sortierzeile\r\n#00 a1\r\n#20 Beiträge zur\r\n Erkenntnistheorie\r\n"
        "#01 1=Bd. 1\r\n#20 Band\r\n#00 a2\r\n#20 Zwei\r\n\r\n#20 Drei\r\n"
    ).encode("cp1252")

    _, rows, fmt = parse_file("export.adt", content)

    assert fmt.source_type == "allegro"
    assert [row["#20"] for row in rows] == ["Beiträge zur Erkenntnistheorie", "Zwei", "Drei"]
    assert rows[0]["1/#20"] == "Band"


def test_allegro_forced_encoding():
    _, rows, _ = parse_file("export.adt", "#00 1\n#20 Öl\n".encode("cp850"), "cp850")
    assert rows[0]["#20"] == "Öl"


def test_tabular_files_keep_their_parser():
    for filename, content in [("a.csv", b"#20 x,b\n1,2\n"), ("a.tsv", b"001  a\tb\n1\t2\n")]:
        _, _, fmt = parse_file(filename, content)
        assert type(fmt).__name__ == "CsvFormat"


def test_group_children_stay_paired_when_a_slot_is_empty():
    group = SimpleNamespace(id=1, name="person", field_type="group", parent_id=None)
    name = SimpleNamespace(id=2, name="name", field_type="text", parent_id=1)
    role = SimpleNamespace(id=3, name="role", field_type="text", parent_id=1)

    records, _ = importer_service.apply_mapping(
        [{"700$a": ["A", "B", ""], "700$4": ["", "edt", ""]}],
        {"700$a": "person.name", "700$4": "person.role"},
        {"person": group, "name": name, "role": role},
    )

    assert records[0]["person"] == [{"name": "A", "role": ""}, {"name": "B", "role": "edt"}]
