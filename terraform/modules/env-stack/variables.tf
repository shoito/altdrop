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
    condition     = contains(["dev", "prd", "sandbox"], var.env)
    error_message = "env must be one of \"dev\", \"prd\", \"sandbox\"."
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

variable "iap_members" {
  description = "IAM members granted IAP access, as full member strings (e.g. [\"domain:example.com\"], or [\"user:someone@gmail.com\"] for a project outside a Workspace organisation). See ADR-0020."
  type        = list(string)

  validation {
    condition     = length(var.iap_members) > 0
    error_message = "iap_members must contain at least one member, otherwise nobody can reach the service."
  }
}

variable "admin_emails" {
  description = "Comma-separated list of admin emails (ADMIN_EMAILS env var)"
  type        = string
}

variable "slack_channel_name" {
  description = "Slack channel for Monitoring alerts, e.g. #altdrop-alerts. Set to \"\" to skip the monitoring module entirely (throwaway environments); the Slack workspace must be linked in the Cloud Monitoring console before a non-empty value can be applied."
  type        = string
}

variable "github_repository" {
  description = "GitHub repository for WIF, e.g. your-org/altdrop"
  type        = string
}
