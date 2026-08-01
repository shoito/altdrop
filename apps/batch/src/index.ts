// Entry point for the daily cleanup job (Cloud Run Jobs). Assembles the real
// GCS storage and runs cleanup(); all logic lives in cleanup.ts for testability.

import { cleanup, type Logger } from './cleanup.js'
import { GcsBatchStorage } from './gcs-storage.js'

const logger: Logger = {
  info(message, fields = {}) {
    console.log(JSON.stringify({ severity: 'INFO', message, ...fields }))
  },
  error(message, fields = {}) {
    console.error(JSON.stringify({ severity: 'ERROR', message, ...fields }))
  },
}

async function main(): Promise<number> {
  const bucketName = process.env.GCS_BUCKET
  if (!bucketName) {
    logger.error('GCS_BUCKET environment variable is required')
    return 1
  }
  const storage = GcsBatchStorage.create(bucketName, process.env.STORAGE_EMULATOR_HOST)
  const stats = await cleanup(storage, new Date(), logger)
  logger.info('cleanup finished', { ...stats })
  return stats.failures > 0 ? 1 : 0
}

try {
  process.exitCode = await main()
} catch (err) {
  logger.error('cleanup crashed', { error: String(err) })
  process.exitCode = 1
}
