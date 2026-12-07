import type { PullFile } from "../github/pulls";

const SKIP_BASENAMES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "composer.lock",
  "Gemfile.lock",
  "poetry.lock",
  "Cargo.lock",
  "go.sum",
  "packages.lock.json",
]);

const SKIP_PATTERNS: RegExp[] = [
  /\.min\.(js|css)$/i,
  /\.map$/i,
  /\.snap$/i,
  /\.designer\.cs$/i,
  /\.g\.cs$/i,
  /\.generated\./i,
  /(^|\/)(dist|build|node_modules|vendor|bin|obj)\//i,
  /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|eot|dll|exe|so|dylib|pyc)$/i,
];

/** Returns a reason to skip the file, or null if it should be reviewed. */
export function skipReason(file: Pick<PullFile, "filename" | "status" | "patch">): string | null {
  if (file.status === "removed") return "deleted";
  const basename = file.filename.split("/").pop() ?? file.filename;
  if (SKIP_BASENAMES.has(basename)) return "lockfile";
  if (SKIP_PATTERNS.some((p) => p.test(file.filename))) return "generated or binary";
  if (!file.patch) return "no patch (binary or too large)";
  return null;
}

export function splitFiles(files: PullFile[]) {
  const reviewable: PullFile[] = [];
  const skipped: Array<{ filename: string; reason: string }> = [];
  for (const file of files) {
    const reason = skipReason(file);
    if (reason) skipped.push({ filename: file.filename, reason });
    else reviewable.push(file);
  }
  return { reviewable, skipped };
}
