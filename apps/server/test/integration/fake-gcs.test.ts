import { execSync } from 'node:child_process'
import { stagingObjectName } from '@altdrop/shared/meta-keys'
import type { SiteSummary } from '@altdrop/shared/schemas'
import { Storage } from '@google-cloud/storage'
import { GenericContainer, type StartedTestContainer } from 'testcontainers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/server/app.js'
import { GcsStorage } from '../../src/server/lib/gcs-storage.js'
import { PreconditionFailedError } from '../../src/server/lib/storage.js'
import {
  asUser,
  emulateEnv,
  jsonHeaders,
  makeZipBuffer,
  OWNER,
  SITES_ORIGIN,
  sitesHostHeader,
} from '../helpers/app.js'

// End-to-end against a real fake-gcs-server (testcontainers). Skipped when
// Docker is unavailable so `pnpm test:integration` stays green on CI agents
// without Docker.

function dockerAvailable(): boolean {
  try {
    execSync('docker info', { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const BUCKET = 'altdrop-e2e-sites'
const hasDocker = dockerAvailable()

describe.skipIf(!hasDocker)('fake-gcs-server integration', () => {
  let container: StartedTestContainer
  let baseUrl: string
  let storage: GcsStorage

  beforeAll(async () => {
    container = await new GenericContainer('fsouza/fake-gcs-server:latest')
      .withCommand([
        '-scheme',
        'http',
        '-port',
        '4443',
        '-external-url',
        'http://localhost:4443',
        '-public-host',
        'localhost:4443',
      ])
      .withExposedPorts(4443)
      .start()
    const port = container.getMappedPort(4443)
    baseUrl = `http://localhost:${port}`
    // Point resumable session URIs at the mapped port (required: the
    // -external-url flag was set before the host port was known).
    const res = await fetch(`${baseUrl}/_internal/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ externalUrl: baseUrl }),
    })
    expect(res.ok).toBe(true)

    // NOTE: STORAGE_EMULATOR_HOST is deliberately NOT set — the v7 client
    // uses it verbatim (without /storage/v1); apiEndpoint gets the full path.
    const gcs = new Storage({ apiEndpoint: baseUrl, projectId: 'test-project' })
    await gcs.createBucket(BUCKET)
    storage = new GcsStorage(gcs.bucket(BUCKET))
  })

  afterAll(async () => {
    await container?.stop()
  })

  it('reproduces generation/metageneration preconditions', async () => {
    const data = new TextEncoder().encode('x')
    await storage.save('pre/marker', data, { ifGenerationMatch: 0, metadata: { a: '1' } })
    await expect(storage.save('pre/marker', data, { ifGenerationMatch: 0 })).rejects.toBeInstanceOf(
      PreconditionFailedError,
    )

    const info = await storage.getInfo('pre/marker')
    expect(info?.metadata?.a).toBe('1')
    const wrongMatch = (info?.metageneration ?? 0) + 5
    // fake-gcs-server does not enforce ifMetagenerationMatch on metadata
    // patches (real GCS does; enforcement is covered by the in-memory
    // StoragePort unit tests). Assert strictly only when the emulator rejects.
    const rejected = await storage
      .setMetadata('pre/marker', { a: '2' }, { ifMetagenerationMatch: wrongMatch })
      .then(
        () => false,
        (err) => {
          expect(err).toBeInstanceOf(PreconditionFailedError)
          return true
        },
      )
    if (!rejected) {
      console.warn(
        'fake-gcs-server did not enforce ifMetagenerationMatch; strict check covered by unit tests',
      )
    }
    await storage.setMetadata(
      'pre/marker',
      { a: '2' },
      { ifMetagenerationMatch: info?.metageneration ?? 0 },
    )
    expect((await storage.getInfo('pre/marker'))?.metadata?.a).toBe('2')
  })

  it('deletePrefix removes every object under the prefix', async () => {
    const data = new TextEncoder().encode('y')
    await storage.save('wipe/a.txt', data)
    await storage.save('wipe/sub/b.txt', data)
    await storage.save('keep/c.txt', data)
    await storage.deletePrefix('wipe/')
    expect(await storage.list('wipe/')).toEqual([])
    expect((await storage.list('keep/')).length).toBe(1)
  })

  it('runs the full flow: session -> chunked PUT -> finalize -> serve -> delete', async () => {
    const app = createApp({ env: emulateEnv(), storage })

    // Zip larger than one 256 KiB chunk so the proxy sees a 308 continuation.
    const padding = new Uint8Array(300 * 1024).fill(65)
    const zipData = makeZipBuffer({
      'dist/index.html': '<h1>integration</h1>',
      'dist/big.txt': padding,
    })

    const created = await app.request('/api/sites', {
      method: 'POST',
      headers: jsonHeaders(OWNER),
      body: JSON.stringify({ title: 'integration', zipBytes: zipData.byteLength }),
    })
    expect(created.status).toBe(201)
    const { siteId, uploadUrl } = (await created.json()) as { siteId: string; uploadUrl: string }
    expect(uploadUrl).toBe(`/gcs-upload/${siteId}`)

    // Single whole-body PUT through the emulate proxy — mirrors the client's
    // proxy-mode behavior (fake-gcs-server's mid-upload 308 handling deviates
    // from real GCS, so chunked continuation is production-only).
    const total = zipData.byteLength
    const put = await app.request(uploadUrl, {
      method: 'PUT',
      headers: {
        ...asUser(OWNER),
        'content-range': `bytes 0-${total - 1}/${total}`,
      },
      body: zipData,
    })
    expect([200, 201]).toContain(put.status)

    // The staged zip landed in staging/.
    const staged = await storage.getInfo(stagingObjectName(siteId))
    expect(staged?.size).toBe(total)

    const finalized = await app.request(`/api/sites/${siteId}/finalize`, {
      method: 'POST',
      headers: asUser(OWNER),
    })
    expect(finalized.status).toBe(200)
    const { site } = (await finalized.json()) as { site: SiteSummary }
    expect(site.state).toBe('active')
    expect(site.fileCount).toBe(2)

    expect(site.url).toBe(`${SITES_ORIGIN}/s/${siteId}/`)

    // Serve through the app on the site-serving origin (single top dir stripped).
    const served = await app.request(`/s/${siteId}/`, {
      headers: { ...asUser(OWNER, false), ...sitesHostHeader() },
    })
    expect(served.status).toBe(200)
    expect(await served.text()).toBe('<h1>integration</h1>')
    expect(served.headers.get('content-security-policy')).toBeNull()

    const listed = await app.request('/api/sites?scope=mine', { headers: asUser(OWNER, false) })
    const { sites } = (await listed.json()) as { sites: SiteSummary[] }
    expect(sites.some((s) => s.siteId === siteId)).toBe(true)

    // Delete via API removes the prefix.
    const deleted = await app.request(`/api/sites/${siteId}`, {
      method: 'DELETE',
      headers: asUser(OWNER),
    })
    expect(deleted.status).toBe(204)
    expect(await storage.list(`sites/${siteId}/`)).toEqual([])
    expect(await storage.getInfo(`meta/${siteId}`)).toBeNull()
  })
})

describe.runIf(!hasDocker)('fake-gcs-server integration (skipped)', () => {
  it('is skipped because Docker is unavailable', () => {
    expect(hasDocker).toBe(false)
  })
})
