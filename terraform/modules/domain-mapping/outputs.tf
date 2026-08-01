output "resource_records" {
  description = "DNS records to register manually (CNAME ghs.googlehosted.com)"
  value       = try(google_cloud_run_domain_mapping.altdrop.status[0].resource_records, [])
}
