variable "region" {
  description = "Repository location"
  type        = string
}

variable "repository_id" {
  description = "Artifact Registry repository ID"
  type        = string
  default     = "altdrop"
}

variable "keep_count" {
  description = "Number of most recent image versions to always keep"
  type        = number
  default     = 10
}

variable "sa_deploy_email" {
  description = "Email of the CI deploy SA (sa-deploy)"
  type        = string
}
