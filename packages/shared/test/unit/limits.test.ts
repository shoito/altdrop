import { describe, expect, it } from 'vitest'
import {
  MAX_ENTRY_PATH_BYTES,
  MAX_FILE_COUNT,
  MAX_SINGLE_FILE_BYTES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_ZIP_BYTES,
} from '../../src/limits.js'

describe('limits consistency', () => {
  it('keeps limit relationships sane', () => {
    expect(MAX_ZIP_BYTES).toBe(100 * 1024 * 1024)
    expect(MAX_SINGLE_FILE_BYTES).toBeLessThanOrEqual(MAX_UNCOMPRESSED_BYTES)
    expect(MAX_ZIP_BYTES).toBeLessThanOrEqual(MAX_UNCOMPRESSED_BYTES)
    expect(MAX_FILE_COUNT).toBe(5000)
    expect(MAX_ENTRY_PATH_BYTES).toBeLessThan(1024)
  })
})
