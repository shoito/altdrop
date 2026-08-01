# altdrop environment stack. dev and prd are identical except for
# terraform.tfvars (and the backend bucket name) — no per-environment logic
# is allowed in modules (infrastructure.md §2).

module "project_services" {
  source     = "../../modules/project-services"
  project_id = var.project_id
}

module "service_accounts" {
  source     = "../../modules/service-accounts"
  project_id = var.project_id
  env        = var.env

  depends_on = [module.project_services]
}

module "storage" {
  source          = "../../modules/storage"
  env             = var.env
  region          = var.region
  domain          = var.domain
  sa_server_email = module.service_accounts.sa_server_email
  sa_batch_email  = module.service_accounts.sa_batch_email

  depends_on = [module.project_services]
}

module "artifact_registry" {
  source          = "../../modules/artifact-registry"
  region          = var.region
  sa_deploy_email = module.service_accounts.sa_deploy_email

  depends_on = [module.project_services]
}

module "run_service" {
  source          = "../../modules/run-service"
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
  source         = "../../modules/run-job"
  env            = var.env
  region         = var.region
  sa_batch_email = module.service_accounts.sa_batch_email

  depends_on = [module.project_services]
}

module "scheduler" {
  source             = "../../modules/scheduler"
  project_id         = var.project_id
  region             = var.region
  job_name           = module.run_job.job_name
  sa_scheduler_email = module.service_accounts.sa_scheduler_email

  depends_on = [module.project_services]
}

module "iap" {
  source           = "../../modules/iap"
  project_id       = var.project_id
  project_number   = var.project_number
  region           = var.region
  service_name     = module.run_service.service_name
  workspace_domain = var.workspace_domain

  depends_on = [module.project_services]
}

module "domain_mapping" {
  source       = "../../modules/domain-mapping"
  project_id   = var.project_id
  region       = var.region
  domain       = var.domain
  sites_domain = var.sites_domain
  service_name = module.run_service.service_name

  depends_on = [module.project_services]
}

module "monitoring" {
  source             = "../../modules/monitoring"
  project_id         = var.project_id
  service_name       = module.run_service.service_name
  job_name           = module.run_job.job_name
  slack_channel_name = var.slack_channel_name

  depends_on = [module.project_services]
}

module "wif" {
  source            = "../../modules/wif"
  project_id        = var.project_id
  github_repository = var.github_repository
  sa_deploy_name    = module.service_accounts.sa_deploy_name
  sa_terraform_name = module.service_accounts.sa_terraform_name

  depends_on = [module.project_services]
}
