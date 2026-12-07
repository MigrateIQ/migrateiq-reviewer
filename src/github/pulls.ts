import { githubHeaders } from "./auth";

export interface PullFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
}

const PER_PAGE = 100;

/** Lists the changed files of a pull request, following pagination. */
export async function listPullFiles(
  token: string,
  owner: string,
  repo: string,
  pullNumber: number,
  maxPages = 30,
): Promise<PullFile[]> {
  const files: PullFile[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const url =
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` +
      `/pulls/${pullNumber}/files?per_page=${PER_PAGE}&page=${page}`;
    const response = await fetch(url, { headers: githubHeaders(token) });
    if (!response.ok) {
      throw new Error(`Listing PR files failed with status ${response.status}`);
    }

    const batch = (await response.json()) as Array<Partial<PullFile>>;
    for (const f of batch) {
      if (typeof f.filename !== "string") continue;
      files.push({
        filename: f.filename,
        status: f.status ?? "modified",
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
        changes: f.changes ?? 0,
        patch: f.patch,
      });
    }
    if (batch.length < PER_PAGE) break;
  }

  return files;
}
