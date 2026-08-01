// Application error thrown by route helpers and converted to a JSON response
// by the root onError handler (keeps `c.json({ error }, status)` semantics).

export type ApiErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 413 | 500 | 503

export class ApiError extends Error {
  constructor(
    readonly status: ApiErrorStatus,
    readonly code: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(code)
    this.name = 'ApiError'
  }
}
