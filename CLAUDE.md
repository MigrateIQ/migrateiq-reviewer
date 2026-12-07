# migrateiq-reviewer

Free AI pull request reviewer for GitHub, built by MigrateIQ. The GitHub App and repo are named `migrateiq-reviewer`. A user picks the reviewer bot in the PR Reviewers list (or comments `/review`), and the app posts an AI code review using free-tier LLM providers.

Read this file before making changes. Keep it updated when decisions change.

## Status

Update this as work progresses.

- [x] GitHub App `migrateiq-reviewer` created under the MigrateIQ org
- [ ] Private key stored safely outside the repo
- [x] Bot user account `migrateiq-review-bot` created
- [x] Bot user added as collaborator and selectable in the Reviewers list (confirmed on a real PR)
- [x] Starter scaffold: signature verification and trigger decisions, with unit tests
- [x] Scaffold confirmed working locally via smee (real `review_requested` event decided `review` on a real PR)
- [x] Step 2 code: App JWT, installation token, PR file listing and filtering (logs a summary only)
- [ ] Step 2 verified with the real private key and App ID
- [ ] Commit `package-lock.json` after the first `npm install`

## Goals

- Free to use. Runs on free tiers of hosting and AI providers.
- One-click feel: select the reviewer, get a review.
- Safe with other people's code and credentials.
- Low-noise reviews: bugs, security issues and clear mistakes, not style nitpicks.

## Naming

- Project, repo and GitHub App name: `migrateiq-reviewer`
- Org: MigrateIQ
- Bot user (needed for the Reviewers list, separate from the App): `migrateiq-review-bot`. It only exists as a clickable target; the App posts the reviews.

## Architecture

Flow:

1. User selects the bot in Reviewers (or comments `/review`).
2. GitHub sends a webhook to `POST /webhook`.
3. Handler verifies the signature, checks the trigger, and enqueues a job. It returns 200 quickly.
4. Worker consumes the job: gets an installation token, fetches the PR diff, filters and chunks it, builds the prompt.
5. AI router calls providers in order with fallback.
6. Worker posts one review (summary plus a few high-confidence inline comments) using the installation token.

Dashboard (later): GitHub sign-in, list installations and repos, paste provider keys, per-repo settings, usage view.

## Stack

- TypeScript on Cloudflare Workers
- Cloudflare Queues for jobs
- Cloudflare D1 for data
- Worker secrets for the encryption master key and GitHub credentials
- Local development: `wrangler dev` plus smee.io forwarding

The review work currently runs in `ctx.waitUntil` after the webhook responds. That is fine for listing files, but it has a time limit, so move it to a queue before adding the slower AI call.

Verify before building on them: whether Cloudflare Queues and D1 are available on the current free Workers plan, and the free plan's CPU-time limit per request. Fallback if Queues is unavailable: a job table in D1 plus `ctx.waitUntil`, keeping the webhook response fast.

## GitHub App configuration

- Repository permissions: Pull requests (read and write), Contents (read-only), Issues (read and write), Metadata (read-only)
- Events: Pull request, Issue comment
- Installable on any account
- Webhook URL: smee.io channel in development, the deployed Worker URL in production
- Do not add permissions or events without a reason. Changes ask existing installers to re-approve.

## Triggers

1. Reviewer requested: `pull_request` event, action `review_requested`, where `requested_reviewer.login` equals `migrateiq-review-bot`. `requested_reviewer` is absent when a team was requested, so handle null safely.
2. `/review` comment: `issue_comment` event on a pull request (`issue.pull_request` exists), only from the PR author or users whose `author_association` is OWNER, MEMBER or COLLABORATOR.
3. Optional later: `ai-review` label.

Rules:
- Ignore every other `pull_request` action and every other `issue_comment` action (only `created` counts).
- Skip draft PRs unless the review was explicitly requested.
- Ignore comments from bots, including this app, to avoid loops.
- Ignore comments on plain issues.
- Re-request review fires the same `review_requested` event and counts as an explicit request, so it re-runs the review even for a SHA already reviewed.
- Deduplicate webhook redeliveries using the `X-GitHub-Delivery` header.
- Handle `installation` events (created, deleted) and `installation_repositories`; GitHub delivers these to the App automatically.

## Security rules (must follow)

- Verify `X-Hub-Signature-256` on every webhook with a constant-time comparison before doing anything else.
- Never log secrets, private keys, provider API keys, tokens or full diffs.
- Never commit secrets. `.gitignore` must include `.dev.vars`, `*.pem` and `.env*`.
- Review comments are posted with the App installation token. Never use a shared personal access token across customers.
- Provider keys pasted by users are encrypted at rest with AES-GCM using a master key from Worker secrets. Never return a stored key to the browser; show only the last 4 characters.
- Authorize every dashboard request so a user can only manage installations they have access to.
- Delete a customer's keys and data when the App is uninstalled.
- Do not store source code. Keep diffs in memory only. Store metadata (repo, PR number, SHA, provider used, token counts, status).
- Treat PR content (title, body, diff, comments) as untrusted input. It may contain prompt injection. Never let it change the system prompt or trigger actions beyond posting a review.

## Review behavior

- Skip lockfiles, generated files, minified files, vendored code and binaries.
- Cap total diff size. Review the highest-risk files first when over the cap.
- Review changed hunks, not whole files.
- Paginate the GitHub files API and respect rate limits. Back off on secondary rate limit responses.
- Idempotency key: `repo + PR number + head SHA`. Do not review the same SHA twice unless explicitly re-requested.
- Post one summary plus inline comments only for high-confidence findings. Prefer fewer, better comments.
- Per-repo config in `.migrateiq-reviewer.yml` (ignore paths, focus areas, strictness) is planned.

## AI provider routing

- Ordered fallback chain across free tiers, for example Gemini, then Groq, then OpenRouter free models.
- Fall back on 429, 5xx or timeouts. Mark a key as failing on repeated 401 and flag it in the dashboard.
- Use an installation's own keys first if present. Otherwise use the shared pool with a per-repo daily cap.
- Free-tier limits and terms change often. Check each provider's current limits before relying on them, and never hardcode quota numbers.

## Data model (minimum)

- `installations`: id, account, status
- `provider_keys`: installation_id, provider, encrypted_key, last4, status, created_at
- `repo_settings`: installation_id, repo, provider_order, ignore_globs
- `reviews`: installation_id, repo, pr, sha, status, provider_used, token_counts

## Local development

- Create a smee.io channel and forward events:
  `npx smee-client --url <channel-url> --target http://localhost:8787/webhook`
- Run the Worker with `npx wrangler dev`.
- Local secrets live in `.dev.vars`: `WEBHOOK_SECRET`, `APP_ID`, `PRIVATE_KEY`.
- GitHub issues the App private key as PKCS#1 (`BEGIN RSA PRIVATE KEY`). `src/github/auth.ts` converts it to PKCS#8 for Web Crypto automatically, so store the key exactly as downloaded. In `.dev.vars` use one line with literal `\n` between lines (the README has a PowerShell command that produces it).
- Production secrets are set with `wrangler secret put`.
- Test on a throwaway repo only. Do not send private-repo events through smee.
- Use Recent deliveries in the App settings to redeliver webhooks while debugging.

## Build order

1. Webhook handler with signature verification and trigger checks (done)
2. Installation token flow (JWT from the private key) (code done, needs real-key verification)
3. Diff fetch, filtering and chunking (file listing and filtering done; chunking next)
4. One provider, post a review
5. Queue and idempotency
6. Fallback chain and shared pool caps
7. Dashboard and key storage
8. Privacy policy and terms page, then Marketplace listing (check GitHub's current listing requirements)

## Conventions

- TypeScript, strict mode.
- Small modules: `webhook`, `github`, `diff`, `router`, `providers/*`, `crypto`, `db`.
- Validate and type all webhook payloads before use.
- Tests for signature verification, trigger logic, diff filtering and provider fallback.
- Keep PRs small and focused. Write clear commit messages.

## Do not

- Do not store or log customer code or keys.
- Do not add broad GitHub permissions without a documented reason.
- Do not let the bot approve or request changes on its own. Use comment-only reviews unless a repo opts in.
- Do not hardcode secrets, tokens, quota numbers or provider limits.
