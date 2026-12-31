import { runReview } from "./ai/run";
import { splitFiles } from "./diff/filter";
import { createAppJwt, getInstallationToken } from "./github/auth";
import { listPullFiles } from "./github/pulls";
import { getPullMeta, postReview } from "./github/reviews";
import { configuredProviders } from "./providers/registry";
import type { Env } from "./types";
import type { Decision } from "./webhook/triggers";
 
export type ReviewDecision = Extract<Decision, { action: "review" }>;
 
/**
 * Authenticate as the App, read the PR's changed files, ask the AI provider for a
 * review and post it as a comment-only review. Without a provider key it stops after
 * the file summary. Never log diffs, tokens, keys or model output.
 *
 * Resolves true when the work is finished (review posted, or nothing to review) and
 * false when it failed or could not run, so the caller can let a redelivery retry.
 */
export async function handleReview(env: Env, decision: ReviewDecision): Promise<boolean> {
  try {
    if (!env.APP_ID || !env.PRIVATE_KEY) {
      console.error(JSON.stringify({ stage: "review", error: "APP_ID or PRIVATE_KEY is not set" }));
      return false;
    }
 
    const jwt = await createAppJwt(env.APP_ID, env.PRIVATE_KEY);
    const token = await getInstallationToken(jwt, decision.installationId);
    const files = await listPullFiles(token, decision.owner, decision.repo, decision.pullNumber);
    const { reviewable, skipped } = splitFiles(files);
 
    const skippedByReason: Record<string, number> = {};
    for (const s of skipped) skippedByReason[s.reason] = (skippedByReason[s.reason] ?? 0) + 1;
 
    console.log(
      JSON.stringify({
        stage: "files",
        repo: `${decision.owner}/${decision.repo}`,
        pullNumber: decision.pullNumber,
        totalFiles: files.length,
        reviewableFiles: reviewable.length,
        skippedByReason,
        additions: reviewable.reduce((n, f) => n + f.additions, 0),
        deletions: reviewable.reduce((n, f) => n + f.deletions, 0),
        ...(env.DEBUG_FILES === "1" ? { reviewable: reviewable.map((f) => f.filename) } : {}),
      }),
    );
 
    if (configuredProviders(env).length === 0) {
      console.log(JSON.stringify({ stage: "ai", skipped: "no AI provider key is set" }));
      return false;
    }
    if (reviewable.length === 0) {
      console.log(JSON.stringify({ stage: "ai", skipped: "no reviewable files" }));
      return true;
    }
 
    const meta = await getPullMeta(token, decision.owner, decision.repo, decision.pullNumber);
    const { bundle, result, provider } = await runReview(env, meta, reviewable);
    const notes = bundle.omitted.length
      ? [
          `_Reviewed ${bundle.included.length} of ${bundle.included.length + bundle.omitted.length} changed files (diff size cap). Not reviewed: ${bundle.omitted.map((f) => `\`${f}\``).join(", ")}._`,
        ]
      : [];
    const posted = await postReview(
      token,
      decision.owner,
      decision.repo,
      decision.pullNumber,
      result.summary,
      result.comments,
      notes,
    );
    console.log(
      JSON.stringify({
        stage: "posted",
        repo: `${decision.owner}/${decision.repo}`,
        pullNumber: decision.pullNumber,
        provider,
        comments: result.comments.length,
        inline: posted.inline,
        omittedFiles: bundle.omitted.length,
      }),
    );
    return true;
  } catch (error) {
    console.error(
      JSON.stringify({
        stage: "review",
        error: error instanceof Error ? error.message : "unknown error",
      }),
    );
    return false;
  }
}