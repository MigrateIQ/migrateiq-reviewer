import { handleReview } from "./review";
import type { Env } from "./types";
import { decide } from "./webhook/triggers";
import { verifySignature } from "./webhook/verify";

const DEFAULT_BOT_LOGIN = "migrateiq-review-bot";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("migrateiq-reviewer is running\n");
    }

    if (url.pathname !== "/webhook") {
      return new Response("Not found", { status: 404 });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { Allow: "POST" },
      });
    }

    if (!env.WEBHOOK_SECRET) {
      console.error("WEBHOOK_SECRET is not configured");
      return new Response("Server misconfigured", { status: 500 });
    }

    // Verify the signature over the raw bytes before parsing anything.
    const raw = await request.arrayBuffer();
    const valid = await verifySignature(
      env.WEBHOOK_SECRET,
      raw,
      request.headers.get("x-hub-signature-256"),
    );
    if (!valid) {
      return new Response("Invalid signature", { status: 401 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return new Response("Bad JSON", { status: 400 });
    }

    const event = request.headers.get("x-github-event") ?? "";
    const delivery = request.headers.get("x-github-delivery") ?? "";
    const decision = decide(event, payload, env.BOT_LOGIN || DEFAULT_BOT_LOGIN);

    // Log metadata only. Never log payload bodies, tokens or diffs.
    console.log(JSON.stringify({ event, delivery, decision }));

    // Respond to GitHub quickly and do the real work in the background.
    if (decision.action === "review") {
      ctx.waitUntil(handleReview(env, decision));
    }

    return Response.json({ ok: true, decision });
  },
} satisfies ExportedHandler<Env>;
