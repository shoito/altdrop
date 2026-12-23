import { CSRF_HEADER } from '@altdrop/shared/schemas'
import { hcWithType } from '../../server/rpc'
import { apiErrorMessage } from './messages'

// Same-origin RPC client. The CSRF header is attached to every request (§8).
// A 401 means the IAP session expired: reload to re-enter the IAP auth flow.
// Without X-Requested-With, IAP may answer an expired session with a 302 to the
// sign-in page instead, which fetch can only report as a network error.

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
  headers: { [CSRF_HEADER]: '1', 'X-Requested-With': 'XMLHttpRequest' },
  fetch: reloadingFetch,
}).api

/** Read the server's error code and return the sentence shown to the person. */
export async function readErrorMessage(res: Response): Promise<string> {
  let code = `http_${res.status}`
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) code = body.error
  } catch {
    // Non-JSON body (proxy error page); the status code stands in.
  }
  return apiErrorMessage(code)
}
