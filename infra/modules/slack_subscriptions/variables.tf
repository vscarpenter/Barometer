variable "name_prefix" {
  description = "Prefix applied to public Slack subscription resources"
  type        = string
}

variable "client_id" {
  description = "Public Slack app client ID"
  type        = string
}

variable "oauth_redirect_uri" {
  description = "Exact HTTPS OAuth callback registered with Slack"
  type        = string
}

variable "public_base_url" {
  description = "Public Barometer origin used in confirmation messages"
  type        = string
}

variable "providers_json" {
  description = "Optional provider override shared with the scheduled engine"
  type        = string
  default     = ""
}

variable "sns_topic_arn" {
  description = "SNS topic notified when the Slack API Lambda errors"
  type        = string
}

variable "bundle_dir" {
  description = "Path containing handler.mjs; defaults to the engine build output"
  type        = string
  default     = ""
}
