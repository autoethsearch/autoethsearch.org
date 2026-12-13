# bootstrap

This is phase 0 (03 §5). It is applied first, by hand, from the admin box in an MFA-backed Identity Center session. It starts with local state; after the first apply, migrate that state into the bucket (see `versions.tf`).

## Shared account

Choose `shared_account = true` in both roots before the first deployment. Do not toggle this on existing state. Changing modes can remove managed account controls. Use the account owner's existing audit and monitoring arrangements. Shared mode skips account defaults, GuardDuty, Access Analyzer, CloudTrail and its locked bucket, and the admin policy. Production keeps project alarms and omits the account-wide event feed, log-volume alarm and Bedrock service budget. The separate mail stack can replace the active SES rule set, so leave it alone on shared accounts.

Keep your account ID, monitored email, monthly budget and alert amounts in a private file at `.sphincs-local/bootstrap.tfvars` under the repository root. Set `shared_account`, `account_id`, `alert_email`, `monthly_budget_usd` and `budget_alert_thresholds_usd`. Use the same account and email in `.sphincs-local/production.tfvars`.

For account-wide alerts, set `account_wide_budget = true` in the private bootstrap variables and keep `shared_account = true`. All projects in the billing scope count toward the monthly thresholds, including untagged costs. Skip tag activation and run the full budget plan below after backend initialization. This choice persists until you change it. Setting it back to false after tag activation restores the project filter. The optional runner ceiling stays project-specific.

For project-only alerts, if the `project` cost allocation tag is inactive, first create only the tagged state storage. From the repository root, review the six proposed additions before applying.

```sh
export AWS_DEFAULT_REGION=us-east-1
export TF_VAR_account_id="$(aws sts get-caller-identity --query Account --output text)"
export LOCAL_DIR="$PWD/.sphincs-local"
tofu -chdir=infra/bootstrap init -lockfile=readonly
tofu -chdir=infra/bootstrap plan -var-file="$LOCAL_DIR/bootstrap.tfvars" \
  -target=aws_s3_bucket_policy.state -target=aws_s3_bucket_public_access_block.state \
  -target=aws_s3_bucket_versioning.state -target=aws_s3_bucket_server_side_encryption_configuration.state \
  -out="$LOCAL_DIR/state.plan"
tofu -chdir=infra/bootstrap apply "$LOCAL_DIR/state.plan"
```

Have the billing owner [activate the project tag](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html). Activation covers all values of the key. Allow up to 24 hours for discovery and another 24 for activation. The monthly budget and optional runner threshold filter on `project=sphincs-review`. Untagged costs, including some model charges, may be missing. Monitor the bill separately. The runner threshold is independent of the monthly alerts.

For account-wide alerts or once the tag is active, create a fresh full plan. If state storage already exists in this state, expect only the budget. Review the filter, recipient and amounts before applying.

```sh
tofu -chdir=infra/bootstrap plan -var-file="$LOCAL_DIR/bootstrap.tfvars" -out="$LOCAL_DIR/budget.plan"
tofu -chdir=infra/bootstrap apply "$LOCAL_DIR/budget.plan"
export STATE_BUCKET="$(tofu -chdir=infra/bootstrap output -raw state_bucket)"
```

Continue with [state migration and production](../README.md#prepare-production). The monthly budget alerts do not stop spending.

## Dedicated account

Set `shared_account = false` in both roots to manage the following resources.

- **State bucket**: versioned, SSE-KMS with key rotation, public access blocked, TLS-only. Locking uses an S3 lock file (`use_lockfile = true` in `envs/prod/backend.tf`).
- **CloudTrail**: a multi-region management-events trail with log-file validation, writing to a bucket under **COMPLIANCE**-mode Object Lock (90 days).
- **Account defaults**: EBS encryption by default; IMDS defaults of IMDSv2 required and hop limit 1; account-level S3 public access block.
- **Budget**: the account budget, $3,000 a month, with email alerts on actual spend at $500, $1,000, $2,000 and $3,000 to `ops+alerts@sphincs.review`. Alerts only: no Budgets action is attached here, so nothing about the website reacts to spend (ADR 5080).
- **`sphincs-review-ec2-phase1`**: a read-only policy that is created here but **not attached**. The owner attaches it and detaches the admin policy.

Implements 03 §3.3 and §4.1, §5 phase 0 and §2.3 G (Audit logs). Threats: T-28, §7.3.

- **Threat detection**: GuardDuty (15-minute findings) and an account-level IAM Access Analyzer (owner decision: phase 0).

Provider: `hashicorp/aws` `= 6.75.0`, OpenTofu `>= 1.13.0, < 1.14.0`; `.terraform.lock.hcl` covers linux_amd64 and linux_arm64. Bucket names default to `sphincs-review-tofu-state-<account_id>` and `sphincs-review-cloudtrail-<account_id>`.

Not done here: the hard-ceiling Budgets action (`modules/runner-fleet`). The org trail and SCPs (owner action 13) are skipped by owner decision: the management account is off-limits (ADR 0012).

State migration after the first apply uses the gitignored `backend_override.tf` (copy `backend_override.tf.example`); always `tofu init -lockfile=readonly`.
