# Cloud Run domain mapping (infrastructure.md §4).
# RISK (accepted by the user): domain mapping is still in PREVIEW, is not
# recommended for production, and high latency has been reported in some
# regions including asia-northeast1. The combination with direct IAP has no
# official validation — bootstrap steps 8/9 (IAP sign-in + latency check via
# the mapped domain) are the final acceptance gate. Fallback: use the run.app
# URL, then an external ALB (serverless NEG) if a permanent fix is needed.
#
# Prerequisite: the account applying this (sa-terraform) must be a verified
# owner of the domain in Google Search Console (§4.2).

resource "google_cloud_run_domain_mapping" "altdrop" {
  name     = var.domain # e.g. altdrop.example.com
  location = var.region

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = var.service_name
  }
}

# The DNS zone is managed outside this project: register the emitted
# resource_records (CNAME ghs.googlehosted.com) manually. If the zone were in
# Cloud DNS, a google_dns_record_set could be added here instead.
