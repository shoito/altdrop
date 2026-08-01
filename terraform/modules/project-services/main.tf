# Enables the project APIs required by altdrop (infrastructure.md §3).
# compute.googleapis.com is intentionally absent (no external ALB).

locals {
  services = [
    "run.googleapis.com",
    "iap.googleapis.com",
    "storage.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudscheduler.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "monitoring.googleapis.com",
    "logging.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    # Not listed in infrastructure.md §3 but required to manage service
    # accounts and Workload Identity Federation resources.
    "iam.googleapis.com",
  ]
}

resource "google_project_service" "enabled" {
  for_each = toset(local.services)

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}
