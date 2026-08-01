variable "project_id" {
  description = "GCP project ID of this environment"
  type        = string
}

variable "project_number" {
  description = "GCP project number of this environment"
  type        = string
}

variable "env" {
  description = "Environment name (dev / prd)"
  type        = string

  validation {
    condition     = contains(["dev", "prd"], var.env)
    error_message = "env must be either \"dev\" or \"prd\"."
  }
}

variable "region" {
  description = "GCP region"
  type        = string
  default     = "asia-northeast1"
}

variable "domain" {
  description = "Dashboard domain mapped to the Cloud Run service, e.g. altdrop.example.com"
  type        = string
}

variable "sites_domain" {
  description = "Site-serving domain mapped to the same service, e.g. altdrop-sites.example.com"
  type        = string
}

variable "workspace_domain" {
  description = "Google Workspace primary domain granted IAP access, e.g. example.com"
  type        = string
}

variable "admin_emails" {
  description = "Comma-separated list of admin emails (ADMIN_EMAILS env var)"
  type        = string
}

variable "slack_channel_name" {
  description = "Slack channel for Monitoring alerts, e.g. #altdrop-alerts"
  type        = string
}

variable "github_repository" {
  description = "GitHub repository for WIF, e.g. your-org/altdrop"
  type        = string
}
