// Entry point for the daily cleanup job (Cloud Run Jobs). Assembles the real
// GCS storage and runs cleanup(); all logic lives in cleanup.ts for testability.

import { GcsStorage } from '@altdrop/storage/gcs'
import { cleanup, type Logger } from './cleanup.js'
import { parseEnv } from './env.js'

const logger: Logger = {
  info(message, fields = {}) {
    console.log(JSON.stringify({ severity: 'INFO', message, ...fields }))
  },
  error(message, fields = {}) {
    console.error(JSON.stringify({ severity: 'ERROR', message, ...fields }))
  },
}

async function main(): Promise<number> {
  const env = parseEnv(process.env)
  const storage = GcsStorage.create(env.GCS_BUCKET, env.STORAGE_EMULATOR_HOST)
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
