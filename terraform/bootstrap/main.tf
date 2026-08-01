# Bootstrap stack (run once per environment with LOCAL state).
# Solves the chicken-and-egg problem: creates the GCS bucket that the
# environments/{env} stack uses as its Terraform backend, plus the minimum
# set of APIs required to run the first `terraform apply` of that stack.
#
# Usage:
#   terraform init
#   terraform apply -var project_id=<PROJECT_ID> -var env=<dev|prd>

terraform {
  required_version = "~> 1.15"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.21"
    }
  }

  # Intentionally no backend block: local state only (see infrastructure.md §2).
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Minimum APIs so that the main stack's first apply (and this stack) can run.
locals {
  bootstrap_services = [
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
    "storage.googleapis.com",
    "iam.googleapis.com",
  ]
}

resource "google_project_service" "bootstrap" {
  for_each = toset(local.bootstrap_services)

  service            = each.value
  disable_on_destroy = false
}

# Terraform state bucket for environments/{env} (infrastructure.md §5).
resource "google_storage_bucket" "tfstate" {
  name                        = "altdrop-${var.env}-tfstate"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  versioning {
    enabled = true
  }

  depends_on = [google_project_service.bootstrap]
}
