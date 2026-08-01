variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "project_number" {
  description = "GCP project number (required for IAP web IAM and the service agent email)"
  type        = string
}

variable "region" {
  description = "Cloud Run region"
  type        = string
}

variable "service_name" {
  description = "Cloud Run service name protected by IAP"
  type        = string
}

variable "workspace_domain" {
  description = "Google Workspace primary domain granted access (member domain:{...})"
  type        = string
}
