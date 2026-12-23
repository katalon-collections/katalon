// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { DatePatternField } from './DatePatternField'

function Harness({ initial = {} }: { initial?: Record<string, string> }) {
  const [value, setValue] = useState<Record<string, string>>(initial)
  return <DatePatternField id="test-df" value={value} onChange={setValue} languages={['de', 'en']} />
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
})

describe('DatePatternField', () => {
  it('builds a pattern by clicking tokens and separators and updates the live preview', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    await user.click(screen.getByRole('button', { name: /Wochentag lang/ }))
    await user.click(screen.getByRole('button', { name: 'Komma + Leerzeichen' }))
    await user.click(screen.getByRole('button', { name: /^Tag\s*5$/ }))
    await user.click(screen.getByRole('button', { name: 'Punkt + Leerzeichen' }))
    await user.click(screen.getByRole('button', { name: /Monat lang/ }))
    await user.click(screen.getByRole('button', { name: 'Leerzeichen' }))
    await user.click(screen.getByRole('button', { name: /Jahr 4-stellig/ }))

    const deInput = document.getElementById('test-df-de') as HTMLInputElement
    expect(deInput.value).toBe('EEEE, d. MMMM yyyy')
    expect(document.getElementById('test-df-de-preview')?.textContent).toContain('Donnerstag, 26. Juni 1980')
  })

  it('switches the builder target when another language is selected', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ de: 'dd.MM.yyyy' }} />)

    await user.click(screen.getByRole('button', { name: 'EN' }))
    await user.click(screen.getByRole('button', { name: /Monat lang/ }))
    await user.click(screen.getByRole('button', { name: 'Leerzeichen' }))
    await user.click(screen.getByRole('button', { name: /Jahr 4-stellig/ }))

    const deInput = document.getElementById('test-df-de') as HTMLInputElement
    const enInput = document.getElementById('test-df-en') as HTMLInputElement
    expect(deInput.value).toBe('dd.MM.yyyy')
    expect(enInput.value).toBe('MMMM yyyy')
    expect(document.getElementById('test-df-en-preview')?.textContent).toContain('June 1980')
  })

  it('applies presets and clears back to ISO', async () => {
    const user = userEvent.setup()
    render(<Harness />)

    await user.click(screen.getByRole('button', { name: '26.06.1980' }))
    const deInput = document.getElementById('test-df-de') as HTMLInputElement
    expect(deInput.value).toBe('dd.MM.yyyy')

    await user.click(screen.getByRole('button', { name: 'ISO (Standard)' }))
    expect(deInput.value).toBe('')
    expect(document.getElementById('test-df-de-preview')?.textContent).toContain('1980-06-26')
  })

  it('inserts tokens at the current cursor position in the input', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ de: 'd. yyyy' }} />)

    const deInput = document.getElementById('test-df-de') as HTMLInputElement
    await user.click(deInput)
    deInput.setSelectionRange(3, 3)

    await user.click(screen.getByRole('button', { name: /Monat als Zahl/ }))
    await user.click(screen.getByRole('button', { name: 'Punkt + Leerzeichen' }))

    expect(deInput.value).toBe('d. M. yyyy')
  })
})
