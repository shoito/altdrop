variable "service_name" {
  description = "Cloud Run service name"
  type        = string
  default     = "altdrop"
}

variable "env" {
  description = "Environment name (dev / prd)"
  type        = string
}

variable "region" {
  description = "Cloud Run region"
  type        = string
}

variable "project_number" {
  description = "GCP project number (used to assemble IAP_AUDIENCE)"
  type        = string
}

variable "domain" {
  description = "Dashboard domain, e.g. altdrop.example.com"
  type        = string
}

variable "sites_domain" {
  description = "Site-serving domain, e.g. altdrop-sites.example.com"
  type        = string
}

variable "admin_emails" {
  description = "Comma-separated admin email list injected as ADMIN_EMAILS"
  type        = string
}

variable "sa_server_email" {
  description = "Runtime service account email (sa-server)"
  type        = string
}

variable "image" {
  description = "Initial container image (CI replaces it afterwards; Terraform ignores changes)"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
