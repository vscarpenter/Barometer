# ── Dependency ordering note ───────────────────────────────────────────────────
#
# storage and cdn have a mutual dependency that is broken by splitting the bucket
# policy out of the storage module:
#
#   module.storage  →  creates bucket + access block  →  outputs regional domain name
#        ↓
#   module.cdn      →  uses bucket domain to create distribution  →  outputs distribution ARN
#        ↓
#   aws_s3_bucket_policy  →  uses both bucket_id (storage) AND distribution_arn (cdn)
#
# This keeps each module cycle-free while the root resource has both values available.

# ── Alerting (no upstream dependencies) ───────────────────────────────────────
module "alerting" {
  source = "./modules/alerting"

  topic_name  = "${var.name_prefix}-alerts"
  alert_email = var.alert_email
}

# ── Storage: bucket + public-access block only (no policy yet) ─────────────────
module "storage" {
  source = "./modules/storage"

  bucket_name = var.bucket_name
}

# ── Public Slack subscriptions (optional HTTP API + state + secrets) ───────────
module "slack_subscriptions" {
  count  = var.slack_subscriptions_enabled ? 1 : 0
  source = "./modules/slack_subscriptions"

  name_prefix        = var.name_prefix
  client_id          = var.slack_client_id
  oauth_redirect_uri = "https://${var.domain_name}/api/slack/oauth/callback"
  public_base_url    = "https://${var.domain_name}"
  providers_json     = var.providers_json
  sns_topic_arn      = module.alerting.topic_arn
}

# ── CDN: distribution + ACM cert + Route53 records ────────────────────────────
# Receives both the default and aliased AWS providers; ACM must be in us-east-1.
module "cdn" {
  source = "./modules/cdn"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  bucket_regional_domain_name = module.storage.bucket_regional_domain_name
  bucket_id                   = module.storage.bucket_id
  domain_name                 = var.domain_name
  route53_zone_id             = var.route53_zone_id
  slack_subscriptions_enabled = var.slack_subscriptions_enabled
  api_domain_name             = try(module.slack_subscriptions[0].api_domain_name, "")
}

# ── Bucket policy: lives here (not in storage) to break the circular dep ───────
# The OAC condition grants ONLY this specific CloudFront distribution s3:GetObject.
# No other principal — not public, not Lambda (Lambda uses its IAM role, not OAC).
resource "aws_s3_bucket_policy" "allow_cloudfront" {
  bucket = module.storage.bucket_id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid    = "AllowCloudFrontOACRead"
      Effect = "Allow"
      Principal = {
        Service = "cloudfront.amazonaws.com"
      }
      Action   = "s3:GetObject"
      Resource = "${module.storage.bucket_arn}/*"
      Condition = {
        StringEquals = {
          "AWS:SourceArn" = module.cdn.distribution_arn
        }
      }
    }]
  })
}

# ── Engine: Lambda + log group + IAM ──────────────────────────────────────────
module "engine" {
  source = "./modules/engine"

  function_name                  = "${var.name_prefix}-engine"
  bucket_name                    = module.storage.bucket_id
  bucket_arn                     = module.storage.bucket_arn
  sns_topic_arn                  = module.alerting.topic_arn
  retention_recent_hours         = var.retention_recent_hours
  retention_rollup_days          = var.retention_rollup_days
  providers_json                 = var.providers_json
  telegram_enabled               = var.telegram_enabled
  telegram_bot_token             = var.telegram_bot_token
  telegram_chat_id               = var.telegram_chat_id
  telegram_disable_notification  = var.telegram_disable_notification
  telegram_subscriptions_enabled = var.telegram_subscriptions_enabled
  telegram_bot_username          = var.telegram_bot_username
  alert_webhook_url              = var.alert_webhook_url
  alert_webhook_secret           = var.alert_webhook_secret
  slack_webhook_url              = var.slack_webhook_url
  discord_webhook_url            = var.discord_webhook_url
  slack_subscriptions_enabled    = var.slack_subscriptions_enabled
  slack_subscriptions_table_name = try(module.slack_subscriptions[0].table_name, "")
  slack_subscriptions_table_arn  = try(module.slack_subscriptions[0].table_arn, "")
  slack_webhook_kms_key_arn      = try(module.slack_subscriptions[0].webhook_kms_key_arn, "")
}

# ── Schedule: EventBridge Scheduler + invocation role ─────────────────────────
module "schedule" {
  source = "./modules/schedule"

  schedule_name          = "${var.name_prefix}-engine-schedule"
  function_arn           = module.engine.function_arn
  check_interval_minutes = var.check_interval_minutes
}

# ── Monitoring: CloudWatch alarms → SNS ───────────────────────────────────────
module "monitoring" {
  source = "./modules/monitoring"

  function_name = module.engine.function_name
  sns_topic_arn = module.alerting.topic_arn
  alarm_prefix  = var.name_prefix
}
