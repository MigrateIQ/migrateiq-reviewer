import { describe, expect, it } from "vitest";
import { decide } from "../src/webhook/triggers";

const BOT = "migrateiq-review-bot";

const base = {
  installation: { id: 42 },
  repository: { name: "demo", owner: { login: "MigrateIQ" } },
};

describe("pull_request review_requested", () => {
  it("reviews when the bot is requested", () => {
    const d = decide(
      "pull_request",
      { ...base, action: "review_requested", number: 7, requested_reviewer: { login: BOT } },
      BOT,
    );
    expect(d).toEqual({
      action: "review",
      trigger: "reviewer_requested",
      owner: "MigrateIQ",
      repo: "demo",
      pullNumber: 7,
      installationId: 42,
    });
  });

  it("matches the bot login case-insensitively", () => {
    const d = decide(
      "pull_request",
      { ...base, action: "review_requested", number: 7, requested_reviewer: { login: "MigrateIQ-Review-Bot" } },
      BOT,
    );
    expect(d.action).toBe("review");
  });

  it("ignores other reviewers", () => {
    const d = decide(
      "pull_request",
      { ...base, action: "review_requested", number: 7, requested_reviewer: { login: "someone" } },
      BOT,
    );
    expect(d.action).toBe("ignore");
  });

  it("ignores team requests (no requested_reviewer)", () => {
    const d = decide("pull_request", { ...base, action: "review_requested", number: 7 }, BOT);
    expect(d.action).toBe("ignore");
  });

  it("ignores other pull_request actions", () => {
    for (const action of ["opened", "synchronize", "reopened", "closed"]) {
      expect(decide("pull_request", { ...base, action, number: 7 }, BOT).action).toBe("ignore");
    }
  });

  it("ignores payloads without an installation", () => {
    const d = decide(
      "pull_request",
      { repository: base.repository, action: "review_requested", number: 7, requested_reviewer: { login: BOT } },
      BOT,
    );
    expect(d.action).toBe("ignore");
  });
});

describe("issue_comment /review", () => {
  const comment = (over: Record<string, unknown> = {}, issueOver: Record<string, unknown> = {}) => ({
    ...base,
    action: "created",
    issue: { number: 9, user: { login: "author" }, pull_request: {}, ...issueOver },
    comment: {
      body: "/review",
      user: { login: "teammate", type: "User" },
      author_association: "MEMBER",
      ...over,
    },
  });

  it("reviews on /review from a trusted member", () => {
    expect(decide("issue_comment", comment(), BOT)).toMatchObject({
      action: "review",
      trigger: "comment_command",
      pullNumber: 9,
    });
  });

  it("allows the PR author even without a trusted association", () => {
    const d = decide(
      "issue_comment",
      comment({ user: { login: "author", type: "User" }, author_association: "NONE" }),
      BOT,
    );
    expect(d.action).toBe("review");
  });

  it("rejects untrusted commenters who are not the author", () => {
    const d = decide("issue_comment", comment({ author_association: "NONE" }), BOT);
    expect(d.action).toBe("ignore");
  });

  it("ignores comments on plain issues", () => {
    const d = decide("issue_comment", comment({}, { pull_request: undefined }), BOT);
    expect(d.action).toBe("ignore");
  });

  it("ignores bot comments and the bot itself", () => {
    expect(decide("issue_comment", comment({ user: { login: "x[bot]", type: "Bot" } }), BOT).action).toBe("ignore");
    expect(decide("issue_comment", comment({ user: { login: BOT, type: "User" } }), BOT).action).toBe("ignore");
  });

  it("ignores edited comments and other text", () => {
    expect(decide("issue_comment", { ...comment(), action: "edited" }, BOT).action).toBe("ignore");
    expect(decide("issue_comment", comment({ body: "looks good" }), BOT).action).toBe("ignore");
  });

  it("only looks at the first line", () => {
    expect(decide("issue_comment", comment({ body: "/review\nthanks!" }), BOT).action).toBe("review");
    expect(decide("issue_comment", comment({ body: "thanks\n/review" }), BOT).action).toBe("ignore");
  });
});

describe("other events", () => {
  it("ignores ping and unknown events", () => {
    expect(decide("ping", { zen: "hi" }, BOT).action).toBe("ignore");
    expect(decide("push", {}, BOT).action).toBe("ignore");
  });

  it("ignores non-object payloads", () => {
    expect(decide("pull_request", null, BOT).action).toBe("ignore");
    expect(decide("pull_request", "text", BOT).action).toBe("ignore");
  });
});
