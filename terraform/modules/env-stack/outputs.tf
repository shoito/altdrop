output "service_url" {
  description = "Default run.app URL of the Cloud Run service"
  value       = module.run_service.service_uri
}

output "domain_mapping_resource_records" {
  description = "DNS records to register per mapped domain (dashboard / site serving)"
  value       = module.domain_mapping.resource_records
}

output "workload_identity_provider" {
  description = "WIF provider name for GitHub Actions (vars.WIF_PROVIDER)"
  value       = module.wif.workload_identity_provider
}

output "service_account_emails" {
  description = "Service account emails (DEPLOY_SA / TERRAFORM_SA etc.)"
  value = {
    sa_server    = module.service_accounts.sa_server_email
    sa_batch     = module.service_accounts.sa_batch_email
    sa_scheduler = module.service_accounts.sa_scheduler_email
    sa_deploy    = module.service_accounts.sa_deploy_email
    sa_terraform = module.service_accounts.sa_terraform_email
  }
}
