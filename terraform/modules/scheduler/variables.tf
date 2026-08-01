variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "region" {
  description = "Scheduler / Cloud Run region"
  type        = string
}

variable "job_name" {
  description = "Cloud Run job name to trigger"
  type        = string
}

variable "sa_scheduler_email" {
  description = "Service account email used by the scheduler (sa-scheduler)"
  type        = string
}
