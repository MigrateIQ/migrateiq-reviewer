import { githubHeaders } from "./auth";
import type { ReviewComment } from "../ai/prompt";
 
const FOOTER = "\n\n<sub>Automated review by migrateiq-reviewer. It can be wrong; use your judgment.</sub>";
 
/**
 * Posts one comment-only review. If GitHub rejects the inline comments (422),
 * retries once with the comments folded into the review body so nothing is lost.
 */
export async function postReview(
  token: string,
  owner: string,
  repo: string,
  pullNumber: number,
  summary: string,
  comments: ReviewComment[],
  notes: string[] = [],
): Promise<{ inline: boolean }> {
  const url =
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` +
    `/pulls/${pullNumber}/reviews`;
  const noteText = notes.length ? `\n\n${notes.join("\n")}` : "";
 
  const send = (body: string, inline: ReviewComment[]) =>
    fetch(url, {
      method: "POST",
      headers: { ...githubHeaders(token), "content-type": "application/json" },
      body: JSON.stringify({
        body,
        event: "COMMENT",
        comments: inline.map((c) => ({
          path: c.path,
          line: c.line,
          side: "RIGHT",
          body: `**${c.severity.toUpperCase()}**: ${c.body}`,
        })),
      }),
    });
 
  let response = await send(`${summary}${noteText}${FOOTER}`, comments);
  if (response.status === 422 && comments.length > 0) {
    const folded = comments
      .map((c) => `- \`${c.path}:${c.line}\` (${c.severity}) ${c.body}`)
      .join("\n");
    response = await send(`${summary}\n\n${folded}${noteText}${FOOTER}`, []);
    if (!response.ok) throw new Error(`Posting review failed with status ${response.status}`);
    return { inline: false };
  }
  if (!response.ok) throw new Error(`Posting review failed with status ${response.status}`);
  return { inline: true };
}
 
/** Fetches PR title and body for prompt context. */
export async function getPullMeta(
  token: string,
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<{ title: string; body: string }> {
  const response = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${pullNumber}`,
    { headers: githubHeaders(token) },
  );
  if (!response.ok) throw new Error(`Fetching PR failed with status ${response.status}`);
  const data = (await response.json()) as { title?: string; body?: string | null };
  return { title: data.title ?? "", body: data.body ?? "" };
}