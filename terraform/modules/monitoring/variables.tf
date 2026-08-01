variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "service_name" {
  description = "Cloud Run service name to monitor"
  type        = string
}

variable "job_name" {
  description = "Cloud Run job name to monitor"
  type        = string
}

variable "slack_channel_name" {
  description = "Slack channel for alerts, e.g. #altdrop-alerts"
  type        = string
}
