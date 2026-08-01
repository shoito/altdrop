output "service_url" {
  description = "Default run.app URL of the Cloud Run service"
  value       = module.stack.service_url
}

output "domain_mapping_resource_records" {
  description = "DNS records to register per mapped domain (dashboard / site serving)"
  value       = module.stack.domain_mapping_resource_records
}

output "workload_identity_provider" {
  description = "WIF provider name for GitHub Actions (vars.WIF_PROVIDER)"
  value       = module.stack.workload_identity_provider
}

output "service_account_emails" {
  description = "Service account emails (DEPLOY_SA / TERRAFORM_SA etc.)"
  value       = module.stack.service_account_emails
}
