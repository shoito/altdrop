output "workload_identity_provider" {
  description = "Full provider name for google-github-actions/auth (workload_identity_provider input)"
  value       = google_iam_workload_identity_pool_provider.github.name
}
