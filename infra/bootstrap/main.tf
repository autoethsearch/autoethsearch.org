# bootstrap: applied first, by hand, from the admin box (03 §4.1, §5 phase 0, §3.3, §2.3 G).
# State bucket, CloudTrail with a compliance Object Lock bucket, budgets, EBS encryption and IMDSv2 defaults,
# GuardDuty, IAM Access Analyzer, and the read-only phase-1 admin-box policy. Threats T-28, §7.3.

# ---------------------------------------------------------------- threat detection (03 §2.3 G, §5 phase 0)
# Owner decision (session 2): GuardDuty and IAM Access Analyzer are phase-0 controls, so they live here.

resource "aws_guardduty_detector" "this" {
  count                        = var.shared_account ? 0 : 1
  enable                       = true
  finding_publishing_frequency = "FIFTEEN_MINUTES"
}

resource "aws_accessanalyzer_analyzer" "account" {
  count         = var.shared_account ? 0 : 1
  analyzer_name = "sphincs-review-account"
  type          = "ACCOUNT"
}

# ---------------------------------------------------------------- account-wide defaults (03 §3.3)

resource "aws_ebs_encryption_by_default" "this" {
  count   = var.shared_account ? 0 : 1
  enabled = true
}

resource "aws_ec2_instance_metadata_defaults" "this" {
  count                       = var.shared_account ? 0 : 1
  http_tokens                 = "required"
  http_put_response_hop_limit = 1
}

resource "aws_s3_account_public_access_block" "this" {
  count                   = var.shared_account ? 0 : 1
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ---------------------------------------------------------------- state bucket (versioned, encrypted, S3 lockfile)

resource "aws_kms_key" "state" {
  description         = "sphincs-review OpenTofu state"
  enable_key_rotation = true
}

resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket_name
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.state.arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "TlsOnly"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# ---------------------------------------------------------------- CloudTrail + compliance-mode Object Lock bucket

resource "aws_s3_bucket" "trail" {
  count               = var.shared_account ? 0 : 1
  bucket              = local.trail_bucket_name
  object_lock_enabled = true
}

resource "aws_s3_bucket_versioning" "trail" {
  count  = var.shared_account ? 0 : 1
  bucket = aws_s3_bucket.trail[count.index].id
  versioning_configuration {
    status = "Enabled"
  }
}

# COMPLIANCE, not GOVERNANCE: the admin role holds s3:BypassGovernanceRetention (03 §1.1, §2.3 G).
resource "aws_s3_bucket_object_lock_configuration" "trail" {
  count  = var.shared_account ? 0 : 1
  bucket = aws_s3_bucket.trail[count.index].id
  rule {
    default_retention {
      mode = "COMPLIANCE"
      days = var.trail_lock_days
    }
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "trail" {
  count  = var.shared_account ? 0 : 1
  bucket = aws_s3_bucket.trail[count.index].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "trail" {
  count                   = var.shared_account ? 0 : 1
  bucket                  = aws_s3_bucket.trail[count.index].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

locals {
  state_bucket_name = coalesce(var.state_bucket_name, "sphincs-review-tofu-state-${var.account_id}")
  trail_bucket_name = coalesce(var.trail_bucket_name, "sphincs-review-cloudtrail-${var.account_id}")
  trail_name        = "sphincs-review-management"
  trail_arn         = "arn:aws:cloudtrail:${var.region}:${var.account_id}:trail/${local.trail_name}"
}

resource "aws_s3_bucket_policy" "trail" {
  count  = var.shared_account ? 0 : 1
  bucket = aws_s3_bucket.trail[count.index].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "CloudTrailAclCheck"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:GetBucketAcl"
        Resource  = aws_s3_bucket.trail[count.index].arn
        Condition = { StringEquals = { "aws:SourceArn" = local.trail_arn } }
      },
      {
        Sid       = "CloudTrailWrite"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.trail[count.index].arn}/AWSLogs/${var.account_id}/*"
        Condition = { StringEquals = { "s3:x-amz-acl" = "bucket-owner-full-control", "aws:SourceArn" = local.trail_arn } }
      }
    ]
  })
}

resource "aws_cloudtrail" "management" {
  count                         = var.shared_account ? 0 : 1
  name                          = local.trail_name
  s3_bucket_name                = aws_s3_bucket.trail[count.index].id
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
  depends_on                    = [aws_s3_bucket_policy.trail]
}

# ---------------------------------------------------------------- monthly budget alerts (03 §2.3 H)
# ALERTS ONLY (owner decision, ADR 5080): this budget has no aws_budgets_budget_action. The website must never
# go down for budget reasons; the only budget-driven action is the runner-fleet hard ceiling, which denies
# ec2:RunInstances to the job dispatcher role and nothing else.

resource "aws_budgets_budget" "monthly" {
  name         = "sphincs-review-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "cost_filter" {
    for_each = var.shared_account && !var.account_wide_budget ? [1] : []
    content {
      name   = "TagKeyValue"
      values = ["user:project$sphincs-review"]
    }
  }

  dynamic "notification" {
    for_each = var.budget_alert_thresholds_usd
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "ABSOLUTE_VALUE"
      notification_type          = "ACTUAL"
      subscriber_email_addresses = [var.alert_email]
    }
  }
}

# ---------------------------------------------------------------- phase-1 read-only admin-box policy (03 §5 phase 0)
# Created only. Attaching it to sphincs-review-ec2-role and detaching sphincs-review-ec2-admin-use1 is an
# owner action done in an MFA-backed Identity Center session (Q-I14).

resource "aws_iam_policy" "admin_box_phase1" {
  count       = var.shared_account ? 0 : 1
  name        = "sphincs-review-ec2-phase1"
  description = "Strictly read-only admin-box role (no EIP, DNS or IAM mutation)"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid    = "ReadOnly"
      Effect = "Allow"
      Action = [
        "ec2:Describe*",
        "cloudwatch:Describe*", "cloudwatch:Get*", "cloudwatch:List*",
        "servicequotas:Get*", "servicequotas:List*",
        "route53:Get*", "route53:List*", "route53:TestDNSAnswer",
      ]
      Resource = "*"
    }]
  })
}
