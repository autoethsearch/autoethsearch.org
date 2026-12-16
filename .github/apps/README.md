# GitHub Apps for the Task API

[GitHub App manifests](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) are templates for an operator. See [deployment](../../DEPLOY.md) first. Register the three core Apps under the organization that owns the review. CI uses the built-in Actions token.

| File | App | Permissions | Webhook | User sign-in |
|---|---|---|---|---|
| `sphincs-review-login.json` | App 0, sign-in only | none | none | yes: callback `https://sphincs.review/auth/github/callback` |
| `sphincs-review-bot.json` | App 1, main automation | metadata R; contents, checks, pull requests, issues, discussions R&W; actions R; merge queues R; org members R | yes (shipped **inactive** with a placeholder URL) | **no** |
| `sphincs-review-orchestrator.json` | App 2, meta-orchestrator | metadata R; contents, pull requests, issues, discussions R&W | none | no |
| `sphincs-review-queue.json` | Optional merge queue | metadata, checks and merge queues R, contents and pull requests R&W | none | no |
| `sphincs-review-reader.json` | Optional gate reader | metadata, contents and pull requests R | none | no |

For extra capacity follow the [queue runbook](../../infra/docs/runbooks/merge-queue.md). Give each reader a unique App name. Install only on the review repository. Keep the bot as the required check publisher.

Each webhook event needs a permission: GitHub refuses a manifest whose `default_events` include an event that no
listed permission covers. The bot's `merge_group` event needs **Merge queues: Read** (manifest key
`merge_queues`; ADR 5090). `scripts/test/workflows.test.ts` holds the event → permission map and fails on any
uncovered event.

No App gets Administration, Workflows, Secrets or Environments. The optional `sphincs-review-admin` App (App 3)
has no manifest here: its key stays offline and it is created by hand only if the owner wants it.

## Login configuration

[The login App](https://github.com/apps/sphincs-review-login) belongs to autoethsearch. Its App ID is `6187236` and the public Client ID is `Iv23li2n9TNymMftUELs`. Use the latter as github_login_client_id. [User authorization works without installation](https://docs.github.com/en/apps/using-github-apps/authorizing-github-apps). No installation ID or private key is needed for login.

In [General settings](https://github.com/organizations/autoethsearch/settings/apps/sphincs-review-login), enable Device Flow. Set Redirect URI to `https://sphincs.review/auth/github/callback` only. Leave Setup URL blank, webhook inactive and permissions empty. Generate a client secret for browser sign-in and store it as `sphincs-review/api-host/github-client-secret` in AWS Secrets Manager. Keep it out of Git, Actions and chat.

## Automation setup

The registered [sphincs-review-bot](https://github.com/organizations/autoethsearch/settings/apps/sphincs-review-bot) uses numeric App ID `6187302`. The broker uses the App ID, a private key and the installation ID. No OAuth client secret is needed for this bot.

1. Generate a bot private key in GitHub and secure the downloaded PEM outside the checkout for [KMS import](../../infra/docs/runbooks/key-rotation.md).
2. Select **Install App → autoethsearch → Only select repositories** and choose only `sphincs.review`. Keep the webhook inactive.
3. The current [organization installation](https://github.com/organizations/autoethsearch/settings/installations/192181274) has ID `192181274`. If you reinstall, check `gh api /orgs/autoethsearch/installations --jq '.installations[] | select(.app_id == 6187302) | .id'` and update `bot_installation_id` before applying.
4. Once the webhook endpoint and secret are configured, subscribe to the events in [the bot manifest](sphincs-review-bot.json) and verify delivery.

| Placeholder | Value |
|---|---|
| bot `hook_attributes` | Shipped as `{"url": "https://example.invalid/", "active": false}`: the `webhook-ingest` function URL does not exist until the first apply. Set the real URL and activate the webhook later. The URL comes from `aws lambda get-function-url-config --function-name sphincs-review-webhook-ingest --query FunctionUrl --output text`; it is not a tofu output and never goes into the repo |
| `redirect_url` | Where GitHub sends the one-time `code` after you create the App. `http://127.0.0.1:8765/app-created` needs no server: the browser shows a connection error and you copy `code=` from the address bar. Do **not** point it at a public host, because the code can be exchanged for the App's private key and secrets. |

The [orchestrator](https://github.com/organizations/autoethsearch/settings/apps/sphincs-review-orchestrator) uses App ID `6187367` and [installation ID `192182282`](https://github.com/organizations/autoethsearch/settings/installations/192182282). Keep its webhook disabled. Import its own private key into `orchestrator-1` and the bot key into `bot-1`. Restrict both installations to the review repository. Keep secrets out of Git and Actions.
