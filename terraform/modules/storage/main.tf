# Sites bucket `altdrop-{env}-sites` + bucket-level IAM (infrastructure.md §5).
# Prefix layout (sites/ meta/ staging/) and metadata keys are defined by the
# application (application.md §5).
#
# NOTE: No Custom-Time lifecycle deletion safety net by design (it conflicts
# with the expiry-extension feature). The batch-failure alert (monitoring
# module) is the substitute defense line.

resource "google_storage_bucket" "sites" {
  name                        = "altdrop-${var.env}-sites"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  # versioning disabled (default), storage class STANDARD (default)

  # Auto-delete abandoned uploads under staging/ (also mitigates leaked
  # resumable session URIs).
  lifecycle_rule {
    condition {
      age            = 1
      matches_prefix = ["staging/"]
    }
    action {
      type = "Delete"
    }
  }

  # CORS for browser -> GCS resumable direct PUT (fallback when the upload
  # session is started with an explicit origin).
  cors {
    origin          = ["https://${var.domain}"]
    method          = ["PUT", "OPTIONS"]
    response_header = ["Content-Range", "Content-Type", "x-goog-resumable", "Range"]
    max_age_seconds = 3600
  }
}

# Bucket-scoped grants only (no project-level storage roles for runtime SAs).
resource "google_storage_bucket_iam_member" "sa_server_object_admin" {
  bucket = google_storage_bucket.sites.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${var.sa_server_email}"
}

# TODO(least-privilege): evaluate narrowing to roles/storage.objectUser
# once batch requirements are confirmed (infrastructure.md §9).
resource "google_storage_bucket_iam_member" "sa_batch_object_admin" {
  bucket = google_storage_bucket.sites.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${var.sa_batch_email}"
}
