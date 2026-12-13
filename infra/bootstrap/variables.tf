variable "shared_account" {
  description = "Use project-scoped resources and leave account-wide controls to the account owner. Choose once before the first apply."
  type        = bool
  nullable    = false
}

variable "account_id" {
  description = "AWS account ID for this deployment."
  type        = string
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "state_bucket_name" {
  description = "Defaults to sphincs-review-tofu-state-<account_id>. Must equal the bucket in envs/prod/backend.tf."
  type        = string
  default     = null
}

variable "trail_bucket_name" {
  description = "Defaults to sphincs-review-cloudtrail-<account_id>."
  type        = string
  default     = null
}

variable "trail_lock_days" {
  description = "CloudTrail bucket Object Lock in COMPLIANCE mode (03 §2.3 G: for example 90 days)."
  type        = number
  default     = 90
}

variable "account_wide_budget" {
  description = "Include all account spending in the monthly alerts even when shared_account is true. This does not change the runner ceiling or account security settings."
  type        = bool
  default     = false
  nullable    = false
}

variable "monthly_budget_usd" {
  description = "Account budget (owner decision, session 3: $3,000/month, ADR 5080). Alerts only: no Budgets action is attached."
  type        = number
  default     = 3000
  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be positive."
  }
}

variable "budget_alert_thresholds_usd" {
  description = "Email alerts on actual spend (owner decision, session 3: $500, $1,000, $2,000 and $3,000 a month; ADR 5080)."
  type        = list(number)
  default     = [500, 1000, 2000, 3000]
}

variable "alert_email" {
  description = "Budget alert address (03 §5.1 action 12). Mail to the domain is received by SES (ADR 5081)."
  type        = string
  default     = "ops+alerts@sphincs.review"
}
