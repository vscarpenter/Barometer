variable "function_name" {
  description = "Lambda function name"
  type        = string
}

variable "bucket_name" {
  description = "S3 bucket name (used as the BUCKET env var for the Lambda)"
  type        = string
}

variable "bucket_arn" {
  description = "S3 bucket ARN (used for IAM resource scoping)"
  type        = string
}

variable "sns_topic_arn" {
  description = "SNS topic ARN the Lambda may publish alerts to"
  type        = string
}

variable "retention_recent_hours" {
  description = "Hours of 5-minute samples to retain in history/recent.json"
  type        = number
  default     = 48
}

variable "retention_rollup_days" {
  description = "Days of daily rollup buckets to retain in history/rollups.json"
  type        = number
  default     = 90
}

variable "providers_json" {
  description = "Optional JSON to override the compiled-in provider list at runtime (BAROMETER_PROVIDERS_JSON). Leave empty to use defaults."
  type        = string
  default     = ""
}

variable "telegram_enabled" {
  description = "Whether to also deliver outage/recovery alerts to Telegram."
  type        = bool
  default     = false
}

variable "telegram_bot_token" {
  description = "Telegram bot token used for sendMessage when telegram_enabled is true."
  type        = string
  default     = ""
  sensitive   = true
}

variable "telegram_chat_id" {
  description = "Telegram chat id, group id, or channel id used for sendMessage when telegram_enabled is true."
  type        = string
  default     = ""
}

variable "telegram_disable_notification" {
  description = "Whether Telegram alerts should be sent silently."
  type        = bool
  default     = false
}

variable "telegram_subscriptions_enabled" {
  description = "Whether to enable the public Telegram subscription flow."
  type        = bool
  default     = false
}

variable "telegram_bot_username" {
  description = "Public Telegram bot username used by the subscribe page when telegram_subscriptions_enabled is true."
  type        = string
  default     = ""
}

variable "alert_webhook_url" {
  description = "Optional generic webhook URL that receives every alert as JSON. Empty disables the channel."
  type        = string
  default     = ""
}

variable "alert_webhook_secret" {
  description = "Optional HMAC secret; when set, webhook posts carry X-Barometer-Signature: sha256=<hmac-hex>."
  type        = string
  default     = ""
  sensitive   = true
}

variable "slack_webhook_url" {
  description = "Optional Slack incoming-webhook URL for alert delivery. Empty disables the channel."
  type        = string
  default     = ""
  sensitive   = true
}

variable "slack_subscriptions_enabled" {
  description = "Whether the scheduled engine should deliver to public Slack subscriptions."
  type        = bool
  default     = false
}

variable "slack_subscriptions_table_name" {
  description = "DynamoDB table containing active Slack subscriptions."
  type        = string
  default     = ""
}

variable "slack_subscriptions_table_arn" {
  description = "DynamoDB subscription table ARN used for least-privilege IAM."
  type        = string
  default     = ""
}

variable "slack_webhook_kms_key_arn" {
  description = "KMS key ARN used to decrypt installed Slack webhooks."
  type        = string
  default     = ""
}

variable "discord_webhook_url" {
  description = "Optional Discord webhook URL for alert delivery. Empty disables the channel."
  type        = string
  default     = ""
  sensitive   = true
}

variable "bundle_dir" {
  description = "Path to the directory containing handler.mjs. Defaults to packages/engine/dist relative to the repo root."
  type        = string
  default     = ""
}
