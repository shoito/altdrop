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

variable "iap_members" {
  description = "IAM members granted IAP access, as full member strings (e.g. [\"domain:example.com\"], or [\"user:someone@gmail.com\"] for a project outside a Workspace organisation). See ADR-0020."
  type        = list(string)

  validation {
    condition     = length(var.iap_members) > 0
    error_message = "iap_members must contain at least one member, otherwise nobody can reach the service."
  }
}
