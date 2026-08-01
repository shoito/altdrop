import { execSync } from 'node:child_process'
import { Storage } from '@google-cloud/storage'
import { GenericContainer, type StartedTestContainer } from 'testcontainers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GcsStorage } from '../../src/gcs.js'
import { PreconditionFailedError } from '../../src/port.js'

// GcsStorage against a real fake-gcs-server (testcontainers). The in-memory
// double cannot prove that delimiter listing and metadata preconditions behave
// as the batch orphan GC assumes. Skipped when Docker is unavailable.

function dockerAvailable(): boolean {
  try {
    execSync('docker info', { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const BUCKET = 'altdrop-storage-it'
const hasDocker = dockerAvailable()
const bytes = (s: string) => new TextEncoder().encode(s)

describe.skipIf(!hasDocker)('GcsStorage against fake-gcs-server', () => {
  let container: StartedTestContainer
  let storage: GcsStorage

  beforeAll(async () => {
    container = await new GenericContainer('fsouza/fake-gcs-server:latest')
      .withCommand(['-scheme', 'http', '-port', '4443'])
      .withExposedPorts(4443)
      .start()
    const baseUrl = `http://localhost:${container.getMappedPort(4443)}`
    // NOTE: STORAGE_EMULATOR_HOST is deliberately NOT set — the v7 client uses
    // it verbatim (without /storage/v1); apiEndpoint gets the full path.
    const gcs = new Storage({ apiEndpoint: baseUrl, projectId: 'test-project' })
    await gcs.createBucket(BUCKET)
    storage = new GcsStorage(gcs.bucket(BUCKET))
  })

  afterAll(async () => {
    await container?.stop()
  })

  it('listPrefixes returns the sub-prefixes directly under a prefix', async () => {
    await storage.save('sites/aaa/index.html', bytes('a'))
    await storage.save('sites/aaa/assets/app.css', bytes('a'))
    await storage.save('sites/bbb/index.html', bytes('b'))
    // Object directly under the prefix: contributes no sub-prefix.
    await storage.save('meta/aaa', bytes(''))

    expect(await storage.listPrefixes('sites/', '/')).toEqual(['sites/aaa/', 'sites/bbb/'])
    expect(await storage.listPrefixes('meta/', '/')).toEqual([])
    expect(await storage.listPrefixes('sites/aaa/', '/')).toEqual(['sites/aaa/assets/'])
  })

  it('setMetadata merges per key under a metageneration precondition', async () => {
    await storage.save('meta/merge', bytes(''), { metadata: { state: 'active', title: 't' } })
    const before = await storage.getInfo('meta/merge')
    expect(before?.metadata).toEqual({ state: 'active', title: 't' })

    // fake-gcs-server neither bumps nor enforces metageneration on metadata
    // patches (real GCS does; enforcement is covered by the in-memory
    // StoragePort unit tests). Assert strictly only when it does reject.
    const rejected = await storage
      .setMetadata(
        'meta/merge',
        { state: 'deleting' },
        { ifMetagenerationMatch: (before?.metageneration ?? 0) + 5 },
      )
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
      'meta/merge',
      { state: 'deleting' },
      { ifMetagenerationMatch: before?.metageneration },
    )
    expect((await storage.getInfo('meta/merge'))?.metadata).toEqual({
      state: 'deleting',
      title: 't',
    })
  })

  it('rejects a save that violates ifGenerationMatch', async () => {
    await storage.save('meta/precond', bytes('x'), { ifGenerationMatch: 0 })
    await expect(
      storage.save('meta/precond', bytes('y'), { ifGenerationMatch: 0 }),
    ).rejects.toBeInstanceOf(PreconditionFailedError)
  })

  it('deletePrefix removes every object under the prefix and nothing else', async () => {
    await storage.save('wipe/a.txt', bytes('a'))
    await storage.save('wipe/sub/b.txt', bytes('b'))
    await storage.save('wipekeep/c.txt', bytes('c'))

    await storage.deletePrefix('wipe/')
    expect(await storage.list('wipe/')).toEqual([])
    expect((await storage.list('wipekeep/')).map((o) => o.name)).toEqual(['wipekeep/c.txt'])
  })
})

describe.runIf(!hasDocker)('GcsStorage against fake-gcs-server (skipped)', () => {
  it('is skipped because Docker is unavailable', () => {
    expect(hasDocker).toBe(false)
  })
})
