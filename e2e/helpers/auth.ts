import { CSRF_HEADER, DEV_USER_HEADER } from '@altdrop/shared/schemas'

/**
 * IAP emulation headers (AUTH_MODE=emulate). The CSRF header is required on
 * every mutating API request, so it is always included.
 */
export const asUser = (email: string): Record<string, string> => ({
  [DEV_USER_HEADER]: email,
  [CSRF_HEADER]: '1',
})

export const ALICE = 'alice@example.com'
export const BOB = 'bob@example.com'
export const ADMIN = 'admin@example.com'
