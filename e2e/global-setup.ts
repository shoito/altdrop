// Global setup: ensure the fake-gcs bucket exists and starts empty so runs
// are independent of leftovers from previous executions.

const GCS = 'http://localhost:4443'
const BUCKET = 'altdrop-e2e-sites'

async function createBucket(): Promise<void> {
  const res = await fetch(`${GCS}/storage/v1/b?project=e2e`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: BUCKET }),
  })
  // 409 = already exists (reused emulator) — fine.
  if (!res.ok && res.status !== 409) {
    throw new Error(`failed to create bucket ${BUCKET}: HTTP ${res.status}`)
  }
}

async function emptyBucket(): Promise<void> {
  for (;;) {
    const res = await fetch(`${GCS}/storage/v1/b/${BUCKET}/o?maxResults=500`)
    if (!res.ok) throw new Error(`failed to list objects: HTTP ${res.status}`)
    const body = (await res.json()) as { items?: { name: string }[] }
    const items = body.items ?? []
    if (items.length === 0) return
    await Promise.all(
      items.map((o) =>
        fetch(`${GCS}/storage/v1/b/${BUCKET}/o/${encodeURIComponent(o.name)}`, {
          method: 'DELETE',
        }),
      ),
    )
  }
}

export default async function globalSetup(): Promise<void> {
  await createBucket()
  await emptyBucket()
}
