import { describe, expect, it } from 'vitest'
import { MemoryStorage } from '../../src/memory.js'
import { ObjectNotFoundError, PreconditionFailedError } from '../../src/port.js'

// These tests pin the GCS semantics the in-memory double must reproduce.
// Both apps share this double, so a drift here is a drift everywhere.

const data = (s: string) => new TextEncoder().encode(s)

describe('save preconditions', () => {
  it('rejects ifGenerationMatch:0 when the object already exists', async () => {
    const storage = new MemoryStorage()
    await storage.save('meta/a', data('x'), { ifGenerationMatch: 0 })
    await expect(
      storage.save('meta/a', data('y'), { ifGenerationMatch: 0 }),
    ).rejects.toBeInstanceOf(PreconditionFailedError)
    expect(await storage.read('meta/a')).toEqual(data('x'))
  })

  it('accepts ifGenerationMatch matching the current generation', async () => {
    const storage = new MemoryStorage()
    await storage.save('meta/a', data('x'), { ifGenerationMatch: 0 })
    const info = await storage.getInfo('meta/a')
    await storage.save('meta/a', data('y'), { ifGenerationMatch: info?.generation })
    expect(await storage.read('meta/a')).toEqual(data('y'))
  })

  it('overwrites without a precondition and bumps the generation', async () => {
    const storage = new MemoryStorage()
    await storage.save('meta/a', data('x'))
    const first = await storage.getInfo('meta/a')
    await storage.save('meta/a', data('y'))
    const second = await storage.getInfo('meta/a')
    expect(second?.generation).toBeGreaterThan(first?.generation ?? 0)
    expect(second?.metageneration).toBe(1)
  })
})

describe('setMetadata preconditions', () => {
  it('rejects a metageneration mismatch and keeps the old metadata', async () => {
    const storage = new MemoryStorage()
    await storage.save('meta/a', data('x'), { metadata: { state: 'active' } })
    await expect(
      storage.setMetadata('meta/a', { state: 'deleting' }, { ifMetagenerationMatch: 99 }),
    ).rejects.toBeInstanceOf(PreconditionFailedError)
    expect((await storage.getInfo('meta/a'))?.metadata).toEqual({ state: 'active' })
  })

  it('merges per key and bumps the metageneration on a match', async () => {
    const storage = new MemoryStorage()
    await storage.save('meta/a', data('x'), { metadata: { state: 'active', title: 't' } })
    await storage.setMetadata('meta/a', { state: 'deleting' }, { ifMetagenerationMatch: 1 })
    const info = await storage.getInfo('meta/a')
    expect(info?.metadata).toEqual({ state: 'deleting', title: 't' })
    expect(info?.metageneration).toBe(2)
  })

  it('throws ObjectNotFoundError for a missing object', async () => {
    const storage = new MemoryStorage()
    await expect(storage.setMetadata('meta/missing', { state: 'x' })).rejects.toBeInstanceOf(
      ObjectNotFoundError,
    )
  })

  it('fails once when preconditionFailOnce is armed, then succeeds', async () => {
    const storage = new MemoryStorage()
    await storage.save('meta/a', data('x'))
    storage.preconditionFailOnce.add('meta/a')
    await expect(storage.setMetadata('meta/a', { state: 'deleting' })).rejects.toBeInstanceOf(
      PreconditionFailedError,
    )
    await storage.setMetadata('meta/a', { state: 'deleting' })
    expect((await storage.getInfo('meta/a'))?.metadata).toEqual({ state: 'deleting' })
  })
})

describe('delete', () => {
  it('throws ObjectNotFoundError unless ignoreNotFound is set', async () => {
    const storage = new MemoryStorage()
    await expect(storage.delete('sites/a/index.html')).rejects.toBeInstanceOf(ObjectNotFoundError)
    await expect(
      storage.delete('sites/a/index.html', { ignoreNotFound: true }),
    ).resolves.toBeUndefined()
  })

  it('throws for names in failDeletes', async () => {
    const storage = new MemoryStorage()
    storage.put('sites/a/index.html')
    storage.failDeletes.add('sites/a/index.html')
    await expect(storage.delete('sites/a/index.html', { ignoreNotFound: true })).rejects.toThrow(
      /injected delete failure/,
    )
    expect(storage.has('sites/a/index.html')).toBe(true)
  })

  it('logs mutating operations in order', async () => {
    const storage = new MemoryStorage()
    storage.put('meta/a')
    await storage.setMetadata('meta/a', { state: 'deleting' })
    await storage.delete('meta/a')
    expect(storage.ops).toEqual(['setMetadata:meta/a', 'delete:meta/a'])
  })
})

describe('deletePrefix', () => {
  it('removes every object under the prefix and nothing else', async () => {
    const storage = new MemoryStorage()
    storage.put('sites/a/index.html')
    storage.put('sites/a/assets/app.css')
    storage.put('sites/b/index.html')
    await storage.deletePrefix('sites/a/')
    expect(storage.names()).toEqual(['sites/b/index.html'])
  })
})

describe('listPrefixes', () => {
  it('returns the sorted, de-duplicated sub-prefixes directly under a prefix', async () => {
    const storage = new MemoryStorage()
    storage.put('sites/b/index.html')
    storage.put('sites/a/index.html')
    storage.put('sites/a/assets/app.css')
    storage.put('meta/a')
    expect(await storage.listPrefixes('sites/', '/')).toEqual(['sites/a/', 'sites/b/'])
  })

  it('ignores objects that have no delimiter after the prefix', async () => {
    const storage = new MemoryStorage()
    storage.put('meta/abc')
    expect(await storage.listPrefixes('meta/', '/')).toEqual([])
  })
})

describe('list', () => {
  it('returns sorted ObjectInfo with size and custom metadata', async () => {
    const storage = new MemoryStorage()
    storage.put('sites/a/b.txt', { size: 2 })
    storage.put('sites/a/a.txt', { size: 1, metadata: { k: 'v' } })
    const listed = await storage.list('sites/a/')
    expect(listed.map((o) => o.name)).toEqual(['sites/a/a.txt', 'sites/a/b.txt'])
    expect(listed[0]?.size).toBe(1)
    expect(listed[0]?.metadata).toEqual({ k: 'v' })
  })
})
