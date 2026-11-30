---
type: Decision
title: Importer — feldbasierte Formate als flache Selektoren
description: MARC 21, PICA+ und allegro-C liefern dieselben flachen Zeilen wie der XML-Import; Wiederholungen werden ausgerichtete Listen, formatspezifische Bedeutung bleibt im Mapping.
tags: [importer, architektur, marc, pica, allegro]
timestamp: 2026-11-30T00:00:00Z
---

# Kontext

Bibliotheks- und Archivdaten liegen oft als Feld-/Unterfeldformate vor (MARC 21 nach
ISO 2709 oder MARCMaker, PICA+, allegro-C). MARCXML ist bereits über den XML-Import
abgedeckt.

# Entscheidung

1. Jedes Format ist eine `FieldFormat`-Unterklasse und liefert flache Selektoren
   (`245$a`, `021A$a`, `#20`). Mapping, Transforms, Dry-Run und Worker bleiben gemeinsam.
2. Wiederholte Felder werden Listen mit einem Platz je Feldvorkommen; fehlende
   Unterfelder bleiben leere Plätze, und Gruppenfelder erhalten diese Plätze.
3. MARC-Indikatoren erscheinen als Zusatzselektor (`264_#1$c`) nur bei Feldern, die in
   der Datei unterschiedliche Indikatoren tragen.
4. allegro-Kategorien werden unverändert durchgereicht, da ihre Bedeutung an der
   Datenbankkonfiguration hängt. Untersätze erhalten ein Stufenpräfix (`1/#20`) und
   bleiben Teil des Hauptsatzes.
5. MARC wird mit `pymarc` gelesen (ISO 2709, MARC-8, MARCMaker). Gültige UTF-8-Bytes haben
   Vorrang vor der Leader-Angabe. PICA+ und allegro haben
   eigene kleine Parser.
6. Ein fehlerhafter Datensatz bricht den Upload mit Datensatznummer ab, damit der Import
   vollständig bleibt.

# Begründung

Ein Baummodell hätte Mapping-UI, Transforms und Worker verdoppelt. Flache Selektoren
decken die Zuordnung ab, die ausgerichteten Listen erhalten die Zusammengehörigkeit
innerhalb wiederholter Felder.

Grenzen: Ein innerhalb desselben Feldvorkommens wiederholtes Unterfeld verschiebt die
Plätze dieses Selektors. PICA3 ist eine Erfassungsansicht mit Satzzeichen statt
Unterfeldern und gehört nicht zum Umfang. allegro-OstWest-Sonderzeichen jenseits von
CP437/CP850 benötigen Ersetzungs-Transforms. allegro-`.alg` wird mit dreistelligen
Kategorien gelesen (A-Format und MARC-artige Schemata).

# Citations

[1] `backend/src/katalon/services/importer/formats/field_format.py`
[2] allegro-C Systemhandbuch 34, Kap. 0.2.2: https://www.allegro-c.de/doku/handb34.pdf
[3] Beispieldatei: https://www.allegro-c.de/files/alg/vs.alg
[4] Issue https://github.com/karkraeg/Katalon/issues/375
