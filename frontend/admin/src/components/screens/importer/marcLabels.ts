// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

/** Meaning of common MARC 21 bibliographic fields, shown next to the selector in the mapping table. */

type Text = [de: string, en: string]
type FieldInfo = { name: Text; sub?: Record<string, Text> }

const person: Record<string, Text> = {
  a: ['Name', 'name'],
  b: ['Zählung', 'numeration'],
  c: ['Titel, Zusatz zum Namen', 'titles with the name'],
  d: ['Lebensdaten', 'dates'],
  e: ['Rolle (Text)', 'role (text)'],
  '4': ['Rolle (Code)', 'role (code)'],
  '0': ['Normdaten-ID', 'authority ID'],
}
const corporate: Record<string, Text> = {
  a: ['Name', 'name'],
  b: ['Untergeordnete Einheit', 'subordinate unit'],
  e: ['Rolle (Text)', 'role (text)'],
  '4': ['Rolle (Code)', 'role (code)'],
  '0': ['Normdaten-ID', 'authority ID'],
}
const publication: Record<string, Text> = {
  a: ['Ort', 'place'],
  b: ['Verlag', 'publisher'],
  c: ['Jahr', 'date'],
}
const subject = (a: Text): Record<string, Text> => ({
  a,
  x: ['Sachliche Unterteilung', 'general subdivision'],
  y: ['Zeitliche Unterteilung', 'chronological subdivision'],
  z: ['Geografische Unterteilung', 'geographic subdivision'],
  '0': ['Normdaten-ID', 'authority ID'],
})

const FIELDS: Record<string, FieldInfo> = {
  LDR: { name: ['Satzkennung (Leader)', 'Leader'] },
  '001': { name: ['Identifikationsnummer', 'Control number'] },
  '003': { name: ['Herkunft der Identifikationsnummer', 'Control number source'] },
  '005': { name: ['Letzte Änderung', 'Last change'] },
  '007': { name: ['Physische Beschreibung (Code)', 'Physical description (code)'] },
  '008': { name: ['Feste Angaben (Code)', 'Fixed-length data (code)'] },
  '020': { name: ['ISBN', 'ISBN'], sub: { a: ['Nummer', 'number'] } },
  '022': { name: ['ISSN', 'ISSN'], sub: { a: ['Nummer', 'number'] } },
  '024': { name: ['Weitere Standardnummer', 'Other standard identifier'], sub: { a: ['Nummer', 'number'], '2': ['Nummernsystem', 'source'] } },
  '035': { name: ['Fremde Kontrollnummer', 'System control number'], sub: { a: ['Nummer', 'number'] } },
  '040': { name: ['Katalogisierende Stelle', 'Cataloging source'] },
  '041': { name: ['Sprachen', 'Languages'], sub: { a: ['Sprache des Textes', 'text language'], h: ['Originalsprache', 'original language'] } },
  '082': { name: ['Dewey-Klassifikation', 'Dewey classification'], sub: { a: ['Notation', 'number'] } },
  '084': { name: ['Andere Klassifikation', 'Other classification'], sub: { a: ['Notation', 'number'], '2': ['System', 'source'] } },
  '100': { name: ['Hauptperson (Urheber)', 'Main entry: person'], sub: person },
  '110': { name: ['Haupteintrag Körperschaft', 'Main entry: corporate body'], sub: corporate },
  '111': { name: ['Haupteintrag Kongress', 'Main entry: meeting'], sub: { a: ['Name', 'name'], c: ['Ort', 'place'], d: ['Datum', 'date'] } },
  '130': { name: ['Einheitstitel', 'Uniform title'], sub: { a: ['Titel', 'title'] } },
  '240': { name: ['Einheitstitel / Originaltitel', 'Uniform title'], sub: { a: ['Titel', 'title'] } },
  '245': { name: ['Titel', 'Title'], sub: { a: ['Haupttitel', 'main title'], b: ['Titelzusatz', 'subtitle'], c: ['Verantwortlichkeit', 'statement of responsibility'], n: ['Teilzählung', 'part number'], p: ['Teiltitel', 'part title'], h: ['Materialart', 'medium'] } },
  '246': { name: ['Abweichender Titel', 'Variant title'], sub: { a: ['Titel', 'title'], b: ['Titelzusatz', 'subtitle'] } },
  '250': { name: ['Ausgabe', 'Edition'], sub: { a: ['Ausgabebezeichnung', 'edition statement'] } },
  '260': { name: ['Veröffentlichung (alt)', 'Publication (older)'], sub: publication },
  '264': { name: ['Veröffentlichung', 'Publication'], sub: publication },
  '300': { name: ['Umfang', 'Physical description'], sub: { a: ['Seiten, Anzahl', 'extent'], b: ['Illustrationen, Technik', 'other details'], c: ['Format, Maße', 'dimensions'] } },
  '336': { name: ['Inhaltstyp', 'Content type'], sub: { a: ['Bezeichnung', 'term'], b: ['Code', 'code'] } },
  '337': { name: ['Medientyp', 'Media type'], sub: { a: ['Bezeichnung', 'term'], b: ['Code', 'code'] } },
  '338': { name: ['Datenträgertyp', 'Carrier type'], sub: { a: ['Bezeichnung', 'term'], b: ['Code', 'code'] } },
  '490': { name: ['Reihe', 'Series statement'], sub: { a: ['Reihentitel', 'series title'], v: ['Bandzählung', 'volume'] } },
  '500': { name: ['Anmerkung', 'General note'], sub: { a: ['Text', 'text'] } },
  '502': { name: ['Hochschulschrift', 'Dissertation note'], sub: { a: ['Text', 'text'] } },
  '505': { name: ['Inhaltsverzeichnis', 'Contents note'], sub: { a: ['Text', 'text'] } },
  '520': { name: ['Zusammenfassung', 'Summary'], sub: { a: ['Text', 'text'] } },
  '600': { name: ['Schlagwort Person', 'Subject: person'], sub: { ...subject(['Name', 'name']), d: ['Lebensdaten', 'dates'] } },
  '610': { name: ['Schlagwort Körperschaft', 'Subject: corporate body'], sub: subject(['Name', 'name']) },
  '650': { name: ['Sachschlagwort', 'Subject: topic'], sub: subject(['Begriff', 'term']) },
  '651': { name: ['Geografisches Schlagwort', 'Subject: place'], sub: subject(['Ort', 'place']) },
  '655': { name: ['Gattung / Form', 'Genre / form'], sub: subject(['Begriff', 'term']) },
  '689': { name: ['Schlagwortfolge (DACH)', 'Subject string (DACH)'], sub: { a: ['Begriff', 'term'], '0': ['Normdaten-ID', 'authority ID'] } },
  '700': { name: ['Weitere Person', 'Added entry: person'], sub: person },
  '710': { name: ['Weitere Körperschaft', 'Added entry: corporate body'], sub: corporate },
  '773': { name: ['Übergeordnetes Werk', 'Host item'], sub: { t: ['Titel', 'title'], g: ['Fundstelle', 'location'], w: ['ID', 'ID'] } },
  '776': { name: ['Andere Ausgabeform', 'Other physical form'] },
  '830': { name: ['Reihe (normierter Titel)', 'Series (controlled title)'], sub: { a: ['Titel', 'title'], v: ['Bandzählung', 'volume'] } },
  '856': { name: ['Online-Zugriff', 'Electronic access'], sub: { u: ['URL', 'URL'], z: ['Hinweis', 'note'] } },
}

/** "245$a" or "264_#1$c" → "Titel: Haupttitel"; undefined for fields outside the list. */
export function marcLabel(selector: string, language: string): string | undefined {
  const match = /^(LDR|\d{3})(?:_..)?(?:\$(.))?$/.exec(selector)
  const field = match && FIELDS[match[1]]
  if (!field) return undefined
  const index = language.startsWith('de') ? 0 : 1
  const sub = match[2] ? field.sub?.[match[2]] : undefined
  return sub ? `${field.name[index]}: ${sub[index]}` : field.name[index]
}
