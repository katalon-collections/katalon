---
type: Decision
title: XML-Importer — generisches Parsing statt formatspezifischer Locks
description: MODS/EAD/Dublin Core werden identisch geparst, Record-Granularität ist UI-gesteuert wählbar, Upload-Limit konfigurierbar.
tags: [importer, xml, scope]
timestamp: 2026-05-22T00:00:00Z
---

# Kontext

Beim Abschluss der XML-Importer-Planung standen drei offene Fragen im
Raum, die Scope und Implementierungsaufwand direkt beeinflussten.

# Entscheidung

1. **Generisches XML-Parsing ohne Format-Lock**: MODS, EAD, Dublin Core
   etc. werden alle über denselben Mechanismus geparst — kein
   formatspezifischer Code-Pfad. `xml_format.py` bleibt dadurch simpel
   und formatagnostisch; die Interpretation der XML-Struktur passiert
   über den Element-Selector in der UI, nicht im Code.
2. **Record-Granularität ist nutzer-wählbar**: über die
   `StepXmlRecordSelector`-UI-Komponente, statt anzunehmen, welches
   XML-Element ein Record ist.
3. **Wirksames Upload-Limit** `importer_max_upload_size_mb` (Standard 500 MB) im Backend. Die
   nginx-Grenzen liegen höher; Streaming-Uploads für größere Dateien sind
   auf Issue #204 verschoben.

Namespace-Strategie: intern Clark-Notation (`{uri}local`), für UI-Labels
menschenlesbares `prefix:local`.

# Begründung

Format-spezifische Parser hätten mit jedem neuen Institutions-Exportformat
neuen Code gebraucht — nicht skalierbar für einen Importer, der beliebige
GLAM-Institutionsexporte verarbeiten soll. Die UI-gesteuerte
Record-Auswahl verschiebt diese Komplexität bewusst zum Menschen, der
seine eigenen Daten kennt, statt sie im Code zu raten. Größere Dateien
müssen bis zur Umsetzung von Streaming-Uploads aufgeteilt werden.

# Citations

[1] `almanac/architecture/workflows/importer-pipeline.md`
[2] `backend/src/katalon/services/importer/formats/xml_format.py` und `api/v1/importer.py`
