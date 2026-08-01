output "sites_bucket" {
  description = "Name of the sites bucket"
  value       = google_storage_bucket.sites.name
}
