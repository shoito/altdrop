# Cloud Run v2 service `altdrop` (infrastructure.md §6).
# - Direct IAP integration (iap_enabled): auth is enforced on ALL ingress
#   paths (run.app default URL and domain mapping), so INGRESS_TRAFFIC_ALL
#   is safe without an ALB.
# - The image is CI-managed (deploy.yml swaps it); Terraform ignores it.

resource "google_cloud_run_v2_service" "altdrop" {
  name        = var.service_name
  location    = var.region
  ingress     = "INGRESS_TRAFFIC_ALL"
  iap_enabled = true

  template {
    service_account                  = var.sa_server_email
    max_instance_request_concurrency = 16     # compatible with zip extraction (semaphore of 2)
    timeout                          = "900s" # finalize up to 15 min (< Cloud Run 60 min limit)

    containers {
      # Placeholder on first apply (bootstrap step 7 swaps in the real image).
      image = var.image

      ports {
        container_port = 8787
      }

      resources {
        # /tmp is memory-backed; 2Gi is enough for the 100 MiB zip limit.
        limits = {
          cpu    = "2"
          memory = "2Gi"
        }
      }

      # Matches application.md §9.3. IAP_AUDIENCE needs the project number,
      # so Terraform is the only natural place to assemble it.
      # AUTH_MODE / DEV_USER_EMAIL / STORAGE_EMULATOR_HOST must NOT be set
      # in production.
      env {
        name  = "GCS_BUCKET"
        value = "altdrop-${var.env}-sites"
      }
      env {
        name  = "IAP_AUDIENCE"
        value = "/projects/${var.project_number}/locations/${var.region}/services/${var.service_name}"
      }
      env {
        name  = "ADMIN_EMAILS"
        value = var.admin_emails
      }
      env {
        name  = "PUBLIC_ORIGIN"
        value = "https://${var.domain}"
      }
      # Site-serving origin (§8). SITES_PORT stays unset in production: one
      # port, split by Host header.
      env {
        name  = "SITES_ORIGIN"
        value = "https://${var.sites_domain}"
      }

      # /healthz is probe-only (probes bypass ingress, hence unaffected by IAP).
      startup_probe {
        http_get {
          path = "/healthz"
          port = 8787
        }
      }
      liveness_probe {
        http_get {
          path = "/healthz"
          port = 8787
        }
      }
    }

    scaling {
      min_instance_count = 0
      max_instance_count = 5
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image] # image is CI-managed
  }
}
