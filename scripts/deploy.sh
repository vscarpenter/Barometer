#!/usr/bin/env bash
# Build the frontend + Lambda bundle, apply Terraform, and upload the dashboard.
# Extra args are passed through to `terraform apply` (e.g. -var-file=terraform.tfvars).
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/terraform.sh
require_native_terraform
require_aws_dns

echo "==> Installing dependencies"
bun install --frozen-lockfile

echo "==> Building web bundle and Lambda artifact"
bun run --filter '@barometer/web' build
bun run --filter '@barometer/engine' build

echo "==> terraform apply"
terraform_infra apply "$@"

BUCKET="$(terraform_infra output -raw bucket_id)"

echo "==> Uploading frontend to s3://${BUCKET}/app"
# Hashed assets are immutable and cached for a year. The demo data under
# public/{status,history} is excluded — the Lambda owns those prefixes.
aws s3 sync packages/web/dist "s3://${BUCKET}/app" --delete \
  --exclude "status/*" --exclude "history/*" \
  --cache-control "public,max-age=31536000,immutable"

# The HTML entry points must revalidate so new deploys are picked up immediately
# (the sync above marked them immutable along with the hashed assets they point to).
aws s3 cp packages/web/dist/index.html "s3://${BUCKET}/app/index.html" \
  --content-type "text/html" --cache-control "no-cache"
aws s3 cp packages/web/dist/about.html "s3://${BUCKET}/app/about.html" \
  --content-type "text/html" --cache-control "no-cache"
aws s3 cp packages/web/dist/archive.html "s3://${BUCKET}/app/archive.html" \
  --content-type "text/html" --cache-control "no-cache"
aws s3 cp packages/web/dist/subscribe.html "s3://${BUCKET}/app/subscribe.html" \
  --content-type "text/html" --cache-control "no-cache"
# landing.html is a meta-refresh stub → /about.html (the Overview page was merged
# into About). It must revalidate like the other entries, or a prior deploy's
# immutable copy of the old full page keeps serving from the edge/browser cache.
aws s3 cp packages/web/dist/landing.html "s3://${BUCKET}/app/landing.html" \
  --content-type "text/html" --cache-control "no-cache"
aws s3 cp packages/web/dist/embed.html "s3://${BUCKET}/app/embed.html" \
  --content-type "text/html" --cache-control "no-cache"

# Force the edge to drop the cached entry points right away. Hashed assets are
# immutable (a new build emits new filenames), so only the mutable HTML needs
# purging: the bare root (default_root_object) and the mutable HTML entries.
echo "==> Invalidating CloudFront cache for the entry points"
DISTRIBUTION_ID="$(terraform_infra output -raw distribution_id)"
INVALIDATION_ID="$(aws cloudfront create-invalidation \
  --distribution-id "${DISTRIBUTION_ID}" \
  --paths "/" "/index.html" "/archive.html" "/subscribe.html" "/about.html" "/landing.html" "/embed.html" \
  --query "Invalidation.Id" --output text)"
echo "    Created invalidation ${INVALIDATION_ID} (paths: / /index.html /archive.html /subscribe.html /about.html /landing.html /embed.html)"

echo "==> Done."
echo "    1. Confirm the SNS subscription email sent to your alert_email."
echo "    2. Run scripts/seed.sh to populate the status data on first deploy."
echo "    3. Visit: $(terraform_infra output -raw url)"
