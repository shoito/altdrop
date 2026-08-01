# GCS backend in the prd project (bucket created by terraform/bootstrap).
terraform {
  backend "gcs" {
    bucket = "altdrop-prd-tfstate"
    prefix = "terraform/state"
  }
}
