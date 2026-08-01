# Cloud Scheduler: daily batch trigger at 04:00 JST (infrastructure.md §3).
# Calls the Cloud Run Admin API (run.googleapis.com), which is a Google API,
# so the scheduler uses an OAuth access token — NOT an OIDC ID token.

resource "google_cloud_scheduler_job" "batch_daily" {
  name      = "${var.job_name}-daily"
  project   = var.project_id
  region    = var.region
  schedule  = "0 4 * * *"
  time_zone = "Asia/Tokyo"

  retry_config {
    retry_count = 3
  }

  http_target {
    http_method = "POST"
    uri         = "https://run.googleapis.com/v2/projects/${var.project_id}/locations/${var.region}/jobs/${var.job_name}:run"

    oauth_token {
      service_account_email = var.sa_scheduler_email
    }
  }
}

# Job-scoped invoker only (no project-level run.invoker).
resource "google_cloud_run_v2_job_iam_member" "sa_scheduler_invoker" {
  name     = var.job_name
  location = var.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:${var.sa_scheduler_email}"
}
