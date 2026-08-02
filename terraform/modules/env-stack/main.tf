# altdrop environment stack: the whole set of resources one environment needs.
# environments/{dev,prd} instantiate this module and differ only in
# terraform.tfvars and the backend bucket name — no per-environment logic is
# allowed here or in the modules below (infrastructure.md §2).

terraform {
  required_providers {
    google = {
      source = "hashicorp/google"
    }
    # modules/iap uses google_project_service_identity (beta-only).
    google-beta = {
      source = "hashicorp/google-beta"
    }
  }
}

module "project_services" {
  source     = "../project-services"
  project_id = var.project_id
}

module "service_accounts" {
  source     = "../service-accounts"
  project_id = var.project_id
  env        = var.env

  depends_on = [module.project_services]
}

module "storage" {
  source          = "../storage"
  env             = var.env
  region          = var.region
  domain          = var.domain
  sa_server_email = module.service_accounts.sa_server_email
  sa_batch_email  = module.service_accounts.sa_batch_email

  depends_on = [module.project_services]
}

module "artifact_registry" {
  source          = "../artifact-registry"
  region          = var.region
  sa_deploy_email = module.service_accounts.sa_deploy_email

  depends_on = [module.project_services]
}

module "run_service" {
  source          = "../run-service"
  env             = var.env
  region          = var.region
  project_number  = var.project_number
  domain          = var.domain
  sites_domain    = var.sites_domain
  admin_emails    = var.admin_emails
  sa_server_email = module.service_accounts.sa_server_email

  depends_on = [module.project_services]
}

module "run_job" {
  source         = "../run-job"
  env            = var.env
  region         = var.region
  sa_batch_email = module.service_accounts.sa_batch_email

  depends_on = [module.project_services]
}

module "scheduler" {
  source             = "../scheduler"
  project_id         = var.project_id
  region             = var.region
  job_name           = module.run_job.job_name
  sa_scheduler_email = module.service_accounts.sa_scheduler_email

  depends_on = [module.project_services]
}

module "iap" {
  source         = "../iap"
  project_id     = var.project_id
  project_number = var.project_number
  region         = var.region
  service_name   = module.run_service.service_name
  iap_members    = var.iap_members

  depends_on = [module.project_services]
}

module "domain_mapping" {
  source       = "../domain-mapping"
  project_id   = var.project_id
  region       = var.region
  domain       = var.domain
  sites_domain = var.sites_domain
  service_name = module.run_service.service_name

  depends_on = [module.project_services]
}

module "monitoring" {
  # Every alert policy routes to the Slack channel, so an environment with no
  # channel configured gets no monitoring at all rather than policies that
  # notify nobody. Opting out is explicit: slack_channel_name has no default.
  count = var.slack_channel_name == "" ? 0 : 1

  source             = "../monitoring"
  project_id         = var.project_id
  service_name       = module.run_service.service_name
  job_name           = module.run_job.job_name
  slack_channel_name = var.slack_channel_name

  depends_on = [module.project_services]
}

module "wif" {
  source            = "../wif"
  project_id        = var.project_id
  github_repository = var.github_repository
  sa_deploy_name    = module.service_accounts.sa_deploy_name
  sa_terraform_name = module.service_accounts.sa_terraform_name

  depends_on = [module.project_services]
}
