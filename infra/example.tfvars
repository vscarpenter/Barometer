# ── Required ───────────────────────────────────────────────────────────────────

# Route53 hosted zone ID for barometer.vinny.dev (or your domain_name below).
# Find with: aws route53 list-hosted-zones-by-name --dns-name barometer.vinny.dev
route53_zone_id = "Z0123456789ABCDEFGHIJ"

# Email address to receive outage/recovery alerts.
# AWS will send a subscription confirmation email to this address — you must click it.
alert_email = "you@example.com"

# ── Optional overrides (shown with their defaults) ─────────────────────────────

# AWS region for the stack. ACM cert is always created in us-east-1 regardless.
# region = "us-east-1"

# S3 bucket name — must be globally unique. If "barometer-data" is taken, change this.
# bucket_name = "barometer-data"

# Prefix for Lambda, SNS topic, alarms, and schedule names.
# name_prefix = "barometer"

# Custom domain served by CloudFront.
# domain_name = "barometer.vinny.dev"

# How often EventBridge Scheduler triggers the engine.
# check_interval_minutes = 5

# Hours of 5-minute samples kept in history/recent.json.
# retention_recent_hours = 48

# Days of daily rollup buckets kept in history/rollups.json.
# retention_rollup_days = 90

# JSON string to override the compiled-in provider list at runtime.
# Leave empty to use the 17-source list compiled into the Lambda bundle.
# providers_json = ""

# Also send outage/recovery alerts to Telegram.
# 1. Create a bot with @BotFather and copy its token.
# 2. Send the bot a message, add it to a group, or add it to a channel.
# 3. Use getUpdates (or Telegram's UI/admin tooling) to find the target chat id.
# telegram_enabled = false
# telegram_bot_token = "123456789:replace-me"
# telegram_chat_id = "-1001234567890"
# telegram_disable_notification = false

# Open a public /subscribe.html flow backed by the same Telegram bot.
# Visitors press Start in the bot; the scheduled Lambda polls updates and stores
# active chat ids privately under the bucket's private/ prefix. Do not configure
# a Telegram webhook for the bot while this long-polling flow is enabled.
# telegram_subscriptions_enabled = false
# telegram_bot_username = "Barometer_vinny_dev_bot"

# Webhook alert channels (each URL is its own opt-in; alerts flow through every
# configured channel — SNS email always, plus any of these).
# Generic JSON webhook; the optional secret adds X-Barometer-Signature (HMAC-SHA256).
# alert_webhook_url = "https://example.com/hooks/barometer"
# alert_webhook_secret = "replace-me"
# Slack incoming webhook (https://api.slack.com/messaging/webhooks).
# slack_webhook_url = "https://hooks.slack.com/services/T000/B000/XXXX"
# Public distributed Slack app installation flow. This creates DynamoDB, KMS,
# Secrets Manager metadata, API Gateway, and a dedicated Lambda. After apply,
# populate the output slack_app_secret_name with clientSecret + signingSecret,
# then apply slack-app-manifest.yaml in Slack and activate distribution.
# slack_subscriptions_enabled = false
# slack_client_id = "1234567890.1234567890"
# Discord channel webhook (Server Settings → Integrations → Webhooks).
# discord_webhook_url = "https://discord.com/api/webhooks/000/XXXX"
