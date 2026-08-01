output "enabled_services" {
  description = "List of enabled service names (also usable as a dependency anchor)"
  value       = [for s in google_project_service.enabled : s.service]
}
