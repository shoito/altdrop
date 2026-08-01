variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "region" {
  description = "Cloud Run region"
  type        = string
}

variable "domain" {
  description = "Dashboard domain to map, e.g. altdrop.example.com"
  type        = string
}

variable "sites_domain" {
  description = "Site-serving domain to map, e.g. altdrop-sites.example.com"
  type        = string
}

variable "service_name" {
  description = "Cloud Run service name the mapping points to"
  type        = string
}
