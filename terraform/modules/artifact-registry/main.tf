# Docker repository `altdrop` + cleanup policies (infrastructure.md §3).
# Images are tagged with the commit SHA by CI; the policies below keep SHA
# tags for 90 days (rollback window, cicd.md §7) and always keep the most
# recent N versions.

resource "google_artifact_registry_repository" "altdrop" {
  repository_id = var.repository_id
  location      = var.region
  format        = "DOCKER"
  description   = "altdrop server/batch container images"

  # KEEP policies take precedence over DELETE policies.
  cleanup_policies {
    id     = "keep-most-recent"
    action = "KEEP"

    most_recent_versions {
      keep_count = var.keep_count
    }
  }

  cleanup_policies {
    id     = "delete-older-than-90d"
    action = "DELETE"

    condition {
      tag_state  = "ANY"
      older_than = "7776000s" # 90 days
    }
  }
}

# CI deploy SA can push images (repository-scoped, not project-level).
resource "google_artifact_registry_repository_iam_member" "sa_deploy_writer" {
  repository = google_artifact_registry_repository.altdrop.name
  location   = google_artifact_registry_repository.altdrop.location
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${var.sa_deploy_email}"
}
