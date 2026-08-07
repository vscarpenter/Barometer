resource "aws_iam_role" "api" {
  name = "${var.name_prefix}-slack-api-exec-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "LambdaAssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "api_logs" {
  name = "cloudwatch-logs"
  role = aws_iam_role.api.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid    = "WriteLogs"
      Effect = "Allow"
      Action = [
        "logs:CreateLogStream",
        "logs:PutLogEvents",
      ]
      Resource = [
        aws_cloudwatch_log_group.api_lambda.arn,
        "${aws_cloudwatch_log_group.api_lambda.arn}:*",
      ]
    }]
  })
}

resource "aws_iam_role_policy" "api_subscriptions" {
  name = "slack-subscriptions"
  role = aws_iam_role.api.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "SubscriptionTable"
        Effect = "Allow"
        Action = [
          "dynamodb:DeleteItem",
          "dynamodb:PutItem",
          "dynamodb:Query",
          "dynamodb:UpdateItem",
        ]
        Resource = [
          aws_dynamodb_table.subscriptions.arn,
          "${aws_dynamodb_table.subscriptions.arn}/index/active-status-index",
        ]
      },
      {
        Sid    = "WebhookEncryption"
        Effect = "Allow"
        Action = [
          "kms:Decrypt",
          "kms:Encrypt",
        ]
        Resource = aws_kms_key.slack_webhooks.arn
        Condition = {
          StringEquals = {
            "kms:EncryptionContext:application" = "barometer"
          }
        }
      },
      # The same key encrypts the table at rest, and there DynamoDB owns the
      # encryption context (aws:dynamodb:tableName / subscriberId), so the
      # application-context condition above cannot cover it. DynamoDB calls KMS
      # with the caller's identity, so PutItem fails without this. ViaService
      # keeps the grant usable only through DynamoDB, never by a direct KMS call.
      # The region wildcard follows the pattern AWS documents for this case.
      {
        Sid    = "TableEncryptionViaDynamoDB"
        Effect = "Allow"
        Action = [
          "kms:Decrypt",
          "kms:DescribeKey",
          "kms:GenerateDataKey*",
        ]
        Resource = aws_kms_key.slack_webhooks.arn
        Condition = {
          StringLike = {
            "kms:ViaService" = "dynamodb.*.amazonaws.com"
          }
        }
      },
      {
        Sid      = "SlackAppSecret"
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = aws_secretsmanager_secret.slack_app.arn
      },
    ]
  })
}
