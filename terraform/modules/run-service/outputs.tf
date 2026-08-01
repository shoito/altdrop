output "service_name" {
  value = google_cloud_run_v2_service.altdrop.name
}

output "service_uri" {
  description = "Default run.app URL"
  value       = google_cloud_run_v2_service.altdrop.uri
}
