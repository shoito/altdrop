output "tfstate_bucket" {
  description = "Name of the Terraform state bucket (use in environments/{env}/backend.tf)"
  value       = google_storage_bucket.tfstate.name
}
