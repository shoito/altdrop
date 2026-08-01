variable "env" {
  description = "Environment name (dev / prd)"
  type        = string
}

variable "region" {
  description = "Bucket location"
  type        = string
}

variable "domain" {
  description = "Public domain of the service (CORS origin), e.g. altdrop.example.com"
  type        = string
}

variable "sa_server_email" {
  description = "Email of the Cloud Run service SA (sa-server)"
  type        = string
}

variable "sa_batch_email" {
  description = "Email of the Cloud Run job SA (sa-batch)"
  type        = string
}
