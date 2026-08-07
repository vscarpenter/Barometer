# Public Slack distribution runbook

Barometer's public Slack path is disabled by default. Enabling it creates an OAuth/install API, encrypted subscription storage, and a cache-disabled CloudFront `/api/*` route. The existing owner-level `slack_webhook_url` remains independent.

## What the app requests and stores

The checked-in [`slack-app-manifest.yaml`](../slack-app-manifest.yaml) requests only `incoming-webhook`. An installer chooses one channel in Slack. Barometer discards any OAuth access token in Slack's response and retains only:

- workspace and channel ids/names;
- all providers or the selected provider ids;
- the incoming webhook encrypted with KMS and bound to the workspace/channel encryption context;
- install/update timestamps and active/inactive state.

Barometer does not read channel messages or store message history. Storm-front and storm-clear notices bypass provider filters because they describe a broad internet event.

## Activation sequence

These steps are intentionally separate. A successful Terraform apply does not mean Slack distribution is active.

1. In [Slack app management](https://api.slack.com/apps), create or update the app from [`slack-app-manifest.yaml`](../slack-app-manifest.yaml) in a development workspace. The Events API URL cannot verify until the AWS API and secret value exist; return to the manifest after step 4 if Slack defers that setting.
2. Copy the app's client id, client secret, and signing secret from Slack's Basic Information page.
3. Add the non-secret client id to `infra/terraform.tfvars`, enable the feature, initialize Terraform, and deploy:

   ```hcl
   slack_subscriptions_enabled = true
   slack_client_id              = "1234567890.1234567890"
   ```

   ```bash
   terraform -chdir=infra init
   scripts/deploy.sh -var-file=terraform.tfvars
   ```

4. Populate the secret metadata Terraform created. Use the `slack_app_secret_name` output and store exactly this JSON through the AWS console or CLI:

   ```json
   {
     "clientSecret": "replace-with-slack-client-secret",
     "signingSecret": "replace-with-slack-signing-secret"
   }
   ```

   Keep the values out of `terraform.tfvars`; Terraform does not manage the secret version.
5. Reapply the manifest in Slack. Confirm the Events API request URL is verified and the OAuth redirect exactly matches `https://barometer.vinny.dev/api/slack/oauth/callback`.
6. Verify the deployed public configuration without installing:

   ```bash
   curl --fail --silent --show-error https://barometer.vinny.dev/api/slack/config
   ```

7. In Slack's **Manage Distribution** page, complete the supplied checklist and activate public distribution. This makes the app an unlisted distributed app; Marketplace submission is not required for the shareable install flow.
8. Open `https://barometer.vinny.dev/subscribe.html`, install into a test channel, and verify the confirmation message. Then exercise a real or controlled alert transition and confirm provider filtering.
9. Uninstall the app from the test workspace and confirm the `app_uninstalled` event deactivates its stored channel subscriptions.

## Failure isolation and operations

- OAuth state is single-use, stored only as a SHA-256 hash, and expires after ten minutes.
- Slack request signatures older than five minutes or with a bad signature receive `401`.
- Rate limits and transient Slack failures retry once with a bounded delay.
- Revoked/missing webhooks are marked inactive; one subscriber cannot block delivery to others.
- The `barometer-slack-api-errors` alarm targets the existing SNS alert topic.
- Public installation can be closed without removing the owner webhook by setting `slack_subscriptions_enabled = false` and applying a reviewed Terraform plan. Note that disabling Slack's public distribution separately may remove the app from installed workspaces outside its original workspace.

## Proof states

Treat these as distinct gates when releasing:

1. Application code and Terraform validated locally.
2. AWS plan reviewed and applied.
3. Secrets Manager value populated.
4. Slack manifest accepted and Events API URL verified.
5. Unlisted public distribution activated.
6. Live OAuth install, confirmation, alert delivery, filtering, and uninstall verified.
