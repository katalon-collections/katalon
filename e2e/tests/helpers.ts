// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Karl Krägelin

import type { Page } from '@playwright/test'

// The admin app keeps the access token in memory only, so tests read it from the login response.
const tokens = new WeakMap<Page, string>()

export function authHeaders(page: Page): { Authorization: string } {
  return { Authorization: `Bearer ${tokens.get(page)}` }
}

export async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByPlaceholder('admin@katalon.dev').fill('admin@katalon.dev')
  await page.getByPlaceholder('••••••••').fill('admin')
  const login = page.waitForResponse('**/v1/auth/token')
  await page.getByRole('button', { name: 'Anmelden' }).click()
  const response = await login
  if (!response.ok()) throw new Error(`Login failed: ${response.status()}`)
  tokens.set(page, (await response.json() as { access_token: string }).access_token)
  const onboarding = await page.request.put('/v1/users/me/onboarding', {
    headers: authHeaders(page),
    data: { completed: true },
  })
  if (!onboarding.ok()) throw new Error(`Onboarding setup failed: ${onboarding.status()}`)
  // The admin app starts on the dashboard; the specs start on the object list.
  await page.goto('/#list')
  await page.reload()
}

// A fresh database has no subtypes.
export async function ensureObjectSubtype(page: Page): Promise<void> {
  const response = await page.request.post('/v1/record-subtypes', {
    headers: authHeaders(page),
    data: { primary_type: 'object', name: 'objekt', label: { de: 'Objekt' } },
  })
  if (!response.ok() && response.status() !== 400) throw new Error(`Subtype setup failed: ${response.status()}`)
}
