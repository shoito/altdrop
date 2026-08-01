# Alert policies + Slack notification channel (infrastructure.md §8).
# External uptime checks are impossible behind IAP, so all alerting is
# metrics-based.

# PREREQUISITE: the Slack workspace must be linked ONCE per project via the
# Cloud Monitoring console (OAuth) BEFORE this channel can be created.
# If the workspace is not linked yet, channel creation fails — link it and
# re-apply (bootstrap step 4). No auth_token is managed in Terraform.
resource "google_monitoring_notification_channel" "slack" {
  project      = var.project_id
  display_name = "altdrop Slack (${var.slack_channel_name})"
  type         = "slack"

  labels = {
    channel_name = var.slack_channel_name
  }
}

# 1) Batch execution failure — the ONLY defense line for expired-site
#    deletion (the Custom-Time lifecycle safety net was rejected). Most
#    important alert.
resource "google_monitoring_alert_policy" "batch_failed" {
  project      = var.project_id
  display_name = "altdrop: batch job execution failed"
  combiner     = "OR"

  conditions {
    display_name = "completed_execution_count{result=failed} > 0"

    condition_threshold {
      filter          = "resource.type = \"cloud_run_job\" AND resource.labels.job_name = \"${var.job_name}\" AND metric.type = \"run.googleapis.com/job/completed_execution_count\" AND metric.labels.result = \"failed\""
      comparison      = "COMPARISON_GT"
      threshold_value = 0
      duration        = "0s"

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_SUM"
      }

      trigger {
        count = 1
      }
    }
  }

  notification_channels = [google_monitoring_notification_channel.slack.id]
}

# 2) 5xx ratio > 5% over 5 minutes.
resource "google_monitoring_alert_policy" "error_rate_5xx" {
  project      = var.project_id
  display_name = "altdrop: 5xx response ratio > 5%"
  combiner     = "OR"

  conditions {
    display_name = "5xx / all requests > 5% (5 min)"

    condition_threshold {
      filter             = "resource.type = \"cloud_run_revision\" AND resource.labels.service_name = \"${var.service_name}\" AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      denominator_filter = "resource.type = \"cloud_run_revision\" AND resource.labels.service_name = \"${var.service_name}\" AND metric.type = \"run.googleapis.com/request_count\""
      comparison         = "COMPARISON_GT"
      threshold_value    = 0.05
      duration           = "300s"

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_RATE"
        cross_series_reducer = "REDUCE_SUM"
      }

      denominator_aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_RATE"
        cross_series_reducer = "REDUCE_SUM"
      }

      trigger {
        count = 1
      }
    }
  }

  notification_channels = [google_monitoring_notification_channel.slack.id]
}

# 3) p95 latency > 5s over 10 minutes. Also serves as the degradation
#    detector for the (Preview) domain mapping. Consider excluding the
#    long-running finalize path by label/path if it becomes noisy.
resource "google_monitoring_alert_policy" "latency_p95" {
  project      = var.project_id
  display_name = "altdrop: p95 latency > 5s"
  combiner     = "OR"

  conditions {
    display_name = "request_latencies p95 > 5000ms (10 min)"

    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND resource.labels.service_name = \"${var.service_name}\" AND metric.type = \"run.googleapis.com/request_latencies\""
      comparison      = "COMPARISON_GT"
      threshold_value = 5000 # ms
      duration        = "600s"

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_PERCENTILE_95"
        cross_series_reducer = "REDUCE_MAX"
      }

      trigger {
        count = 1
      }
    }
  }

  notification_channels = [google_monitoring_notification_channel.slack.id]
}
