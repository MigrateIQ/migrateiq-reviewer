import { splitFiles } from "./diff/filter";
import { createAppJwt, getInstallationToken } from "./github/auth";
import { listPullFiles } from "./github/pulls";
import type { Env } from "./types";
import type { Decision } from "./webhook/triggers";

export type ReviewDecision = Extract<Decision, { action: "review" }>;

/**
 * Step 2: authenticate as the App, read the PR's changed files and log a summary.
 * Nothing is posted to the PR yet. Never log diffs, tokens or keys.
 */
export async function handleReview(env: Env, decision: ReviewDecision): Promise<void> {
  try {
    if (!env.APP_ID || !env.PRIVATE_KEY) {
      console.error(JSON.stringify({ stage: "review", error: "APP_ID or PRIVATE_KEY is not set" }));
      return;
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
  } catch (error) {
    console.error(
      JSON.stringify({
        stage: "review",
        error: error instanceof Error ? error.message : "unknown error",
      }),
    );
  }
}
