# Cloud Run v2 job `altdrop-batch` (infrastructure.md §3).
# Deletes expired sites daily; triggered by Cloud Scheduler (modules/scheduler).

resource "google_cloud_run_v2_job" "batch" {
  name     = var.job_name
  location = var.region

  template {
    template {
      service_account = var.sa_batch_email
      timeout         = "1800s"
      max_retries     = 1

      containers {
        # Placeholder on first apply; CI swaps in the real image afterwards.
        image = var.image

        env {
          name  = "GCS_BUCKET"
          value = "altdrop-${var.env}-sites"
        }
      }
    }
  }

  lifecycle {
    # ignore_changes on the job side is also mandatory (image is CI-managed).
    ignore_changes = [template[0].template[0].containers[0].image]
  }
}
