resource "aws_cloudwatch_event_rule" "site_watch" {
  count               = var.enable_site_watch ? 1 : 0
  name                = "${var.name_prefix}-site-watch"
  schedule_expression = "rate(2 minutes)"
  lifecycle {
    precondition {
      condition     = var.content_repo == var.platform_repo && trimsuffix(var.task_api_base, "/") == "https://sphincs.review"
      error_message = "The site watch is restricted to the production review."
    }
  }
}

resource "aws_lambda_permission" "site_watch" {
  count         = var.enable_site_watch ? 1 : 0
  statement_id  = "site-watch-schedule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.broker["site-watch"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.site_watch[0].arn
}

resource "aws_lambda_function_event_invoke_config" "site_watch" {
  count                        = var.enable_site_watch ? 1 : 0
  function_name                = aws_lambda_function.broker["site-watch"].function_name
  maximum_retry_attempts       = 0
  maximum_event_age_in_seconds = 60
}

resource "aws_cloudwatch_event_target" "site_watch" {
  count = var.enable_site_watch ? 1 : 0
  rule  = aws_cloudwatch_event_rule.site_watch[0].name
  arn   = aws_lambda_function.broker["site-watch"].arn
  input = jsonencode({ action = "check-site" })
  retry_policy {
    maximum_event_age_in_seconds = 60
    maximum_retry_attempts       = 0
  }
  depends_on = [aws_lambda_permission.site_watch, aws_lambda_function_event_invoke_config.site_watch]
}

resource "aws_cloudwatch_log_metric_filter" "publication_heartbeat" {
  count          = var.enable_site_watch ? 1 : 0
  name           = "${var.name_prefix}-publication-heartbeat"
  log_group_name = aws_cloudwatch_log_group.broker["site-watch"].name
  pattern        = "\"site-watch.fresh\""
  metric_transformation {
    name      = "FreshPages"
    namespace = "Sphincs/Site"
    value     = "1"
  }
}
