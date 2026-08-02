variable "project_id" {
  description = "GCP project ID of the target environment"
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
