import { z } from 'zod'

// Environment parsing. See docs/design/application.md §9.3.
// Same fail-closed shape as apps/server: every variable is validated once at
// startup instead of being read ad hoc from process.env.

const rawEnvSchema = z.object({
  GCS_BUCKET: z.string().min(1),
  STORAGE_EMULATOR_HOST: z.string().optional(),
})

export type Env = z.infer<typeof rawEnvSchema>

export function parseEnv(raw: Record<string, string | undefined>): Env {
  return rawEnvSchema.parse(raw)
}
