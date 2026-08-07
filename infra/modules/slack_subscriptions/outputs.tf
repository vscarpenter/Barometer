output "api_domain_name" {
  description = "Regional API Gateway hostname for the CloudFront custom origin"
  value       = replace(aws_apigatewayv2_api.slack.api_endpoint, "https://", "")
}

output "api_endpoint" {
  description = "Direct API Gateway endpoint used for deployment diagnostics"
  value       = aws_apigatewayv2_api.slack.api_endpoint
}

output "function_name" {
  description = "Slack API Lambda function name"
  value       = aws_lambda_function.api.function_name
}

output "table_name" {
  description = "Slack subscription and OAuth state table name"
  value       = aws_dynamodb_table.subscriptions.name
}

output "table_arn" {
  description = "Slack subscription table ARN"
  value       = aws_dynamodb_table.subscriptions.arn
}

output "webhook_kms_key_arn" {
  description = "KMS key used for Slack webhook envelope encryption"
  value       = aws_kms_key.slack_webhooks.arn
}

output "secret_arn" {
  description = "Secrets Manager ARN to populate with Slack client and signing secrets"
  value       = aws_secretsmanager_secret.slack_app.arn
}

output "secret_name" {
  description = "Secrets Manager name to populate after apply"
  value       = aws_secretsmanager_secret.slack_app.name
}
