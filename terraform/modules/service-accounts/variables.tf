variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "env" {
  description = "Environment name (dev / prd), used for the tfstate bucket name"
  type        = string
}
