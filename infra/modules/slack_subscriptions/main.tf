locals {
  bundle_dir = var.bundle_dir != "" ? var.bundle_dir : "${path.module}/../../../packages/engine/dist"
}

data "archive_file" "lambda_zip" {
  type        = "zip"
  source_dir  = local.bundle_dir
  output_path = "${path.module}/lambda.zip"
}

resource "aws_kms_key" "slack_webhooks" {
  description             = "Encrypt public Barometer Slack incoming webhooks"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "slack_webhooks" {
  name          = "alias/${var.name_prefix}-slack-webhooks"
  target_key_id = aws_kms_key.slack_webhooks.key_id
}

resource "aws_dynamodb_table" "subscriptions" {
  name         = "${var.name_prefix}-slack-subscriptions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  attribute {
    name = "activeStatus"
    type = "S"
  }

  attribute {
    name = "activeSort"
    type = "S"
  }

  global_secondary_index {
    name            = "active-status-index"
    projection_type = "ALL"

    key_schema {
      attribute_name = "activeStatus"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "activeSort"
      key_type       = "RANGE"
    }
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = aws_kms_key.slack_webhooks.arn
  }
}

# Terraform owns only the secret metadata. Populate the value after apply with:
# {"clientSecret":"...","signingSecret":"..."}
resource "aws_secretsmanager_secret" "slack_app" {
  name                    = "${var.name_prefix}/slack-app"
  description             = "Slack OAuth client and request-signing secrets for Barometer"
  recovery_window_in_days = 7
}

resource "aws_cloudwatch_log_group" "api_lambda" {
  name              = "/aws/lambda/${var.name_prefix}-slack-api"
  retention_in_days = 14
}

resource "aws_lambda_function" "api" {
  function_name    = "${var.name_prefix}-slack-api"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs24.x"
  handler          = "handler.slackSubscriptionsHandler"
  filename         = data.archive_file.lambda_zip.output_path
  source_code_hash = data.archive_file.lambda_zip.output_base64sha256
  timeout          = 30
  memory_size      = 256

  environment {
    variables = merge(
      {
        SLACK_CLIENT_ID           = var.client_id
        SLACK_OAUTH_REDIRECT_URI  = var.oauth_redirect_uri
        SLACK_PUBLIC_BASE_URL     = var.public_base_url
        SLACK_SUBSCRIPTIONS_TABLE = aws_dynamodb_table.subscriptions.name
        SLACK_WEBHOOK_KMS_KEY_ARN = aws_kms_key.slack_webhooks.arn
        SLACK_APP_SECRET_ARN      = aws_secretsmanager_secret.slack_app.arn
      },
      var.providers_json != "" ? { BAROMETER_PROVIDERS_JSON = var.providers_json } : {}
    )
  }

  lifecycle {
    precondition {
      condition     = var.client_id != ""
      error_message = "client_id is required for the public Slack subscription API."
    }
  }

  depends_on = [aws_cloudwatch_log_group.api_lambda]
}

resource "aws_cloudwatch_log_group" "api_access" {
  name              = "/aws/apigateway/${var.name_prefix}-slack-api"
  retention_in_days = 14
}

resource "aws_apigatewayv2_api" "slack" {
  name          = "${var.name_prefix}-slack-api"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.slack.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 30000
}

locals {
  routes = toset([
    "GET /api/slack/config",
    "POST /api/slack/install",
    "GET /api/slack/oauth/callback",
    "POST /api/slack/events",
  ])
}

resource "aws_apigatewayv2_route" "slack" {
  for_each = local.routes

  api_id    = aws_apigatewayv2_api.slack.id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.slack.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api_access.arn
    format = jsonencode({
      requestId      = "$context.requestId"
      routeKey       = "$context.routeKey"
      status         = "$context.status"
      responseLength = "$context.responseLength"
    })
  }
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.slack.execution_arn}/*/*"
}

resource "aws_cloudwatch_metric_alarm" "api_errors" {
  alarm_name          = "${var.name_prefix}-slack-api-errors"
  alarm_description   = "Barometer public Slack API Lambda returned invocation errors"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  statistic           = "Sum"
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  period              = 300
  evaluation_periods  = 1
  treat_missing_data  = "notBreaching"

  dimensions = {
    FunctionName = aws_lambda_function.api.function_name
  }

  alarm_actions = [var.sns_topic_arn]
}
