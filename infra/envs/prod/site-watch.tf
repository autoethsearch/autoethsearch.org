# A failed or silent timer also stops producing fresh-page observations.
resource "aws_cloudwatch_metric_alarm" "publication_heartbeat" {
  count               = var.enable_site_watch ? 1 : 0
  alarm_name          = "${var.name_prefix}-publication-stale"
  alarm_description   = "No fresh board and leaderboard observation. Check site-watch, site.yml and the deployer."
  namespace           = "Sphincs/Site"
  metric_name         = "FreshPages"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"
  alarm_actions       = [module.observability.alerts_topic_arn]
  ok_actions          = [module.observability.alerts_topic_arn]
}
