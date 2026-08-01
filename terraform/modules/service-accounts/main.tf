# Service accounts + their project/SA-scoped grants (infrastructure.md §9).
# Resource-scoped grants live next to their target resource:
#   - sites bucket objectAdmin  -> modules/storage
#   - AR repository writer      -> modules/artifact-registry
#   - job-scoped run.invoker    -> modules/scheduler
#   - IAP agent invoker / web accessor -> modules/iap
#   - workloadIdentityUser      -> modules/wif

resource "google_service_account" "sa_server" {
  project      = var.project_id
  account_id   = "sa-server"
  display_name = "altdrop Cloud Run service runtime"
}

resource "google_service_account" "sa_batch" {
  project      = var.project_id
  account_id   = "sa-batch"
  display_name = "altdrop Cloud Run job runtime"
}

resource "google_service_account" "sa_scheduler" {
  project      = var.project_id
  account_id   = "sa-scheduler"
  display_name = "altdrop Cloud Scheduler invoker"
}

resource "google_service_account" "sa_deploy" {
  project      = var.project_id
  account_id   = "sa-deploy"
  display_name = "altdrop CI deploy (image push + revision update)"
}

resource "google_service_account" "sa_terraform" {
  project      = var.project_id
  account_id   = "sa-terraform"
  display_name = "altdrop Terraform plan/apply"
}

# --- sa-deploy: image push + revision update only ---

resource "google_project_iam_member" "sa_deploy_run_developer" {
  project = var.project_id
  role    = "roles/run.developer"
  member  = "serviceAccount:${google_service_account.sa_deploy.email}"
}

# Deploying a revision requires actAs on the runtime SAs.
resource "google_service_account_iam_member" "sa_deploy_act_as_server" {
  service_account_id = google_service_account.sa_server.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.sa_deploy.email}"
}

resource "google_service_account_iam_member" "sa_deploy_act_as_batch" {
  service_account_id = google_service_account.sa_batch.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.sa_deploy.email}"
}

# --- sa-terraform: project-level admin roles for plan/apply ---

locals {
  sa_terraform_project_roles = [
    "roles/run.admin",
    "roles/storage.admin",
    "roles/iap.admin",
    "roles/iam.serviceAccountAdmin",
    "roles/resourcemanager.projectIamAdmin",
    "roles/cloudscheduler.admin",
    "roles/artifactregistry.admin",
    "roles/monitoring.admin",
    # Required so CI-driven `terraform apply` (as sa-terraform) can manage
    # the WIF pool/provider and enable project APIs.
    "roles/iam.workloadIdentityPoolAdmin",
    "roles/serviceusage.serviceUsageAdmin",
  ]
}

resource "google_project_iam_member" "sa_terraform" {
  for_each = toset(local.sa_terraform_project_roles)

  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.sa_terraform.email}"
}

# State bucket access (bucket is created by terraform/bootstrap).
resource "google_storage_bucket_iam_member" "sa_terraform_tfstate" {
  bucket = "altdrop-${var.env}-tfstate"
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.sa_terraform.email}"
}
