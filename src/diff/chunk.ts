import type { PullFile } from "../github/pulls";
 
/** Default cap on the total patch characters sent to the model. */
export const DEFAULT_MAX_DIFF_CHARS = 60_000;
 
const HIGH_RISK = /(auth|crypt|secret|token|password|passw|sql|query|security|permission|payment|session|login|\.env|config)/i;
const LOW_RISK = /(\.md$|\.txt$|(^|\/)docs?\/|(^|\/)tests?\/|\.test\.|\.spec\.|\.css$|\.svg$)/i;
 
/** Higher score = reviewed first when the diff is over the cap. */
export function riskScore(file: Pick<PullFile, "filename" | "changes">): number {
  let score = Math.min(file.changes, 200) / 200;
  if (HIGH_RISK.test(file.filename)) score += 2;
  if (LOW_RISK.test(file.filename)) score -= 2;
  return score;
}
 
/**
 * Returns the new-file line numbers that appear in a unified-diff patch
 * (added and context lines). Only these lines accept inline review comments.
 */
export function commentableLines(patch: string): Set<number> {
  const lines = new Set<number>();
  let newLine = 0;
  for (const row of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (newLine === 0 || row.startsWith("\\")) continue;
    if (row.startsWith("-")) continue;
    lines.add(newLine);
    newLine++;
  }
  return lines;
}
 
export interface DiffBundle {
  /** Text to place in the prompt, with new-file line numbers on each row. */
  text: string;
  included: string[];
  omitted: string[];
  /** filename -> lines that may receive inline comments. */
  lines: Map<string, Set<number>>;
}
 
/** Renders a patch with explicit new-file line numbers so the model can cite them. */
export function numberPatch(patch: string): string {
  const out: string[] = [];
  let newLine = 0;
  for (const row of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(row);
    if (hunk) {
      newLine = Number(hunk[1]);
      out.push(row);
    } else if (newLine === 0 || row.startsWith("\\")) {
      out.push(row);
    } else if (row.startsWith("-")) {
      out.push(`     ${row}`);
    } else {
      out.push(`${String(newLine).padStart(4)} ${row}`);
      newLine++;
    }
  }
  return out.join("\n");
}
 
/** Orders files by risk and packs as many whole-file patches as fit under the cap. */
export function buildDiffBundle(files: PullFile[], maxChars = DEFAULT_MAX_DIFF_CHARS): DiffBundle {
  const ordered = [...files].sort((a, b) => riskScore(b) - riskScore(a));
  const parts: string[] = [];
  const included: string[] = [];
  const omitted: string[] = [];
  const lines = new Map<string, Set<number>>();
  let used = 0;
 
  for (const file of ordered) {
    const patch = file.patch ?? "";
    const rendered = `### FILE: ${file.filename}\n${numberPatch(patch)}\n`;
    if (used + rendered.length > maxChars) {
      omitted.push(file.filename);
      continue;
    }
    used += rendered.length;
    parts.push(rendered);
    included.push(file.filename);
    lines.set(file.filename, commentableLines(patch));
  }
 
  return { text: parts.join("\n"), included, omitted, lines };
}