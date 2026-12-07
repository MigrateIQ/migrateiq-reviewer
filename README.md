# migrateiq-reviewer

Free AI pull request reviewer for GitHub, by MigrateIQ. Pick `migrateiq-review-bot` in the Reviewers list (or comment `/review`) and get an AI code review.

Current state: a Cloudflare Worker that receives GitHub webhooks, verifies the signature, decides whether a review was requested, signs in as the GitHub App, and reads the PR's changed files (logging a summary only). Calling an AI provider and posting the review come next. See `CLAUDE.md` for the full plan and rules.

## Setup

1. Install dependencies:
   ```
   npm install
   ```
2. Create local secrets:
   ```
   cp .dev.vars.example .dev.vars
   ```
   Set `WEBHOOK_SECRET` to the same value you entered in the GitHub App's webhook Secret field. Leave `APP_ID` and `PRIVATE_KEY` empty for now. `.dev.vars` is git-ignored.
3. Start the Worker:
   ```
   npm run dev
   ```
4. In a second terminal, forward webhooks from your smee.io channel:
   ```
   npx smee-client --url https://smee.io/YOUR_CHANNEL --target http://localhost:8787/webhook
   ```
5. On a test repo where the App is installed, select `migrateiq-review-bot` as a reviewer, or comment `/review` on a PR.

The Worker logs one JSON line per delivery with the decision (`review` or `ignore` plus a reason) in the `npm run dev` terminal. While you use smee, that terminal (and the smee client output) is where you see the decision, because GitHub only sees smee's response. Once the Worker is deployed and the App points at it directly, the decision also appears in the App's Recent deliveries (Advanced tab). Use `npx wrangler tail` to read logs from the deployed Worker.

Requires Node 20 or newer.

## Step 2: let the Worker sign in as the App

1. In the App settings, open **Credentials** and click **New key** under Private keys. Save the downloaded `.pem` outside this repo.
2. Copy the **App ID** from the App's General page and set `APP_ID=` in `.dev.vars`.
3. Put the key in `.dev.vars` without pasting it by hand. Run this in PowerShell (change the path). It copies a `PRIVATE_KEY="..."` line to your clipboard and prints nothing:
   ```
   $pem = (Get-Content -Raw "C:\path\to\your-key.pem").Trim() -replace "`r?`n", '\n'; Set-Clipboard ('PRIVATE_KEY="' + $pem + '"')
   ```
   Then replace the empty `PRIVATE_KEY=` line in `.dev.vars` with the clipboard content and save. The Worker accepts the key exactly as GitHub issues it.
4. Restart `npm run dev`, then request `migrateiq-review-bot` on a PR (or remove and re-add it).
5. The Worker terminal should show a second JSON line with `"stage":"files"`: total files, reviewable files, skipped files by reason, and added/removed line counts. File names are only logged if you add `DEBUG_FILES=1` to `.dev.vars`. Nothing is posted to the PR yet.

Note: the fake `local-test` event from the direct signature test has installation ID 1, so with real credentials it will log a GitHub error. That is expected.

If you see `{"stage":"review","error":...}` instead, the message says what failed (for example a 401 or 404 from GitHub, or a missing key).

## Scripts

- `npm run dev`: run locally with Wrangler
- `npm test`: run unit tests
- `npm run typecheck`: TypeScript check
- `npm run deploy`: deploy to Cloudflare

## Deploy

```
npx wrangler login
npx wrangler secret put WEBHOOK_SECRET
npx wrangler secret put APP_ID
Get-Content -Raw "C:\path\to\your-key.pem" | npx wrangler secret put PRIVATE_KEY
npm run deploy
```

Then change the App's Webhook URL from smee to `https://<your-worker>.workers.dev/webhook`.

## Security

Never commit `.dev.vars`, `.env*` or `*.pem` files. The webhook secret and the App private key must stay out of the repo.
