import { hc } from 'hono/client'
import type { AppType } from './app.js'

// Pre-compiled RPC client type (hcWithType pattern) — keeps IDE type
// inference cheap on the SPA side. See §3.7.

export type Client = ReturnType<typeof hc<AppType>>

export const hcWithType = (...args: Parameters<typeof hc>): Client => hc<AppType>(...args)
