variable "job_name" {
  description = "Cloud Run job name"
  type        = string
  default     = "altdrop-batch"
}

variable "env" {
  description = "Environment name (dev / prd)"
  type        = string
}

variable "region" {
  description = "Cloud Run region"
  type        = string
}

variable "sa_batch_email" {
  description = "Runtime service account email (sa-batch)"
  type        = string
}

variable "image" {
  description = "Initial container image (CI replaces it afterwards; Terraform ignores changes)"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
