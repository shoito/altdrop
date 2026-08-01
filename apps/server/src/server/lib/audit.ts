// Structured audit logs (picked up by Cloud Logging). See §3.5.

export type AuditEvent = 'site.delete' | 'site.extend' | 'site.redeploy'

export function audit(
  event: AuditEvent,
  fields: { siteId: string; userEmail: string; newExpiresAt?: string },
): void {
  const action = event.split('.')[1]
  console.log(JSON.stringify({ severity: 'NOTICE', event, action, ...fields }))
}
