# GCS backend in the dev project (bucket created by terraform/bootstrap).
terraform {
  backend "gcs" {
    bucket = "altdrop-dev-tfstate"
    prefix = "terraform/state"
  }
}
