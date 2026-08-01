terraform {
  required_version = "~> 1.15"

  required_providers {
    # iap_enabled on google_cloud_run_v2_service is GA since hashicorp/google
    # v7.21.0 (PR hashicorp/terraform-provider-google#26161).
    google = {
      source  = "hashicorp/google"
      version = "~> 7.21"
    }
    # google_project_service_identity (modules/iap) is still beta-only.
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 7.21"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

provider "google-beta" {
  project = var.project_id
  region  = var.region
}
