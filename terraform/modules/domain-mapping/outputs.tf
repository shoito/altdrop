output "resource_records" {
  description = "DNS records to register manually per domain (CNAME ghs.googlehosted.com)"
  value = {
    for domain, mapping in google_cloud_run_domain_mapping.altdrop :
    domain => try(mapping.status[0].resource_records, [])
  }
}
