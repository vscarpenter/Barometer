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

1. In [Slack app management](https://api.slack.com/apps), create the app in a development workspace from a **bootstrap manifest**, which is [`slack-app-manifest.yaml`](../slack-app-manifest.yaml) with the `event_subscriptions` block removed. Slack probes `request_url` the moment you submit a manifest containing it, and that probe cannot succeed yet. The handler checks the request signature before it answers Slack's `url_verification` challenge. The endpoint therefore returns `401` until step 3 creates it and step 4 populates the secret. Paste this to start:

   ```yaml
   _metadata:
     major_version: 2
     minor_version: 1

   display_information:
     name: Barometer
     description: Internet-health outage, recovery, and storm-front alerts.
     background_color: "#0b1f2a"

   features:
     bot_user:
       display_name: Barometer
       always_online: false

   oauth_config:
     redirect_urls:
       - https://barometer.vinny.dev/api/slack/oauth/callback
     scopes:
       bot:
         - incoming-webhook

   settings:
     incoming_webhooks:
       incoming_webhooks_enabled: true
     org_deploy_enabled: false
     socket_mode_enabled: false
     token_rotation_enabled: false
   ```
   Slack's creation wizard ends on a **Create and Install** button, and that install fails. The `incoming-webhook` scope cannot be granted without a channel, and the wizard never offers a picker. The app is still created, so read its credentials and move on. Never use **Install to Workspace** either. It issues a webhook without calling the OAuth callback, so nothing reaches DynamoDB. The install looks healthy while delivering nothing. Every real install goes through `/subscribe.html`.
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

   Write it with the CLI:

   ```bash
   aws secretsmanager put-secret-value \
     --secret-id "$(terraform -chdir=infra output -raw slack_app_secret_name)" \
     --secret-string file://slack-secret.json
   ```

   Use a file rather than an inline `--secret-string` so the values stay out of shell history, then delete the file. Keep the values out of `terraform.tfvars`; Terraform does not manage the secret version.
5. Reapply the manifest in Slack. Confirm the Events API request URL is verified and the OAuth redirect exactly matches `https://barometer.vinny.dev/api/slack/oauth/callback`.
6. Verify the deployed public configuration without installing:

   ```bash
   curl --fail --silent --show-error https://barometer.vinny.dev/api/slack/config
   ```

   CloudFront needs several minutes to deploy the new `/api/*` behavior. A `403` means the request still reaches the S3 origin, so wait and retry.

   Then pre-flight the write path, which `config` does not touch:

   ```bash
   curl --silent --output /dev/null --write-out '%{http_code} %{redirect_url}\n' \
     -X POST https://barometer.vinny.dev/api/slack/install \
     -H 'Content-Type: application/x-www-form-urlencoded' -d 'scope=all'
   ```

   Expect `303` and a `slack.com/oauth/v2/authorize` URL. A `500` means the first DynamoDB write failed, which is worth catching here rather than in front of a real installer. Check `/aws/lambda/barometer-slack-api` for the logged `errorType`. Run this before touching Slack again; it exercises the table write, and the same failure would hit the engine's subscriber query silently.

7. In Slack's **Manage Distribution** page, complete the supplied checklist and activate public distribution. This makes the app an unlisted distributed app; Marketplace submission is not required for the shareable install flow. **Do this before attempting an install.** Slack accepts the install request and then declines to return the user. The symptom is an unconsumed OAuth state row and no subscription.
8. Open `https://barometer.vinny.dev/subscribe.html`, install into a test channel, and verify the confirmation message. Choose a provider subset rather than all providers, so the run exercises filtering. Then exercise a real or controlled alert transition and confirm only the selected providers deliver.
9. Uninstall the app from the test workspace and confirm the `app_uninstalled` event deactivates its stored channel subscriptions.

## Failure isolation and operations

- OAuth state is single-use, stored only as a SHA-256 hash, and expires after ten minutes.
- Slack request signatures older than five minutes or with a bad signature receive `401`.
- Rate limits and transient Slack failures retry once with a bounded delay.
- Revoked/missing webhooks are marked inactive; one subscriber cannot block delivery to others.
- The `barometer-slack-api-errors` alarm targets the existing SNS alert topic.
- **Setting `slack_subscriptions_enabled = false` destroys subscriber state.** The flag drives `count` on the module. Applying a plan with it off destroys the subscriptions DynamoDB table and schedules the KMS key for deletion after 30 days. Every subscriber's encrypted webhook goes with it. Point-in-time recovery is enabled on the table, so a restore is possible, but it is a manual recovery rather than a toggle. Read the plan before you apply it.
- To stop new installs without destroying state, leave the Terraform flag on and turn off distribution in Slack. Note that disabling Slack's public distribution may remove the app from installed workspaces outside its original workspace. The owner-level `slack_webhook_url` is unaffected either way.

## Proof states

Treat these as distinct gates when releasing:

1. Application code and Terraform validated locally.
2. AWS plan reviewed and applied.
3. Secrets Manager value populated.
4. Slack manifest accepted and Events API URL verified.
5. Unlisted public distribution activated.
6. Live OAuth install, confirmation, alert delivery, filtering, and uninstall verified.
