# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (c) 2026 Karl Krägelin

import io
from types import SimpleNamespace

import openpyxl

from katalon.services.importer_service import (
    _cluster_values,
    apply_mapping,
    detect_delimiter,
    dry_run,
    parse_csv,
    parse_excel,
)


def _make_xlsx(headers: list[str], rows: list[list]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(headers)
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_parse_excel_basic() -> None:
    data = _make_xlsx(["title", "creator"], [["Foto 1", "Maier"], ["Foto 2", "Huber"]])
    headers, rows = parse_excel(data)
    assert headers == ["title", "creator"]
    assert len(rows) == 2
    assert rows[0]["title"] == "Foto 1"
    assert rows[1]["creator"] == "Huber"


def test_parse_excel_empty_sheet() -> None:
    wb = openpyxl.Workbook()
    buf = io.BytesIO()
    wb.save(buf)
    headers, rows = parse_excel(buf.getvalue())
    assert headers == []
    assert rows == []


def test_detect_delimiter_comma() -> None:
    assert detect_delimiter("a,b,c\n1,2,3") == ","


def test_detect_delimiter_semicolon() -> None:
    assert detect_delimiter("a;b;c\n1;2;3") == ";"


def test_parse_csv_basic() -> None:
    content = b"title,creator\nFoto 1,Maier\nFoto 2,Huber\n"
    headers, rows = parse_csv(content)
    assert headers == ["title", "creator"]
    assert len(rows) == 2
    assert rows[0]["title"] == "Foto 1"


def test_apply_mapping() -> None:
    rows = [{"title": "Foto 1", "creator": "Maier"}]
    mapping = {"title": "title", "creator": "photographer"}
    records, idnos = apply_mapping(rows, mapping)
    # Without field_defs, fields are treated as non-repeatable -> plain string
    assert records[0]["title"] == "Foto 1"
    assert records[0]["photographer"] == "Maier"
    assert idnos[0] is None


def test_apply_mapping_with_split_transform_repeatable() -> None:
    """Split transform with is_repeatable=True should produce a list."""
    rows = [{"languages": "Deutsch, Englisch, Französisch"}]
    mapping = {"languages": {"target": "languages", "transforms": [{"type": "split", "delimiter": ",", "filter_empty": True}]}}
    # Mock field_defs with is_repeatable=True
    class MockField:
        field_type = "text"
        is_repeatable = True
    records, idnos = apply_mapping(rows, mapping, {"languages": MockField()})
    assert records[0]["languages"] == ["Deutsch", "Englisch", "Französisch"]


def test_apply_mapping_geo_field() -> None:
    geo = SimpleNamespace(field_type="geo", is_repeatable=False)
    records, _ = apply_mapping(
        [{"pos": "52.52, 13.405"}, {"pos": "kaputt"}, {"pos": "91, 0"}],
        {"pos": {"target": "fundort"}},
        {"fundort": geo},
    )
    assert records[0]["fundort"] == {"lat": 52.52, "lon": 13.405}
    assert "fundort" not in records[1]
    assert "fundort" not in records[2]


def test_apply_mapping_to_container_subfields() -> None:
    group_id = object()
    group = SimpleNamespace(id=group_id, name="name", field_type="group", parent_id=None)
    first = SimpleNamespace(id=object(), name="vorname", field_type="text", parent_id=group_id)
    last = SimpleNamespace(id=object(), name="nachname", field_type="text", parent_id=group_id)
    records, _ = apply_mapping(
        [{"first": "Peter", "last": "Müller"}],
        {"first": {"target": "name.vorname"}, "last": {"target": "name.nachname"}},
        {"name": group, "vorname": first, "nachname": last},
    )
    assert records == [{"name": [{"vorname": "Peter", "nachname": "Müller"}]}]


def test_apply_mapping_to_repeated_container_subfields() -> None:
    group_id = object()
    group = SimpleNamespace(id=group_id, name="name", field_type="group", parent_id=None)
    first = SimpleNamespace(id=object(), name="vorname", field_type="text", parent_id=group_id)
    last = SimpleNamespace(id=object(), name="nachname", field_type="text", parent_id=group_id)
    records, _ = apply_mapping(
        [{"first": ["Peter", "Anna"], "last": ["Müller", "Schmidt"]}],
        {"first": {"target": "name.vorname"}, "last": {"target": "name.nachname"}},
        {"name": group, "vorname": first, "nachname": last},
    )
    assert records == [{"name": [{"vorname": "Peter", "nachname": "Müller"}, {"vorname": "Anna", "nachname": "Schmidt"}]}]


def test_dry_run_rejects_uneven_container_repetitions() -> None:
    group_id = object()
    group = SimpleNamespace(id=group_id, name="name", field_type="group", parent_id=None, is_required=False)
    first = SimpleNamespace(id=object(), name="vorname", field_type="text", parent_id=group_id, is_required=False)
    last = SimpleNamespace(id=object(), name="nachname", field_type="text", parent_id=group_id, is_required=False)
    result = dry_run(
        [{"first": ["Peter", "Anna"], "last": ["Müller"]}],
        {"first": {"target": "name.vorname"}, "last": {"target": "name.nachname"}},
        {"name": group, "vorname": first, "nachname": last},
    )
    assert result["errors"] == [{"row": 2, "message": "Container 'name': Subfelder haben unterschiedlich viele Wiederholungen"}]


def test_apply_mapping_with_xml_repeated_element_list_value() -> None:
    """XmlFormat.parse() returns a list for repeated elements even when mapped
    to a non-repeatable field; apply_mapping must not crash on list values.
    Regression for AttributeError: 'list' object has no attribute 'strip'.
    """
    rows = [{"title": ["Foto 1", "Foto 1 (Alt)"], "idno_col": ["OBJ-1"]}]
    mapping = {"title": "title", "idno_col": "__idno__"}
    records, idnos = apply_mapping(rows, mapping)
    assert records[0]["title"] == "Foto 1"
    assert idnos[0] == "OBJ-1"


def test_apply_mapping_with_dict_target() -> None:
    rows = [{"title": "Foto 1"}]
    mapping = {"title": {"target": "title"}}
    records, idnos = apply_mapping(rows, mapping)
    assert records[0]["title"] == "Foto 1"


def test_apply_mapping_combines_source_columns() -> None:
    rows = [{"measurementType": "Länge", "measurementUnit": "mm", "measurementValue": "120.0"}]
    mapping = {
        "measurementValue": {
            "target": "measurements",
            "transforms": [{
                "type": "combine",
                "sources": ["measurementType", "measurementValue", "measurementUnit"],
                "template": "{0}: {1}{2}",
            }],
        },
    }
    records, idnos = apply_mapping(rows, mapping)
    assert records[0]["measurements"] == "Länge: 120.0mm"
    assert idnos[0] is None


def test_apply_transforms_replace() -> None:
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("Hello World", [{"type": "replace", "search": "World", "replace": "Katalon", "case_sensitive": True}])
    assert result == ["Hello Katalon"]


def test_apply_transforms_regex_extract() -> None:
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("Jahr: 1996", [{"type": "regex_extract", "pattern": r"\d{4}", "group": 0}])
    assert result == ["1996"]


def test_apply_transforms_vocab_map() -> None:
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("DE", [{"type": "vocab_map", "vocab_map": {"DE": "Deutsch", "EN": "Englisch"}, "strict": False}])
    assert result == ["Deutsch"]


def test_apply_transforms_expression() -> None:
    from katalon.services.importer_service import apply_transforms
    # Jinja2 syntax
    result = apply_transforms("hello", [{"type": "expression", "expression": "{{ value | upper }}"}])
    assert result == ["HELLO"]
    # Backward compat: bare ${value} still works
    result2 = apply_transforms("world", [{"type": "expression", "expression": "prefix_${value}_suffix"}])
    assert result2 == ["prefix_world_suffix"]


def test_apply_transforms_pipeline() -> None:
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("  a, b, c  ", [
        {"type": "trim"},
        {"type": "split", "delimiter": ",", "filter_empty": True},
    ])
    assert result == ["a", "b", "c"]


def test_apply_transforms_vocab_map_strict_drops_unknown() -> None:
    """vocab_map with strict=True drops values not in the map."""
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("XX", [{"type": "vocab_map", "vocab_map": {"DE": "Deutsch"}, "strict": True}])
    assert result == []


def test_apply_transforms_vocab_map_strict_passes_known() -> None:
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("DE", [{"type": "vocab_map", "vocab_map": {"DE": "Deutsch"}, "strict": True}])
    assert result == ["Deutsch"]


def test_apply_transforms_regex_extract_invalid_pattern() -> None:
    """Invalid regex pattern falls back to original value instead of crashing."""
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("hello", [{"type": "regex_extract", "pattern": "[invalid("}])
    assert result == ["hello"]


def test_apply_transforms_expression_multiple_placeholders() -> None:
    """Jinja2 expression with value referenced multiple times."""
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("hi", [{"type": "expression", "expression": "{{ value }}-{{ value | upper }}"}])
    assert result == ["hi-HI"]


def test_apply_transforms_split_empty_delimiter_returns_original() -> None:
    """Empty delimiter is a no-op — returns the original value unchanged."""
    from katalon.services.importer_service import apply_transforms
    result = apply_transforms("a;b;c", [{"type": "split", "delimiter": ""}])
    assert result == ["a;b;c"]


def test_apply_mapping_non_string_cell_value_does_not_crash() -> None:
    """Regression for #327: numeric/bool cell values (e.g. from Excel) must not
    crash string transforms like trim/split."""
    rows = [{"year": 1996, "flag": True}]
    mapping = {
        "year": {"target": "year", "transforms": [{"type": "trim"}]},
        "flag": {"target": "flag", "transforms": [{"type": "split", "delimiter": ","}]},
    }
    records, _ = apply_mapping(rows, mapping)
    assert records[0]["year"] == "1996"
    assert records[0]["flag"] == "True"


def test_apply_transforms_reverse_name_expression_stays_single_value() -> None:
    """Regression for #327: 'Umdrehen' reorders around the separator but must
    not split the result into multiple repeatable values."""
    from katalon.services.importer_service import apply_transforms
    expression = "{{ value.split(',')[1] | trim }} {{ value.split(',')[0] | trim }}"
    result = apply_transforms("Müller, Peter", [{"type": "expression", "expression": expression}])
    assert result == ["Peter Müller"]


def test_dry_run_no_errors() -> None:
    rows = [{"title": "Foto 1"}]
    mapping = {"title": "title"}
    result = dry_run(rows, mapping)
    assert result["total"] == 1
    assert result["valid"] == 1
    assert result["errors"] == []


def test_dry_run_idno_card_satisfies_required_idno() -> None:
    idno_field = SimpleNamespace(id=object(), name="idno", field_type="text", parent_id=None, is_required=True)
    result = dry_run([{"ID": "x_1"}], {"ID": {"target": "__idno__"}}, {"idno": idno_field})
    assert not any("Pflichtfelder nicht gemappt" in w["message"] for w in result["warnings"])


def test_dry_run_auto_idno_does_not_report_idno_unmapped() -> None:
    idno_field = SimpleNamespace(id=object(), name="idno", field_type="text", parent_id=None, is_required=True, is_repeatable=False)
    label_field = SimpleNamespace(id=object(), name="label", field_type="text", parent_id=None, is_required=True, is_repeatable=False)
    result = dry_run([{"Titel": "a"}], {"Titel": {"target": "label"}}, {"idno": idno_field, "label": label_field})
    assert not any("Pflichtfelder nicht gemappt" in w["message"] for w in result["warnings"])
    assert result["errors"] == []


def test_dry_run_idno_card_checks_the_id_column_not_metadata() -> None:
    idno_field = SimpleNamespace(id=object(), name="idno", field_type="text", parent_id=None, is_required=True, is_repeatable=False)
    label_field = SimpleNamespace(id=object(), name="label", field_type="text", parent_id=None, is_required=False, is_repeatable=False)
    mapping = {"ID": {"target": "__idno__"}, "Titel": {"target": "label"}}
    result = dry_run(
        [{"ID": "x_1", "Titel": "a"}, {"ID": "", "Titel": "b"}],
        mapping,
        {"idno": idno_field, "label": label_field},
    )
    assert [e["message"] for e in result["errors"]] == ["Pflichtfeld 'idno' ist leer"]
    assert result["errors"][0]["row"] == 3


def test_dry_run_empty_mapping() -> None:
    rows = [{"title": "Foto 1"}]
    mapping: dict = {}
    result = dry_run(rows, mapping)
    assert result["errors"][0]["row"] == 2  # row 1 is the header; first data row is row 2


def test_cluster_values_groups_typo_variants() -> None:
    counts = {"Berlin": 5, "berlin": 2, "Brlin": 1, "Hamburg": 3}
    clusters = _cluster_values(counts)
    assert len(clusters) == 1
    cluster = clusters[0]
    assert cluster["canonical"] == "Berlin"  # most frequent wins
    assert set(cluster["variants"]) == {"Berlin", "berlin", "Brlin"}
    assert cluster["counts"] == {"Berlin": 5, "berlin": 2, "Brlin": 1}


def test_cluster_values_no_singletons() -> None:
    counts = {"Berlin": 5, "Hamburg": 3, "Munich": 1}
    assert _cluster_values(counts) == []


def test_cluster_values_respects_max_cluster_size() -> None:
    counts = {f"aaaaaaaaa{i}": 1 for i in range(20)}
    clusters = _cluster_values(counts, threshold=0.5, max_cluster_size=4)
    assert all(len(c["variants"]) <= 4 for c in clusters)


def test_dry_run_vocab_clusters_suggests_canonical_value() -> None:
    rows = [
        {"place": "Berlin"},
        {"place": "Berlin"},
        {"place": "berlin"},
        {"place": "Brlin"},
    ]
    mapping = {"place": {"target": "place", "transforms": []}}
    field_defs = {
        "place": SimpleNamespace(field_type="vocab", label={"de": "Ort"}, is_required=False, is_repeatable=False),
    }
    result = dry_run(rows, mapping, field_defs)
    assert "place" in result["vocab_clusters"]
    cluster = result["vocab_clusters"]["place"][0]
    assert cluster["canonical"] == "Berlin"
    assert set(cluster["variants"]) == {"Berlin", "berlin", "Brlin"}


def test_dry_run_clusters_pending_vocab_field() -> None:
    """On-the-fly fields are merged into the dry-run as transient field defs with
    settings=None (never flushed). Clustering must tolerate that shape."""
    rows = [{"genre": v} for v in ("Electronic", "Electronic", "electronic", "Electronik")]
    mapping = {"genre": {"target": "genre", "transforms": []}}
    pending = SimpleNamespace(
        field_type="vocab", label={"de": "Genre"},
        is_required=False, is_repeatable=False, settings=None,
    )
    result = dry_run(rows, mapping, {"genre": pending})
    cluster = result["vocab_clusters"]["genre"][0]
    assert cluster["canonical"] == "Electronic"
    assert set(cluster["variants"]) == {"Electronic", "electronic", "Electronik"}


def _fd(name: str, field_type: str, *, is_repeatable: bool = False) -> SimpleNamespace:
    return SimpleNamespace(
        id=object(),
        name=name,
        field_type=field_type,
        is_required=False,
        is_repeatable=is_repeatable,
        parent_id=None,
        label={"de": name},
    )


def test_apply_mapping_coerces_url_field() -> None:
    rows = [{"link": "https://example.org/a", "links": "https://example.org/b"}]
    field_defs = {
        "link": _fd("link", "url"),
        "links": _fd("links", "url", is_repeatable=True),
    }
    records, _ = apply_mapping(rows, {"link": "link", "links": "links"}, field_defs)
    assert records[0]["link"] == {"value": "https://example.org/a", "label": ""}
    assert records[0]["links"] == [{"value": "https://example.org/b", "label": ""}]


def test_apply_mapping_url_subfields_use_url_object_shape() -> None:
    group_id = object()
    group = SimpleNamespace(id=group_id, name="links", field_type="group", parent_id=None)
    link = SimpleNamespace(id=object(), name="link", field_type="url", parent_id=group_id)
    note = SimpleNamespace(id=object(), name="note", field_type="text", parent_id=group_id)
    records, _ = apply_mapping(
        [{"url": ["https://a.org"], "note": ["A", "B"]}],
        {"url": {"target": "links.link"}, "note": {"target": "links.note"}},
        {"links": group, "link": link, "note": note},
    )
    # Second instance has no URL: left out instead of an empty string.
    assert records == [
        {"links": [{"link": {"value": "https://a.org", "label": ""}, "note": "A"}, {"note": "B"}]}
    ]


def test_apply_mapping_multiple_columns_into_repeatable_field() -> None:
    field = SimpleNamespace(id=object(), name="genre", field_type="vocab", is_repeatable=True, parent_id=None)
    rows = [{"G1": "Action", "G2": " Simulation", "G3": " Action"}, {"G1": "", "G2": " Arcade", "G3": ""}]
    mapping = {"G1": "genre", "G2": "genre", "G3": "genre"}
    result, _ = apply_mapping(rows, mapping, {"genre": field})
    assert result[0]["genre"] == ["Action", "Simulation"]
    assert result[1]["genre"] == ["Arcade"]


def test_apply_mapping_multiple_columns_into_group_child() -> None:
    group_id = object()
    group = SimpleNamespace(id=group_id, name="name", field_type="group", parent_id=None)
    child = SimpleNamespace(id=object(), name="vorname", field_type="text", parent_id=group_id)
    fields = {"name": group, "name.vorname": child}
    result, _ = apply_mapping([{"A": "Anna", "B": "Bert"}], {"A": "name.vorname", "B": "name.vorname"}, fields)
    assert result[0]["name"] == [{"vorname": "Anna"}, {"vorname": "Bert"}]


def test_dry_run_empty_stat_counts_rows_not_columns() -> None:
    rows = [{"T": "x", "G1": "A", "G2": "", "G3": ""}] * 3 + [{"T": "x", "G1": "", "G2": "", "G3": ""}] * 7
    mapping = {"T": "title", "G1": "genre", "G2": "genre", "G3": "genre"}
    result = dry_run(rows, mapping)
    message = next(w["message"] for w in result["warnings"] if "genre" in w["message"])
    assert "in 7 von 10 Zeilen (70%) leer" in message


def test_apply_mapping_url_field_with_label_selector() -> None:
    rows = [
        {
            "rights_uri": "https://example.org/licenses/restricted/",
            "rights_text": "Nutzungsrechte eingeschränkt.",
        },
        {
            "rights_uri": "https://example.org/licenses/open/",
            "rights_text": "",
        },
    ]
    field_defs = {"rechte_uri": _fd("rechte_uri", "url")}
    mapping = {
        "rights_uri": {"target": "rechte_uri", "label_selector": "rights_text"},
    }
    records, _ = apply_mapping(rows, mapping, field_defs)
    assert records[0]["rechte_uri"] == {
        "value": "https://example.org/licenses/restricted/",
        "label": "Nutzungsrechte eingeschränkt.",
    }
    assert records[1]["rechte_uri"] == {
        "value": "https://example.org/licenses/open/",
        "label": "",
    }
    # Dry run produces the exact same preview shape as apply_mapping (worker).
    preview = dry_run(rows, mapping, field_defs)["preview"]
    assert preview == records


def test_apply_mapping_repeatable_url_pairs_labels_by_position() -> None:
    rows = [
        {
            "uris": ["https://example.org/1", "https://example.org/2", "https://example.org/3"],
            "labels": ["Erste", "", "Dritte"],
        },
        {
            "uris": ["https://example.org/a", "https://example.org/b"],
            "labels": ["Nur eins"],
        },
    ]
    field_defs = {"links": _fd("links", "url", is_repeatable=True)}
    mapping = {"uris": {"target": "links", "label_selector": "labels"}}
    records, _ = apply_mapping(rows, mapping, field_defs)
    assert records[0]["links"] == [
        {"value": "https://example.org/1", "label": "Erste"},
        {"value": "https://example.org/2", "label": ""},
        {"value": "https://example.org/3", "label": "Dritte"},
    ]
    assert records[1]["links"] == [
        # Unequal counts: the position of the missing label is unknown.
        {"value": "https://example.org/a", "label": ""},
        {"value": "https://example.org/b", "label": ""},
    ]


def test_apply_mapping_group_url_subfield_with_label_selector() -> None:
    group_id = object()
    group = SimpleNamespace(id=group_id, name="rights", field_type="group", parent_id=None)
    link = SimpleNamespace(id=object(), name="uri", field_type="url", parent_id=group_id)
    records, _ = apply_mapping(
        [
            {
                "u": ["https://example.org/r1", "https://example.org/r2"],
                "l": ["Recht 1", "Recht 2"],
            }
        ],
        {"u": {"target": "rights.uri", "label_selector": "l"}},
        {"rights": group, "uri": link},
    )
    assert records == [
        {
            "rights": [
                {"uri": {"value": "https://example.org/r1", "label": "Recht 1"}},
                {"uri": {"value": "https://example.org/r2", "label": "Recht 2"}},
            ]
        }
    ]


def test_importer_mapping_entry_normalizes_optional_label_selector() -> None:
    from katalon.api.v1.importer import MappingEntry, _normalize_mapping

    # Saved templates without label_selector stay valid and clean.
    legacy = _normalize_mapping({"col": {"target": "rechte_uri"}})
    assert legacy == {"col": {"target": "rechte_uri", "transforms": []}}

    # MappingEntry with label_selector preserves it in normalized dict.
    entry = MappingEntry(target="rechte_uri", label_selector="rights_text")
    assert _normalize_mapping({"col": entry}) == {
        "col": {"target": "rechte_uri", "transforms": [], "label_selector": "rights_text"}
    }
    assert _normalize_mapping({"col": {"target": "rechte_uri", "label_selector": "rights_text"}}) == {
        "col": {"target": "rechte_uri", "transforms": [], "label_selector": "rights_text"}
    }
