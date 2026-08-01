variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "github_repository" {
  description = "GitHub repository allowed to federate, e.g. your-org/altdrop"
  type        = string
}

variable "sa_deploy_name" {
  description = "Full resource name of sa-deploy (projects/{p}/serviceAccounts/{email})"
  type        = string
}

variable "sa_terraform_name" {
  description = "Full resource name of sa-terraform (projects/{p}/serviceAccounts/{email})"
  type        = string
}
