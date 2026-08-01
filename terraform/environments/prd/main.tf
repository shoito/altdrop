# The whole environment lives in modules/env-stack so dev and prd cannot drift
# apart (infrastructure.md §2). Only backend.tf and terraform.tfvars differ.

module "stack" {
  source = "../../modules/env-stack"

  project_id         = var.project_id
  project_number     = var.project_number
  env                = var.env
  region             = var.region
  domain             = var.domain
  sites_domain       = var.sites_domain
  workspace_domain   = var.workspace_domain
  admin_emails       = var.admin_emails
  slack_channel_name = var.slack_channel_name
  github_repository  = var.github_repository
}
