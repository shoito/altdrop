import { CSRF_HEADER } from '@altdrop/shared/schemas'
import { hcWithType } from '../../server/rpc'

// Same-origin RPC client. The CSRF header is attached to every request (§8).
// A 401 means the IAP session expired: reload to re-enter the IAP auth flow.

const reloadingFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init)
  if (res.status === 401) {
    location.reload()
    // Block forever; the page is about to navigate away.
    await new Promise(() => {})
  }
  return res
}

export const api = hcWithType('/', {
  headers: { [CSRF_HEADER]: '1' },
  fetch: reloadingFetch,
}).api

export async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    return body.error ?? `HTTP ${res.status}`
  } catch {
    return `HTTP ${res.status}`
  }
}
