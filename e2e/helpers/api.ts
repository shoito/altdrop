import { Buffer } from 'node:buffer'
import type { SiteSummary } from '@altdrop/shared/schemas'
import { type APIRequestContext, expect, type PlaywrightWorkerArgs } from '@playwright/test'
import { asUser } from './auth.js'

type PlaywrightFixture = PlaywrightWorkerArgs['playwright']

export const BASE_URL = 'http://localhost:8787'
/** Site-serving origin (§8); SiteSummary.url points here. */
export const SITES_URL = 'http://localhost:8788'
export const GCS_URL = 'http://localhost:4443'
export const BUCKET = 'altdrop-e2e-sites'

/** API context acting as the given user (for bob / admin). */
export function apiAs(playwright: PlaywrightFixture, email: string): Promise<APIRequestContext> {
  return playwright.request.newContext({
    baseURL: BASE_URL,
    extraHTTPHeaders: asUser(email),
  })
}

/** PUT the zip to the emulate-mode upload proxy in a single request. */
export async function putZip(
  api: APIRequestContext,
  uploadUrl: string,
  zip: Uint8Array,
): Promise<void> {
  const res = await api.put(uploadUrl, {
    headers: {
      'content-type': 'application/zip',
      'content-range': `bytes 0-${zip.byteLength - 1}/${zip.byteLength}`,
    },
    data: Buffer.from(zip),
  })
  expect([200, 201]).toContain(res.status())
}

/** Create a site and upload its zip, but do not finalize. */
export async function createAndUpload(
  api: APIRequestContext,
  zip: Uint8Array,
  title: string,
): Promise<string> {
  const created = await api.post('/api/sites', {
    data: { title, zipBytes: zip.byteLength },
  })
  expect(created.status()).toBe(201)
  const { siteId, uploadUrl } = (await created.json()) as { siteId: string; uploadUrl: string }
  await putZip(api, uploadUrl, zip)
  return siteId
}

/** Full API deploy: create -> upload -> finalize. Returns the site summary. */
export async function deploySite(
  api: APIRequestContext,
  zip: Uint8Array,
  title: string,
): Promise<SiteSummary> {
  const siteId = await createAndUpload(api, zip, title)
  const finalized = await api.post(`/api/sites/${siteId}/finalize`)
  expect(finalized.ok()).toBeTruthy()
  return ((await finalized.json()) as { site: SiteSummary }).site
}

/** List sites visible to the caller. */
export async function listSites(api: APIRequestContext, scope: 'mine' | 'all' = 'mine') {
  const res = await api.get(`/api/sites?scope=${scope}`)
  expect(res.ok()).toBeTruthy()
  return ((await res.json()) as { sites: SiteSummary[] }).sites
}

/** Read the meta marker's custom metadata straight from fake-gcs. */
export async function readGcsMeta(siteId: string): Promise<Record<string, string>> {
  const res = await fetch(
    `${GCS_URL}/storage/v1/b/${BUCKET}/o/${encodeURIComponent(`meta/${siteId}`)}`,
  )
  expect(res.ok).toBeTruthy()
  const body = (await res.json()) as { metadata?: Record<string, string> }
  return body.metadata ?? {}
}
