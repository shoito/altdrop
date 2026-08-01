# Direct IAP integration IAM (infrastructure.md §7).
# - No OAuth brand/client resources: the IAP OAuth Admin API was deprecated
#   (2025-01-22); the Google-managed OAuth client is used automatically and
#   restricts access to users of the Workspace organization.
# - Programmatic access (SA ID tokens through IAP) is NOT possible with the
#   Google-managed client; no sa-e2e / smoke-test resources exist by design.

terraform {
  required_providers {
    google = {
      source = "hashicorp/google"
    }
    google-beta = {
      source = "hashicorp/google-beta"
    }
  }
}

# Materialize the IAP service agent (created automatically when enabling via
# the console, but explicit under Terraform).
resource "google_project_service_identity" "iap" {
  provider = google-beta # project_service_identity is still beta-only
  project  = var.project_id
  service  = "iap.googleapis.com"
}

# Allow the IAP service agent to forward requests to the Cloud Run service.
resource "google_cloud_run_v2_service_iam_member" "iap_invoker" {
  name     = var.service_name
  location = var.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:service-${var.project_number}@gcp-sa-iap.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.iap]
}

# Grant every user of the Workspace organization access through IAP.
resource "google_iap_web_cloud_run_service_iam_member" "org_access" {
  # IMPORTANT: must be the project NUMBER, not the project ID. With the
  # project ID the apply succeeds but actual access is denied
  # (terraform-provider-google issue #23092).
  project                = var.project_number
  location               = var.region
  cloud_run_service_name = var.service_name
  role                   = "roles/iap.httpsResourceAccessor"
  member                 = "domain:${var.workspace_domain}"
}
