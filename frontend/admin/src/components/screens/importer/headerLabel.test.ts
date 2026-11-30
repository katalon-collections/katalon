// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { describe, expect, it } from 'vitest'
import { cellText, headerLabel } from './headerLabel'
import { marcLabel } from './marcLabels'

describe('headerLabel', () => {
  it('keeps plain CSV headers', () => {
    expect(headerLabel('Titel')).toBe('Titel')
  })

  it('shortens Clark-notation paths to the last two steps', () => {
    const ns = '{http://www.lido-schema.org}'
    expect(headerLabel(`${ns}titleSet/${ns}appellationValue`)).toBe('titleSet/appellationValue')
    expect(headerLabel(`${ns}a/${ns}b/${ns}titleSet/${ns}appellationValue`)).toBe('…/titleSet/appellationValue')
    expect(headerLabel(`${ns}placeID@${ns}type`)).toBe('placeID@type')
  })
})

describe('cellText', () => {
  it('joins repeated fields and skips empty slots', () => {
    expect(cellText(['A', '', 'B'])).toBe('A | B')
    expect(cellText(undefined)).toBe('–')
  })
})

describe('marcLabel', () => {
  it('explains fields, subfields and indicator selectors', () => {
    expect(marcLabel('245$a', 'de')).toBe('Titel: Haupttitel')
    expect(marcLabel('264_#1$c', 'en')).toBe('Publication: date')
    expect(marcLabel('001', 'de-DE')).toBe('Identifikationsnummer')
    expect(marcLabel('245$z', 'de')).toBe('Titel')
    expect(marcLabel('999$a', 'de')).toBeUndefined()
  })
})
