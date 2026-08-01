output "sa_server_email" {
  value = google_service_account.sa_server.email
}

output "sa_batch_email" {
  value = google_service_account.sa_batch.email
}

output "sa_scheduler_email" {
  value = google_service_account.sa_scheduler.email
}

output "sa_deploy_email" {
  value = google_service_account.sa_deploy.email
}

output "sa_terraform_email" {
  value = google_service_account.sa_terraform.email
}

# Full resource names (projects/{p}/serviceAccounts/{email}) for SA-level IAM.
output "sa_deploy_name" {
  value = google_service_account.sa_deploy.name
}

output "sa_terraform_name" {
  value = google_service_account.sa_terraform.name
}
