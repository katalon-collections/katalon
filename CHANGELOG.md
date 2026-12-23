# Changelog

Diese Übersicht zeigt neue Funktionen und, ab Version 1.49.0, auch Fehlerbehebungen von
Katalon Collections, Version für Version. Interne Refactorings, CI-/Test-Infrastruktur und
reine Dokumentationsänderungen sind bewusst nicht enthalten, um die Historie lesbar zu halten.
Frühere Versionen listen nur neue Funktionen.

## [1.54.0]

### Neu

- **Datumsanzeige selbst bestimmen:** Für Datumsfelder lässt sich je Sprache festlegen, wie ein
  Datum erscheint, etwa „26. Juni 1980“ oder „26.06.1980“. Das Format wird im Schema-Editor per
  Klick zusammengestellt, eine Vorschau zeigt das Ergebnis.
- **Datum flexibler eingeben:** Das Formular versteht weitere Schreibweisen, zum Beispiel
  „26/11/1980“ oder „11.1980“.
- **Schema als Datei sichern:** Die Felder eines Datensatztyps lassen sich als YAML-Datei
  herunterladen und in einer anderen Installation wieder einlesen, einschließlich der
  Einstellungen zur Sichtbarkeit.
- **Ziel-Subtyp auswählen:** Bei Beziehungsfeldern wird der gewünschte Subtyp aus einer Liste
  gewählt.

### Behoben

- **Getty AAT:** Die Suche liefert wieder Treffer und übernimmt den deutschen Vorzugsbegriff,
  ersatzweise den englischen.
- **Import-Probelauf:** Die ID-Nummer wird nicht mehr als fehlendes Pflichtfeld gemeldet.
- **Sicherheit:** Mehrere verwendete Programmbibliotheken wurden aktualisiert.

## [1.53.0]

### Neu

- **Bibliotheks- und Archivformate importieren:** Der Importer liest MARC 21, PICA+ und
  allegro-C. Zuordnung, Probelauf und Import funktionieren wie bei CSV.
- **MARC-Felder verständlich:** Beim Zuordnen steht bei gängigen Feldern ihre Bedeutung, etwa
  „Titel: Haupttitel“.
- **DOS-Zeichensätze:** Ältere Dateien in CP437 oder CP850 lassen sich passend einlesen.

## [1.52.0]

### Neu

- **Unvollständige Datensätze finden:** Wird ein Feld nachträglich zum Pflichtfeld, markiert die
  Verwaltung die betroffenen Datensätze. Die Liste lässt sich danach filtern.
- **LIDO-Export anpassen:** Das Trennzeichen der Datensatz-Kennung ist einstellbar,
  Web-Adressen können mit Beschriftung ausgegeben werden, und Orte erscheinen auf Wunsch mit
  ihrem übergeordneten Pfad.
- **Suchindex per Kommandozeile neu aufbauen:** etwa nach einer Wiederherstellung aus dem Backup.
- **Subtyp-Felder erweitern:** Ein Feld, das bisher nur für einen Subtyp galt, kann auf alle
  Subtypen erweitert werden, auch wenn schon Daten darin stehen.
- **Löschen im Formular:** Datensätze lassen sich direkt aus der Bearbeitung löschen.

### Behoben

- **Gespeicherte Import-Vorlagen:** Der Import berücksichtigt genau die sichtbaren Zuordnungen,
  auch wenn der neuen Datei Spalten der Vorlage fehlen.
- **Normdaten-Links im Portal:** Bei mehreren Einträgen ist jeder einzeln verlinkt.
- **Pflichtfelder von Subtypen** gelten nur noch für Datensätze des jeweiligen Subtyps.
- **Zurückgezogene Datensätze** zeigen unter ihrer dauerhaften Adresse einen Hinweis.
- **Datumsangaben vor Christus** werden korrekt erfasst und angezeigt.
- **Zustandsabfrage:** Ohne Anmeldung ist nur noch der Gesamtstatus sichtbar.
- Außerdem Korrekturen an Suche, Ortspfaden, RDF-Abgleich und Formularbeschriftungen.

## [1.51.0]

### Neu

- **Dateien auch an Sammlungen und Lagerorten:** Der Feldtyp „Datei“ steht jetzt auch für
  Sammlungen und Lagerorte bereit, etwa für einen Findbuch-Scan oder einen Raumplan. Im Portal
  erscheinen Dateien an Sammlungen nur, wenn das Feld öffentlich ist; Dateien an Lagerorten
  bleiben immer intern.
- **Vokabular-Import mit eigenen Feldern:** Beim CSV-Import von Vokabularen lassen sich Spalten
  auch auf zusätzliche Felder der Begriffe abbilden, zum Beispiel GND- oder Wikidata-Links. Die
  Werte werden vor dem Import geprüft, Fehler erscheinen je Zeile.
- **Übersichtlichere Gruppen im Formular:** Gruppen mit weiteren Angaben sind im
  Bearbeitungsformular farblich hinterlegt und lassen sich besser vom restlichen Formular
  unterscheiden.

### Behoben

- **Interne Titelfelder:** Ein als intern markiertes Titelfeld konnte über die öffentliche
  Titelanzeige sichtbar werden. Es bleibt jetzt intern.

## [1.50.0]

### Neu

- **Dateien an Datensätzen:** Mit dem neuen Feldtyp „Datei“ hängt man PDFs, Bilder, Audio und
  Video an Objekte, Personen, Orte, Werke und Vorgänge, etwa einen Leihvertrag oder ein
  Programmheft, auch innerhalb einer Gruppe mit weiteren Angaben. Die Dateien lassen sich direkt
  in einem Vorschaufenster ansehen. Im Portal erscheinen sie nur, wenn das Feld öffentlich ist;
  Anhänge an Vorgängen bleiben immer intern.
- **Orte als Hierarchie:** Orte können einen übergeordneten Ort haben (Land, Region, Ort). Im
  Formular wählt man ihn per Suche, der Wert führt direkt zum übergeordneten Ort. Wer einen Ort
  mit Unterorten löscht, entscheidet, ob diese mitgelöscht oder eine Ebene nach oben gehängt
  werden.
- **Ortspfade im Import:** Steht ein Ort als Pfad in einer Spalte, etwa
  „Deutschland>Mecklenburg-Vorpommern>Schwerin“, legt der Import die Hierarchie selbst an,
  einschließlich der fehlenden Zwischenebenen. Das Trennzeichen stellt man im Mapping ein;
  ohne Trennzeichen bleibt der Wert ein einzelner Name.
- **Portal: Orte mit Umgebung:** Die Ortsseite zeigt den Pfad nach oben, die Unterorte und
  alle Objekte des Gebiets. In der Ortssuche steht unter jedem Treffer sein Pfad, dazu gibt es
  einen aufklappbaren Ortsbaum zum Filtern.
- **Portal: Fundort-Facette für Objekte:** Eine Facette über verknüpfte Orte erscheint als
  Baum; ein Klick auf „Mecklenburg-Vorpommern“ zeigt alle Objekte aus diesem Gebiet.
- **Schema aus einer Datei einrichten:** Die Schema-Importdatei (YAML/JSON) kann jetzt Gruppen mit
  Unterfeldern, Vokabulare und Beziehungsfelder samt Beziehungstyp enthalten und mehrere
  Datensatztypen auf einmal. Ein Probelauf zeigt vorab, was angelegt würde.
- **LIDO-Export: Maße mit eigener Art:** Maße aus einer Gruppe (z. B. Länge, Randdurchmesser) behalten im Export ihre Maßart und Einheit, statt alle als „Maß“ ausgegeben zu werden.
- **Vokabelwerte direkt öffnen:** Ein Wert in einem Vokabelfeld führt (mit Vokabelrechten) zum
  Begriff im Vokabular, etwa um eine URI nachzutragen.
- **Nutzungsstatistik:** Katalon zählt, wie oft öffentliche Datensätze im Portal aufgerufen
  und ihre Dateien heruntergeladen werden. Gespeichert werden nur Tageszähler, keine
  IP-Adressen oder Cookies; Mitarbeitende und Suchmaschinen zählen nicht. Die Zahlen stehen im
  Datensatzformular und auf Wunsch auch auf der Portalseite. Die Erfassung lässt sich in den
  Einstellungen ganz abschalten.
- **Portal: Dateien herunterladen:** Besucher können die öffentlichen Mediendateien eines
  Objekts in Originalqualität herunterladen, wenn die Einrichtung das in den
  Portal-Einstellungen erlaubt.

### Behoben

- **Suche ohne Leserecht:** Die Suche findet für Besucher und Nutzer ohne Leserecht nur noch
  Treffer in öffentlichen Feldern, nicht mehr in internen Angaben.
- **Export ohne Leserecht:** Wer einen Datensatztyp nicht lesen darf, erhält im CSV- und
  JSON-Export nur noch die öffentlichen Angaben statt aller Felder.
- **PDF-Vorschau:** PDFs werden im Vorschaufenster und in einem neuen Tab wieder angezeigt,
  statt mit „This content is blocked“ zu enden.
- **LIDO-Export mit Absätzen:** Beschreibungen behalten ihre Absätze, statt zu einem Textblock zusammenzufallen.
- **Import mit doppelten ID-Nummern:** Kommt dieselbe ID-Nummer in einer Datei mehrfach vor, etwa
  derselbe Ort in mehreren Datensätzen, bricht der Import nicht mehr ab.

## [1.49.0]

### Neu

- **Beziehungen im Import aus Text anlegen:** Spalten mit Namen oder ID-Nummern werden mit
  vorhandenen Datensätzen verknüpft, etwa Entwickler-Firmen oder das zugehörige Werk. Man
  wählt, ob über ID-Nummer oder Titel gesucht wird und ob fehlende Ziele als Fehler gemeldet
  oder als Entwurf angelegt werden. Der Probelauf zeigt vorab, was passieren würde.
- **Vokabularwerte über Beschriftungen finden:** Beim Import treffen Werte nun auch
  vorhandene Begriffe über ihre Beschriftung in jeder Sprache; es entstehen keine Duplikate
  mehr.
- **Zeichenkodierung beim CSV-Import prüfen und umstellen:** Der Importer zeigt die erkannte
  Kodierung der Datei (UTF-8 oder Windows-1252 aus älteren Excel-Versionen) und lässt sie
  ändern; der Probelauf warnt bei fehlerhaften Umlauten.
- **Unterfelder von Feldgruppen umsortieren und hervorheben:** Die Reihenfolge der Unterfelder
  lässt sich im Schema ändern. Im Portal kann der erste Wert jedes Eintrags fett erscheinen,
  zum Beispiel ein Titel.
- **Hinweis auf doppelt modellierte Beziehungen:** Der Schema-Editor warnt, wenn dieselbe
  Beziehung schon als Feld in Gegenrichtung existiert.

### Behoben

- **Doppelte Beziehungen bei gleichnamigen Feldern:** Wenn Felder mit demselben Namen an
  verschiedenen Subtypen existieren (etwa „Expression“ an Werk und Manifestation), wurde
  dieselbe Beziehung mehrfach gespeichert. Das passiert nicht mehr. Bestehende Dubletten
  bereinigt der Betreiber mit `katalon-manage resync-schema-relations` (vorher `--dry-run`,
  Datensicherung empfohlen).
- **Datensätze fehlten in der Suche:** Enthielt ein Gruppenfeld Text, wo früher eine Zahl
  stand (etwa „640 KB“), konnte der Datensatz aus dem Suchindex fallen. Nach dem Update einen
  vollständigen Reindex ausführen, damit das neue Index-Mapping gilt.
- **Portal zeigte Namen in Gruppenfeldern nicht:** In Gruppen mit einem Unterfeld „Name“ oder
  „Titel“ (etwa beteiligte Personen) erschien nur der Rest, etwa „Autor“ statt „David Braben ·
  Autor“.
- **Portal vermischte gleichnamige Felder verschiedener Subtypen:** Die Detailseite zeigt nur
  noch Felder ohne Subtyp und die des eigenen Subtyps.
- **Import: falsche Warnung zur ID-Nummer und kaputte Umlaute:** Die Warnung „Pflichtfelder
  nicht gemappt: idno“ erschien trotz zugeordneter ID-Spalte. CSV-Dateien in Windows-1252
  verloren ihre Umlaute und werden jetzt richtig gelesen.
- **SPARQL: gespeicherte Abfragen:** „Für alle Kuratoren teilen“ wirkt jetzt. Nicht geteilte
  Abfragen sehen und ändern nur ihre Autorinnen und Autoren.
- **Audit-Log:** KI-Vorschläge, KI-Übersetzungen und SPARQL-Abfragen erscheinen mit
  verständlicher Beschriftung, Modell und Tokenverbrauch.
- **„Über Katalon“:** Quellcode und Lizenz verlinken auf das öffentliche Repository.
- **Zweisprachigkeit:** Der Einstellungsscreen, der Dialog des KI-Schema-Assistenten und das
  KI-Kennzeichen im Portal liegen auf Deutsch und Englisch vor.

## [1.48.0]

- **Vokabulare beim Import erweitern oder nur abgleichen:** Für Vokabularfelder mit
  bestehendem Vokabular wählt man im Importer, ob unbekannte Werte neue Begriffe anlegen
  („Vokabular erweitern“) oder ob nur vorhandene Begriffe übernommen werden. Beim Abgleich
  spielen Groß-/Kleinschreibung und überzählige Leerzeichen keine Rolle („Berlin“ = „berlin“);
  der Probelauf zeigt vorab, wie viele Werte neu sind oder verworfen werden.
- **Mehr Feldtypen beim Anlegen neuer Felder im Import:** Beim Anlegen eines Feldes aus einer
  Quellspalte stehen nun auch URL, Rich-Text, freies Vokabular und Geo zur Auswahl.
- **Ungenutzte Felder in einen anderen Subtyp verschieben:** Felder und Gruppen, in denen noch
  kein Datensatz Werte hat, lassen sich im Schema einem anderen Subtyp zuordnen.

## [1.47.0]

- **Mehrere Spalten in ein Feld importieren:** Im Importer können mehrere Spalten (etwa
  Genre1, Genre2, Genre3) demselben wiederholbaren Feld zugeordnet werden; ihre Werte werden
  zusammengeführt, doppelte Werte einer Zeile entfallen. Bisher blieb nur die letzte Spalte
  übrig. Auch die Hinweise im Zuordnungsschritt sind jetzt zweisprachig.
  Neu im Import angelegte Vokabularfelder erhalten automatisch ein passendes Vokabular, die
  Werte der Spalten werden als Begriffe angelegt.
- **Vokabulare leeren oder löschen:** Im Gefahrenbereich der Einstellungen lassen sich alle
  Begriffe eines Vokabulars oder das gesamte Vokabular entfernen, mit Bestätigung durch
  Eingabe des Namens.
- **Vorschau-Informationen für Suchmaschinen und Link-Vorschauen:** Verlinkte Datensätze
  zeigen in Messengern, sozialen Netzwerken und bei Suchmaschinen Titel, Beschreibung und
  Vorschaubild; dazu gibt es eine Sitemap.
- **Update-Informationen für Installationen:** Ein Release legt jetzt fest, welche Versionen
  von Datenbank, Suchindex, Bildserver und Webserver eine Installation verwendet; die
  Installations-CLI (ab 0.4.0) übernimmt sie beim Update.

## [1.46.0]

- **Karte bei Orts-Beziehungsfeldern im Portal:** Beziehungsfelder, die auf Orte verweisen
  (z. B. Herstellungsort oder Fundort), können auf der Objekt-Detailseite im Portal direkt
  eine interaktive Karte mit den Koordinaten der verknüpften Orte einblenden. Auch ausgewählte
  Felder des Ortsdatensatzes lassen sich direkt beim Beziehungsfeld mit anzeigen.
- **Ortsnamensuche auf der Karte im Admin:** Beim Erfassen von Ortsdatensätzen kann im
  Kartenfeld direkt nach Ortsnamen gesucht werden, um Koordinaten per Klick zu übernehmen.
- **Alphabetische Sortierung pro Facette:** Für Text-, Auswahl-, Vokabular- und
  Verknüpfungsfacetten lässt sich in den Portal-Einstellungen pro Facette festlegen, ob die
  Filterwerte nach Trefferanzahl oder alphabetisch (A–Z) sortiert werden.
- **Beziehungsfelder als Suchfilter:** Ein Klick auf einen Namen in einem Beziehungsfeld
  (z. B. Künstler/in oder Verlag) führt im Portal zur Suche nach allen Datensätzen mit
  diesem Wert, wie bei Vokabularbegriffen; der verknüpfte Datensatz bleibt über einen
  eigenen Link erreichbar.

## [1.45.0]

- **Erweiterte Suche über Verknüpfungen:** Neben den Feldern lassen sich auch Verknüpfungen
  als Suchbedingung nutzen, etwa „Absendeort → Ort, Name enthält Georgsmarienhütte“ oder
  „abgebildete Person → …“. Die Auswahl zeigt nur Verknüpfungen, die es im Bestand gibt.
- **„Ist eines von“ in der erweiterten Suche:** Bei Auswahlfeldern lassen sich mehrere Werte
  angeben, etwa „Material ist eines von Karton oder Leder“.
- **Schnellere Portalseiten:** Personen-, Orts-, Sammlungs- und Startseiten laden verknüpfte
  Objekte samt Vorschaubild gebündelt; das Portal antwortet mit mehreren API-Prozessen auch
  unter paralleler Last zügig.

## [1.44.0]

- **Kompaktere Containerfelder:** Die Unterfelder eines Eintrags stehen im Formular in einem
  Raster nebeneinander, etwa Länge und Breite in einer Zeile.
- **Koordinaten mit Kartenpicker:** Das Feld `geo` speichert geprüfte Koordinaten mit optionaler
  Genauigkeit. Der Fundort lässt sich im Admin per Kartenklick setzen und wird im Portal auf
  einer Karte mit Genauigkeitskreis gezeigt.
- **Links in Containerfeldern:** Unterfelder von Containerfeldern können eine URL mit Linktitel
  enthalten.
- **Richtext in Unterfeldern:** Unterfelder von Containerfeldern können formatierten Text
  enthalten. Er wird im Formular mit dem Richtext-Editor bearbeitet und im Portal formatiert
  angezeigt; Exporte geben ihn als reinen Text aus.
- **METS/MODS für den DFG-Viewer:** Der METS/MODS-Export folgt dem DFG-Viewer-Profil mit
  Seitenstruktur, Bildverweisen über IIIF und Link zur öffentlichen Seite. Personen,
  Datumsangaben, Verlag, Orte und Gattung werden ausführlicher abgebildet.

## [1.43.0]

- **Gewählte Filter im Blick:** Die Portalsuche zeigt aktive Filter direkt unter der
  Trefferzahl an. Einzelne Auswahlen lassen sich dort entfernen, ohne die übrige Suche
  neu aufzubauen.
- **Direkt zur gewünschten Ergebnisseite:** Neben den Seitenzahlen lässt sich eine
  Zielseite eingeben und per Enter oder „Los“ öffnen. Ist eine Seite wegen der Größe
  der Trefferliste nicht abrufbar, erscheint ein Hinweis zum Eingrenzen der Suche;
  die aktuelle Trefferseite bleibt sichtbar.
- **LIDO-Export für Aggregatoren konfigurierbar:** Mapping-Sets können Lizenzpflichten
  und erlaubte Lizenz-URIs prüfen, jedes öffentliche Medium mit IIIF-Vorschau und
  Rechteangaben ausgeben sowie Gruppen-Unterfelder, mehrstufige Ortsbeziehungen,
  strukturierte Maße und weitere Normdaten abbilden. Ein Prüfbericht listet nicht
  auslieferbare Datensätze als CSV auf.
- **Löschmeldungen per OAI-PMH:** Gelöschte, zurückgezogene oder im Zielformat nicht
  auslieferbare Datensätze werden bei Abrufen als gelöscht gemeldet, damit externe
  Portale sie bei inkrementellen Abrufen entfernen.
- **Freigabehinweis je Medium und weitere Subtyp-Konzepte:** Medien unterstützen einen
  Freigabehinweis (Credit Line) für Portal und Export; Subtypen können neben dem
  Hauptbegriff weitere Normdaten-Konzepte (z. B. AAT neben GND) führen.

## [1.42.0]

- **Übersicht im Admin:** Der neue Schreibtisch bündelt zuletzt bearbeitete Datensätze,
  eigene Sperren, Arbeitslisten und anstehende Vorgangsfristen. Die Bereiche lassen sich
  ein- und ausblenden; Administrator:innen sehen zusätzlich Team-Aktivität und Systemzustand.
- **Gezieltere Portal-Facetten:** Beziehungen können nach Beziehungsart, Richtung und
  Ziel-Subtyp gefiltert werden. Datumsfelder lassen sich nach Jahr, Jahrzehnt oder Jahrhundert
  gruppieren; hierarchische Vokabulare erscheinen als Baum mit Unterbegriffen.
- **Facetten für Gruppen-Unterfelder:** Auch einzelne Unterfelder können als Filter dienen.
  Die Reihenfolge der Facetten lässt sich pro Datensatztyp festlegen. Ein öffentliches Feld
  kann Filter sein, ohne auf der Detailseite angezeigt zu werden.
- **Portal-Fußzeile und Nutzungshinweis:** Texte, Links und Logos bilden eine konfigurierbare
  Fußzeile. Ein Nutzungshinweis kann einmal pro Browser angezeigt und bei Bedarf erneut
  zur Bestätigung vorgelegt werden.
- **Logo und Theme-Skript:** Das Logo kann auch in der Kopfzeile erscheinen und den Titel
  ersetzen. Eigene Themes können ein JavaScript aus ihrem Theme-Verzeichnis laden.
- **Größte Sammlungen auf der Startseite:** Sammlungsblöcke können nach der Zahl öffentlicher
  Objekte sortiert werden. Einzelne Sammlungen lassen sich über eine Suche auswählen.
- **Vorschaubilder vorberechnen:** Neue Bilder werden für die Portal-Vorschau vorgewärmt;
  für vorhandene Bestände gibt es einen fortsetzbaren Vorwärmlauf. Der Bild-Cache bleibt
  bei Container-Neustarts erhalten.
- **Index-Neuaufbau mit Fortschritt:** Ein vollständiger Neuaufbau erstellt einen frischen
  Suchindex und schaltet erst danach um. Der Fortschritt ist über die Admin-API abrufbar.

## [1.40.3]

- **Eigenes Startpasswort für den ersten Admin:** `INITIAL_ADMIN_PASSWORD` legt das
  Passwort bei der ersten Einrichtung fest. Der bisherige Name
  `DEFAULT_ADMIN_PASSWORD` wird ignoriert. Bei gesetzter `KATALON_BASE_URL` erzeugt
  Katalon ein Zufallspasswort, falls der Wert leer oder ein bekanntes Standardpasswort
  ist. Der Produktions-Check für schwache Passwörter greift nur bei leerer
  `KATALON_BASE_URL`.

## [1.39.0]

- **KI-Vorschläge im Editor prüfen:** KI-Vervollständigungen werden vor dem Übernehmen
  in einem bearbeitbaren Dialog angezeigt. So bleibt die fachliche Kontrolle erhalten;
  weitgehend übernommene Vorschläge sind weiterhin transparent als KI-generiert markiert.

## [1.38.0]

- **Automatische & manuelle Papierkorb-Bereinigung:** In den Admin-Einstellungen kann
  die automatische endgültige Löschung aktiviert und eine Aufbewahrungsfrist in Tagen
  festgelegt werden. Gelöschte Einträge können zudem manuell endgültig aus dem
  Papierkorb entfernt werden.
- **METS/MODS-Export & Einzelsatz-Download:** Grundlegend überarbeiteter METS/MODS-Standardexport
  sowie die Möglichkeit, Exporte einzelner Datensätze direkt aus der Bearbeitungsansicht
  herunterzuladen.
- **Hinweis auf leere öffentliche Sammlungen:** Die Admin-Oberfläche weist darauf hin,
  wenn eine als öffentlich markierte Sammlung keine sichtbaren Objekte enthält.

## [1.37.0]

- **Autoritätsdaten für Objekt-Subtypen:** Subtypen können mit AAT-, GND- oder
  URI-Normdaten verknüpft werden; der LIDO-Export nutzt diese Verknüpfung wahlweise
  als Klassifikationsquelle.
- **Verbesserter Beziehungs-Export:** Export-Mappings können jetzt auch Beziehungen
  auswerten, bei denen der aktuelle Datensatz das Ziel statt die Quelle ist (z. B.
  Objekte, auf die ein Vorgang verweist). Die Auswahl der Beziehungsart im
  Mapping-Editor ist jetzt eine geführte Auswahlliste statt Freitext.
- **Benutzer per Kommandozeile anlegen:** Neuer `katalon-manage create-user`-Befehl
  für Betreiber, die Konten ohne die Admin-Oberfläche einrichten möchten.

## [1.36.0]

- **KI-gestützte Übersetzung im Editor:** Mehrsprachige Textfelder können direkt im
  Formular per KI-Assistent in die konfigurierten Zielsprachen übersetzt werden.
- **Mehrsprachiges Portal-Branding:** Site-Titel, Untertitel und Hero-Texte lassen sich
  in den Admin-Einstellungen für jede unterstützte Sprache separat pflegen und wechseln
  im Portal mit der gewählten Nutzersprache.
- **Lokalisierte Vokabulare im Portal:** Begriffe aus kontrollierten Vokabularen werden
  in der Suche und auf Detailseiten automatisch in der aktiven Sprache angezeigt.
- **Einheitliche Typ-Kennzeichnung in der Portalsuche:** Suchtreffer tragen in Listen-
  und Kachelansicht eine konsistente Subtyp-Pill am Titel; redundante Standarduntertitel
  entfallen.
- **KI-Transparenz für Sammlungen und Lagerorte:** KI-generierte Feldwerte werden nun
  auch für Sammlungen und Standorte mit Modell und Zeitstempel transparent markiert.

## [1.35.0]

- **Subtyp-Facette in der Portal-Suche:** Objekte, Entitäten, Orte und Occurrences
  lassen sich jetzt zusätzlich nach ihrem konkreten Subtyp filtern (z. B.
  Gemälde/Skulptur/Archivalie), inklusive Trefferzahlen und Anzeige in der Trefferliste.

## [1.34.6]

- **Batch-Operationen für Lagerorte:** Massenbearbeitung von Feldern und Beziehungen
  steht jetzt auch für Lagerorte zur Verfügung, analog zu den übrigen Kerntypen.

## [1.34.4]

- **Erweitertes Betriebs-Monitoring:** Der Health-Check prüft jetzt zusätzlich Redis,
  Cantaloupe, Oxigraph sowie einen Celery-Heartbeat und liefert Warteschlangenlänge
  und Backup-Alter — hilfreich für Alarmierung im Produktivbetrieb.

## [1.34.0]

- **Mobile Portal-Kopfzeile:** Kompaktes Hamburger-Menü für Sprache, Login/Logout und
  erweiterte Suche auf schmalen Bildschirmen; Facetten öffnen dort als Overlay statt
  dauerhaft Platz zu belegen.
- **`idno` als konfigurierbares Systemfeld:** Die ID-Nummer verhält sich jetzt wie das
  Titelfeld als geschütztes, aber im Anzeigenamen anpassbares Systemfeld.

## [1.32.0]

- **IIIF-Manifest-Link ein-/ausblendbar:** Neuer Schalter in den Admin-Einstellungen,
  um den öffentlichen IIIF-Manifest-Button auf Objektseiten zentral zu steuern.

## [1.31.2]

- **KI-Transparenz:** Feldwerte, die per KI-Assistent übernommen wurden, sind direkt
  am Feld als KI-generiert markiert (Modell + Zeitpunkt) — sichtbar für Redakteure
  und, bei öffentlichen Feldern, im Portal.

## [1.31.0]

- **Wiederverwendbare Import-Mappings:** Import-Zuordnungen lassen sich in der
  Admin-Oberfläche als Vorlage speichern, aktualisieren und für den jeweiligen
  Datensatztyp wiederverwenden. Die CLI akzeptiert direkt exportierte JSON-Profile.

## [1.30.2]

- **Automatisches Beschreibungsfeld für Sammlungen:** Neu angelegte Sammlungen
  erhalten automatisch ein Richtext-Beschreibungsfeld.

## [1.30.0]

- **Subtyp-Platzhalterbilder:** Pro Objekt-Subtyp konfigurierbares Platzhalterbild für
  Datensätze ohne eigenes Medium.
- **Vor-/Zurück-Navigation auf Detailseiten:** Unauffällige Pfeile führen innerhalb der
  ursprünglichen Suche weiter, inklusive Nachladen weiterer Ergebnisseiten.

## [1.29.0]

- **Konfigurierbare Portal-Terminologie:** Die Bezeichnung der Kerntypen (z. B. „Werk“
  statt „Objekt“) lässt sich pro Installation und Sprache anpassen, getrennt nach
  Singular/Plural.

## [1.28.0]

- **Konfigurierbare Startseite:** Die Portal-Startseite besteht jetzt aus frei
  anordenbaren Inhaltsbausteinen (Text, neueste Objekte, kuratierte Auswahl,
  Sammlungen) statt einer festen Reihenfolge.

## [1.27.0]

- **S3-kompatibler Objektspeicher für Medien:** Alternative zum lokalen Speicher,
  kompatibel mit Ceph, MinIO, Hetzner Object Storage, Garage und AWS S3 (opt-in).

## [1.26.2]

- **Direkter Bearbeiten-Link im Portal:** Angemeldete Mitarbeitende mit Schreibrecht
  sehen auf Detailseiten einen Link direkt ins Admin-Bearbeitungsformular.

## [1.26.1]

- **Drei Suchansichten:** Liste, Masonry und Raster mit Umschalter, dazu optionales
  Endless Scrolling neben der klassischen Seitennummerierung.

## [1.26.0]

- **Preservation-Export (BagIt):** Manuell auslösbares Langzeitarchivierungspaket pro
  Objekt (RFC 8493) mit Dublin-Core-, METS- und PREMIS-Metadaten sowie Master- und
  Ableitungsdateien.

## [1.25.2]

- **Hierarchie-Browser für Vokabularfelder:** Baumstruktur direkt im Feld-Dropdown
  neben der Textsuche.

## [1.25.0]

- **Überarbeitetes Rollenkonzept:** Vier Standardrollen (Viewer, Cataloger, Editor,
  Admin) mit feingranularen, über die Admin-UI konfigurierbaren Feature-Rechten
  (Export, SPARQL, Import, Vokabular u. a.).
- **Manuelle exklusive Sperre:** Datensätze lassen sich mit Besitzer, Grund und
  Ablaufdatum (max. 7 Tage) gezielt sperren; Editoren und Admins können Sperren
  aufheben.

## [1.24.0]

- **Bearbeitungssperre (Presence Lock):** Zeigt an, wenn ein Datensatz gerade von
  jemand anderem bearbeitet wird — wahlweise als Warnung oder als harte Blockade
  beim Speichern.

## [1.23.1]

- **Maximalanzahl für wiederholbare Felder:** Konfigurierbares Limit, serverseitig
  durchgesetzt und im Formular sichtbar.

## [1.23.0]

- **Durchsuchbares Audit-Log:** Serverseitige Suche nach Datensatz, Kennung,
  Bearbeiter, Aktion oder Änderungsinhalt mit Datumsfilter.
- **Direktes Öffnen aus Listen:** Klick auf den Titel öffnet einen Datensatz sofort
  zur Bearbeitung.

## [1.22.0]

- **Konfigurierbare Formularabschnitte:** Schemafelder lassen sich benannten Tabs im
  Erfassungsformular zuordnen, inklusive Fehlermarkierung pro Tab.

## [1.21.0]

- **Facetten als klickbare Links auf Detailseiten:** Ein Klick auf einen als Facette
  markierten Feldwert führt direkt zur passend gefilterten Suche.

## [1.20.0]

- **Arbeitslisten (Working Sets):** Ad-hoc-Gruppierungen von Datensätzen für interne
  Workflows, mit Reordering, Notizen pro Eintrag und direkter Übergabe an die
  Massenbearbeitung.

## [1.19.19]–[1.19.22]

- **SPARQL & Linked Data:** Schreibgeschützter SPARQL-1.1-Endpunkt auf eine
  automatisch synchronisierte RDF-Projektion (Oxigraph), inklusive interaktivem
  Query Builder in der Admin-UI, gespeicherten Abfragen, Vorlagen für CIDOC-CRM/
  LRMoo sowie einer KI-gestützten Übersetzung natürlichsprachlicher Fragen in
  SPARQL-Abfragen (NL2SPARQL).

## [1.19.16]

- **Transitive Sammlungs- und Lagerort-Suche:** Ein Filter auf eine Obersammlung
  bzw. einen übergeordneten Lagerort findet automatisch auch Objekte in
  Teilbeständen bzw. Unterstandorten.

## [1.19.9]

- **Zwei weitere GND-Normdatenquellen:** Eigene, auf Personen bzw. Sachschlagwörter
  gefilterte GND-Quellen zusätzlich zur bisherigen allgemeinen Quelle.

## [1.19.8]

- **Duplizieren von Feldern und Vokabeltermen:** Felddefinitionen (inkl. Unterfelder)
  und Vokabularbegriffe lassen sich direkt kopieren.

## [1.19.7]

- **Konfigurierbare Rate-Limits und Crawler-Hinweise:** `.env`-gesteuerte Limits für
  öffentliche Endpunkte sowie `/robots.txt` und `/llms.txt` für Suchmaschinen- und
  LLM-Crawler.

## [1.19.4]

- **Kuratorische Sammlungsdetailseite:** Eigenständiges Portal-Layout mit
  Hero-Banner, Schnellsuche innerhalb der Sammlung, hierarchischem Kontextbaum und
  umschaltbarer Objektansicht (Galerie/Findbuchliste). Dazu Facettierung nach
  Sammlungen in der Suche.

## [1.19.0]

- **Neuer Primärtyp „Lagerort“:** Hierarchische Standortverwaltung physischer
  Aufbewahrungsorte (Haus → Raum → Regal → Box), mit eigenen Schemafeldern,
  Subtypen und Versionierung. Bewusst nicht im Portal sichtbar.

## [1.18.0]

- **Neuer Primärtyp „Sammlung“:** Vollwertiger Typ zur hierarchischen Erschließung
  von Sammlungen und Beständen, inklusive eigener Verwaltungsoberfläche und
  Objektzuordnung.

## [1.17.2]

- **Linked-Data-Export nach CIDOC-CRM & LRMoo:** Strukturierter RDF-/JSON-LD-Export
  pro Datensatz und über OAI-PMH, inklusive Relationsauflösung und
  SKOS-Vokabularbegriffen.

## [1.17.1]

- **SKOS-Import für Vokabulare:** Selektiver Import aus Turtle, RDF/XML, JSON-LD und
  N-Triples, inklusive mehrsprachiger Labels, Cross-Konkordanzen und Hierarchie.

## [1.17.0]

- **Kanonische URIs für Vokabulare:** Eigene URI- und Cross-Konkordanz-Felder
  (`skos:exactMatch`) für Vokabulare und Terme, z. B. für Getty AAT oder GND.

## [1.16.0]

- **Erweiterte Admin-Kopfsuche:** Durchsucht jetzt auch Nutzer, Vokabulare,
  statische Seiten, Schemafelder, Subtypen, Banner und Normdatenquellen.

## [1.15.10]

- **PID-Reservierung und URL-Feldtyp:** Felder können ARKs oder DNB-URNs
  automatisch beim Veröffentlichen reservieren; ein neuer Feldtyp speichert Links
  mit optionalem Titel.

## [1.15.3]

- **Sortierbare Listenspalten:** ID-Nr., Status und „Geändert“ lassen sich per
  Klick auf den Spaltenkopf sortieren.

## [1.15.0]

- **E-Mail-Versand für Staff-Konten:** SMTP-gestützter Passwort-Reset sowie
  Benachrichtigungen zu Importen und Batch-Bearbeitungen.

## [1.14.0]

- **Konfigurierbare Facetten-Anzeige:** Sortierung (Trefferanzahl/alphabetisch) und
  Startanzahl sichtbarer Werte global im Portal-Admin einstellbar.

## [1.13.0]

- **Interne Portal-Recherche mit Staff-Login:** Bestehende Katalon-Konten
  ermöglichen berechtigten Mitarbeitenden Zugriff auf interne Datensätze und
  zusätzliche Schemafelder direkt im Portal.

## [1.12.7]

- **Starter-Helm-Chart:** Proof-of-concept für Kubernetes-Deployment.

## [1.12.5]

- **Platzierung statischer Seiten:** Wahlweise in der Kopfzeile, im Footer oder
  ganz ohne sichtbaren Link.

## [1.12.0]

- **Präzise Zahlenfacetten:** Von/Bis-Bereiche mit nativen Schiebereglern.
- **Gekachelte IIIF-Ableitungen:** Bilder werden beim Upload als Pyramid-TIFF
  vorbereitet, spürbar schnelleres Zoomen im Viewer.

## [1.10.0]

- **Vollständig zweisprachige Admin-Oberfläche:** Deutsch/Englisch für alle
  Admin-Bereiche, inklusive Sprachumschaltung.

## [1.9.2]

- **Eingebettete Karte für Ortsnormdaten:** GeoNames-Felder zeigen eine
  OpenStreetMap-Karte im Admin-Formular und auf Portal-Detailseiten.

## [1.8.0]

- **Vokabularvorschläge in der erweiterten Suche:** Feste Vokabularfelder bieten
  zulässige Begriffe an, freie Felder schlagen konfigurierte Begriffe vor.

## [1.7.0]

- **Erweiterte Portalsuche:** Kombinierbare Feldbedingungen mit UND/ODER-Gruppen
  und bis zu zwei Relationsschritten, als teilbare URL.

## [1.6.0]

- **Export-Bereich im Admin:** CSV-/JSON-Datendumps pro Bestandstyp; Export-Formate
  (OAI-DC, LIDO, METS/MODS) sind als erweiterbares Plugin-Register aufgebaut.

## [1.5.0]

- **Getty AAT als Normdatenquelle**, dazu eine Admin-Übersicht aller
  Normdatenquellen mit Aktivieren/Deaktivieren und Verbindungstest.

## [1.4.4]

- **Hierarchische Vokabularpflege:** Vokabulare lassen sich als Baum mit
  Eltern-/Unterterm-Beziehungen pflegen.

## [1.4.2]

- **WYSIWYG-Editor für Richtext-Felder:** Formatierungs-Toolbar bei weiterhin
  Markdown-basierter Speicherung.

## [1.4.0]

- **Massenbearbeitung:** Status setzen, Felder setzen/anhängen/leeren und
  Relationen hinzufügen/entfernen für ganze Auswahlen oder komplette Suchergebnisse.

## [1.3.0]

- **Konfigurierbare Detailseiten-Layouts:** Pro Feld einstellbar, ob es im
  Hauptbereich oder in der Seitenspalte erscheint, plus globale Sidebar-Position.

## [1.2.20]

- **Konfigurierbarer Trefferlisten-Untertitel:** Pro Datensatztyp wählbar aus Typ,
  Status und aktivierten Facettenfeldern.

## [1.2.15]

- **Interne Felder:** Werte lassen sich als „nur für Mitarbeitende“ markieren und
  bleiben aus allen öffentlichen Ausgaben ausgeschlossen.

## [1.2.12]

- **Browsing-Menüpunkte ein-/ausblendbar:** Pro Datensatztyp im Portal steuerbar.

## [1.2.10]

- **Management-CLI `katalon-manage`:** Kommandozeilenwerkzeuge für Datenbank-Reset,
  CSV-/XML-Import und Admin-Passwort-Reset.

## [1.2.6]

- **Mehrdatei-XML-Import:** Mehrere XML-Dateien (z. B. LIDO-Exporte) lassen sich in
  einem Lauf gemeinsam importieren.

## [1.1.2]/[1.1.1]

- **Datumsfelder mit Zeiträumen und Unschärfe (EDTF-lite):** Freitext-Eingaben wie
  „ca. 1900“, „vor 1900“ oder „1900 bis 1950“ sowie Jahre v. Chr.

## [1.1.0]

- **KI-Assistent für die Schema-Verwaltung:** Felddefinitionen per Chat mit
  konfigurierbarem OpenAI-kompatiblem Provider generieren.

## [1.0.5]

- **Soft-Delete mit Wiederherstellung:** Gelöschte Datensätze landen im Papierkorb
  mit konfigurierbarer Aufbewahrungsfrist statt sofort endgültig gelöscht zu werden.

## [1.0.0]

- **Medienformate über Bilder hinaus:** PDF, Audio, Video und 3D-Modelle sind
  hochladbar, mit passendem Viewer im Portal.
- **Mehrsprachigkeit:** Konfigurierbare Sprachliste, mehrsprachige Labels und
  übersetzbare Text-/Richtext-Felder mit Sprachumschalter im Portal.

## [0.11.8]

- **Automatische Spaltenzuordnung beim Import:** Heuristik erkennt passende
  Zielfelder für CSV-/Excel-Spalten automatisch.

## [0.11.5]

- **Anonymes Portal-API getrennt von der Arbeits-API:** Öffentliche Leserouten unter
  `/portal/v1`, während `/v1` künftig ein Token verlangt.

## [0.10.28]

- **Konfigurierbare Rollenrechte:** CRUD-Rechte pro Primärtyp und Rolle in einer
  Matrix in der Benutzerverwaltung einstellbar.

## [0.10.13]

- **Fester Relationstyp pro Feld:** Relationsfelder können einen Relationstyp aus
  ihrem Vokabular fest vorgeben.

## [0.10.12]

- **Verknüpfte Felder als Portal-Facetten:** Werte aus verknüpften Datensätzen
  lassen sich als Facette im Portal nutzen.

## [0.10.0]

- **Relationstypen mit Typ-Einschränkung:** Relationstyp-Vokabeleinträge lassen
  sich auf zulässige Quell-/Zieltypen beschränken.

## [0.9.0]

- **Geführte Onboarding-Tour** für die Admin-Erstanmeldung, jederzeit über das
  Hilfe-Icon erneut startbar.

## [0.8.1]

- **Felder per Drag & Drop umsortieren** im Schema-Editor.

## [0.8.0]

- **Schnellanlage verknüpfter Datensätze:** Objekte, Entitäten, Orte, Occurrences
  und Vorgänge lassen sich direkt aus Relationsfeldern als Entwurf anlegen und
  automatisch verknüpfen.

## [0.7.6]

- **Vollständig responsive Admin-Oberfläche:** Bedienbar bis hinunter zu 319 px
  Bildschirmbreite.

## [0.7.5]/[0.7.4]

- **KI-Unterstützung und Normdatenfelder in wiederholbaren Gruppen:** KI-Vorschläge
  und Authority-Felder stehen jetzt auch als Subfelder von Containergruppen zur
  Verfügung.

## [0.7.0]

- **Formularvarianten:** Benannte, reduzierte Feldauswahlen pro Datensatztyp und
  Subtyp (Voll-, Schnellerfassung, workflow-spezifische Masken) mit Rollen-Defaults.

## [0.6.2]

- **Optimistic Locking:** Paralleles Bearbeiten desselben Datensatzes wird über
  `If-Match`/Versionsnummer erkannt statt Änderungen stillschweigend zu
  überschreiben; Admin-UI bietet einen feldweisen 3-Wege-Merge-Dialog an.

## [0.5.10]

- **Automatisches Backup:** Täglicher Datenbank- und Medien-Dump mit
  konfigurierbarer Aufbewahrungsfrist, plus manueller One-Shot-Modus.

## [0.5.6]

- **Fuzzy-Clustering für Vokabular-Spalten im Import:** Erkennt Schreibweisen-
  Varianten und schlägt einen kanonischen Wert vor.

## [0.4.0]

- **Normdaten an Vokabulartermen:** Strukturierte Verweise auf GND, Geonames,
  Wikidata, Iconclass, VIAF und Getty TGN direkt am Vokabularbegriff.

## [0.3.3]

- **KI-gestützte Feldvorschläge:** Erste Version der KI-Unterstützung in
  Admin-Formularen für Vokabular-, Freitext-Vokabular- und Relationsfelder.

## [0.3.0]

- **Import-Fortschrittsanzeige und Abbrechen-Funktion:** Laufende Importe zeigen
  Fortschritt und Ergebnis über alle Screens hinweg an und lassen sich sauber
  abbrechen.

## [0.2.0]

- **Neuer Primärtyp „Vorgang“:** Interner Record-Typ für Leihverkehr, Erwerbung,
  Restaurierung u. a., mit Abschluss-Workflow, der verknüpfte Objekte automatisch
  aktualisiert.

## [0.1.22]

- **Gegenrichtungslabels für Relationen:** Relationstypen können ein eigenes Label
  für die umgekehrte Blickrichtung tragen.

## [0.1.9]

- **Feedback-Funktion:** Angemeldete Mitarbeitende können Feedback direkt aus der
  Admin-Oberfläche senden.

## [0.1.0] — Erste interne Testversion

- Bestandsverwaltung für Objekte, Entitäten, Orte und Occurrences mit frei
  konfigurierbarer Schema-Engine (inkl. Gruppierungsfeldern)
- Kontrollierte Vokabulare (streng und frei)
- Rollenbasierte Anmeldung (Admin, Editor, Viewer)
- Audit-Log und Versionierung/Snapshots für alle Datensätze
- Beziehungsverwaltung zwischen Datensätzen
- Medien-Upload mit IIIF-Kachelgenerierung (Cantaloupe)
- Volltextsuche und Facettierung (Elasticsearch)
- Öffentliches Portal mit Detailseiten und IIIF-Viewer
- Anbindung an Normdatenquellen: GND, VIAF, Wikidata, Geonames, Getty TGN, ICONCLASS
- Import-Assistent für CSV/TSV/Excel/XML mit Probelauf
- Massenimport von Medien (ZIP + Zuordnung)
- OAI-PMH-Schnittstelle mit Dublin-Core-Export
- Benutzerverwaltung und Subtyp-Konfiguration über die Admin-Oberfläche
