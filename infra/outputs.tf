output "url" {
  description = "Public URL of the Barometer dashboard"
  value       = module.cdn.url
}

output "bucket_id" {
  description = "S3 bucket name"
  value       = module.storage.bucket_id
}

output "distribution_id" {
  description = "CloudFront distribution ID (needed for cache invalidations on deploy)"
  value       = module.cdn.distribution_id
}

output "lambda_function_name" {
  description = "Lambda function name"
  value       = module.engine.function_name
}

output "sns_topic_arn" {
  description = "SNS alerts topic ARN"
  value       = module.alerting.topic_arn
}

output "slack_api_endpoint" {
  description = "Direct Slack API endpoint for diagnostics; null when subscriptions are disabled"
  value       = try(module.slack_subscriptions[0].api_endpoint, null)
}

output "slack_app_secret_name" {
  description = "Secrets Manager name to populate after enabling public Slack subscriptions"
  value       = try(module.slack_subscriptions[0].secret_name, null)
}
