# Workload Identity Federation for GitHub Actions — SA impersonation style
# (infrastructure.md §9). One pool/provider per environment project.
#
# Branch -> environment enforcement is deliberately NOT done here with ref
# conditions (PR events use refs/pull/N/merge); it is handled by GitHub
# Environments (deployment branch restriction + prd required reviewers).

resource "google_iam_workload_identity_pool" "github" {
  project                   = var.project_id
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"
  description               = "OIDC federation for GitHub Actions (altdrop)"
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC"

  # Restrict to this repository only (mandatory).
  attribute_condition = "assertion.repository == \"${var.github_repository}\""

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
  }

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# Allow tokens of this repository to impersonate the CI service accounts.
locals {
  principal_set = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

resource "google_service_account_iam_member" "sa_deploy_wif" {
  service_account_id = var.sa_deploy_name
  role               = "roles/iam.workloadIdentityUser"
  member             = local.principal_set
}

resource "google_service_account_iam_member" "sa_terraform_wif" {
  service_account_id = var.sa_terraform_name
  role               = "roles/iam.workloadIdentityUser"
  member             = local.principal_set
}
