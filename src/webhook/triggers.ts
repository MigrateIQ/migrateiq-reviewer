export type Decision =
  | {
      action: "review";
      trigger: "reviewer_requested" | "comment_command";
      owner: string;
      repo: string;
      pullNumber: number;
      installationId: number;
    }
  | { action: "ignore"; reason: string };

interface User {
  login?: string;
  type?: string;
}

interface Repository {
  name?: string;
  owner?: { login?: string };
}

interface BasePayload {
  action?: string;
  installation?: { id?: number };
  repository?: Repository;
}

interface PullRequestPayload extends BasePayload {
  number?: number;
  requested_reviewer?: User | null;
}

interface IssueCommentPayload extends BasePayload {
  issue?: {
    number?: number;
    user?: User;
    pull_request?: unknown;
  };
  comment?: {
    body?: string;
    user?: User;
    author_association?: string;
  };
}

const ALLOWED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function ignore(reason: string): Decision {
  return { action: "ignore", reason };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function target(payload: BasePayload) {
  const owner = payload.repository?.owner?.login;
  const repo = payload.repository?.name;
  const installationId = payload.installation?.id;
  if (!owner || !repo || typeof installationId !== "number") return null;
  return { owner, repo, installationId };
}

function sameLogin(a: string | undefined, b: string): boolean {
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}

function fromReviewRequest(
  payload: PullRequestPayload,
  botLogin: string,
): Decision {
  if (payload.action !== "review_requested") {
    return ignore(`pull_request action ${payload.action ?? "unknown"} not handled`);
  }
  // requested_reviewer is absent when a team was requested.
  if (!sameLogin(payload.requested_reviewer?.login, botLogin)) {
    return ignore("requested reviewer is not the bot");
  }
  const t = target(payload);
  if (!t || typeof payload.number !== "number") {
    return ignore("payload missing repository, installation or PR number");
  }
  return {
    action: "review",
    trigger: "reviewer_requested",
    ...t,
    pullNumber: payload.number,
  };
}

function fromComment(payload: IssueCommentPayload, botLogin: string): Decision {
  if (payload.action !== "created") return ignore("comment action not created");
  if (!payload.issue?.pull_request) return ignore("comment is not on a pull request");

  const comment = payload.comment;
  if (!comment) return ignore("payload missing comment");
  if (comment.user?.type === "Bot" || sameLogin(comment.user?.login, botLogin)) {
    return ignore("comment from a bot");
  }

  const firstLine = (comment.body ?? "").trim().split(/\r?\n/)[0]?.trim().toLowerCase();
  if (firstLine !== "/review") return ignore("not a /review command");

  const isAuthor = sameLogin(comment.user?.login, payload.issue.user?.login ?? "");
  const isTrusted = ALLOWED_ASSOCIATIONS.has(comment.author_association ?? "");
  if (!isAuthor && !isTrusted) return ignore("commenter not allowed to request a review");

  const t = target(payload);
  if (!t || typeof payload.issue.number !== "number") {
    return ignore("payload missing repository, installation or PR number");
  }
  return {
    action: "review",
    trigger: "comment_command",
    ...t,
    pullNumber: payload.issue.number,
  };
}

/** Decides what to do with a verified webhook delivery. */
export function decide(event: string, payload: unknown, botLogin: string): Decision {
  if (!isObject(payload)) return ignore("payload is not an object");

  switch (event) {
    case "pull_request":
      return fromReviewRequest(payload as PullRequestPayload, botLogin);
    case "issue_comment":
      return fromComment(payload as IssueCommentPayload, botLogin);
    case "ping":
      return ignore("ping");
    default:
      return ignore(`event ${event || "unknown"} not handled`);
  }
}
