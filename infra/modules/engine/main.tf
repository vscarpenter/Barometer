locals {
  # Resolve bundle directory: explicit var takes precedence over repo-relative default.
  # path.module = infra/modules/engine, so ../../../packages/engine/dist reaches the dist dir.
  bundle_dir            = var.bundle_dir != "" ? var.bundle_dir : "${path.module}/../../../packages/engine/dist"
  telegram_uses_bot_api = var.telegram_enabled || var.telegram_subscriptions_enabled
}

# ── Lambda bundle zip ──────────────────────────────────────────────────────────
# Zips handler.mjs (and any other files in dist/) into lambda.zip.
# The zip is regenerated whenever source_code_hash changes.
data "archive_file" "lambda_zip" {
  type        = "zip"
  source_dir  = local.bundle_dir
  output_path = "${path.module}/lambda.zip"
}

# ── CloudWatch Log Group ───────────────────────────────────────────────────────
# Managed explicitly so we control retention and it's deleted cleanly on destroy.
# Lambda would auto-create this group on first invocation, but that bypasses retention.
resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = 14
}

# ── Lambda Function ────────────────────────────────────────────────────────────
resource "aws_lambda_function" "engine" {
  function_name    = var.function_name
  role             = aws_iam_role.lambda_exec.arn
  runtime          = "nodejs24.x"
  handler          = "handler.handler" # handler.mjs exports { handler }
  filename         = data.archive_file.lambda_zip.output_path
  source_code_hash = data.archive_file.lambda_zip.output_base64sha256
  # 60s headroom for the single-wave fetch of all providers when several are slow
  # and hit retry backoff. Billed per actual ms, so the ceiling is free unless used.
  timeout     = 60
  memory_size = 256

  environment {
    variables = merge(
      {
        BUCKET                 = var.bucket_name
        SNS_TOPIC_ARN          = var.sns_topic_arn
        RETENTION_RECENT_HOURS = tostring(var.retention_recent_hours)
        RETENTION_ROLLUP_DAYS  = tostring(var.retention_rollup_days)
      },
      # Only inject BAROMETER_PROVIDERS_JSON when a non-empty override is supplied.
      var.providers_json != "" ? { BAROMETER_PROVIDERS_JSON = var.providers_json } : {},
      # Telegram is optional; keep the default deployment SNS-only and avoid
      # putting empty secret-like values into the Lambda environment.
      local.telegram_uses_bot_api ? {
        TELEGRAM_BOT_TOKEN            = var.telegram_bot_token
        TELEGRAM_DISABLE_NOTIFICATION = tostring(var.telegram_disable_notification)
      } : {},
      var.telegram_enabled ? {
        TELEGRAM_ENABLED = "true"
        TELEGRAM_CHAT_ID = var.telegram_chat_id
      } : {},
      var.telegram_subscriptions_enabled ? {
        TELEGRAM_SUBSCRIPTIONS_ENABLED = "true"
        TELEGRAM_BOT_USERNAME          = var.telegram_bot_username
      } : {}
    )
  }

  lifecycle {
    precondition {
      condition     = !var.telegram_enabled || (var.telegram_bot_token != "" && var.telegram_chat_id != "")
      error_message = "telegram_bot_token and telegram_chat_id are required when telegram_enabled is true."
    }

    precondition {
      condition     = !var.telegram_subscriptions_enabled || (var.telegram_bot_token != "" && var.telegram_bot_username != "")
      error_message = "telegram_bot_token and telegram_bot_username are required when telegram_subscriptions_enabled is true."
    }
  }

  # Ensure the log group exists before Lambda can write its first log stream.
  depends_on = [aws_cloudwatch_log_group.lambda]
}
