import { BaseToolkit, tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";

// ShapelessAI as LangChain.js tools: the same three calls as shapelessai-ai-sdk
// (../ai-sdk) over the public API (https://shapelessai.com/docs/api). Published
// to npm as langchain-shapelessai; the guide is https://shapelessai.com/docs/langchain.

export type ShapelessAIOptions = {
  /** An slk_ API key from https://shapelessai.com/studio/api-keys. Defaults to process.env.SHAPELESSAI_API_KEY. */
  apiKey?: string;
  baseURL?: string;
};

interface Connection {
  id: string;
  platform: string;
  handle: string;
  displayName?: string;
  mode: string;
  status: string;
}

interface Post {
  id: string;
  connectionId: string;
  platform: string;
  status: string;
  postText: string;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  publishedLocation?: string | null;
  error?: string | null;
}

function client(opts: ShapelessAIOptions) {
  const base = (opts.baseURL ?? "https://shapelessai.com").replace(/\/$/, "");
  return async function call<T extends object>(path: string, init: RequestInit = {}): Promise<T> {
    const key = opts.apiKey ?? process.env.SHAPELESSAI_API_KEY;
    if (!key) throw new Error("Set SHAPELESSAI_API_KEY (make one at https://shapelessai.com/studio/api-keys).");
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    });
    if (res.status === 401) throw new Error("ShapelessAI refused the API key. Make a new one at https://shapelessai.com/studio/api-keys.");
    const body = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(body.error || `ShapelessAI answered ${res.status}`);
    return body;
  };
}

/** The social accounts the key's owner connected, the ones a post can go to. */
export function listAccounts(opts: ShapelessAIOptions = {}) {
  const call = client(opts);
  return tool(
    async ({ platform }) => {
      const { connections } = await call<{ connections: Connection[] }>("/api/connections");
      return JSON.stringify(
        connections
          .filter((c) => c.mode === "oauth" && c.status === "active" && (!platform || c.platform === platform.toLowerCase()))
          .map((c) => ({ connectionId: c.id, platform: c.platform, handle: c.handle, name: c.displayName ?? c.handle })),
      );
    },
    {
      name: "shapelessai_list_accounts",
      description:
        "List the social media accounts connected to ShapelessAI that can be posted to (X, LinkedIn, Instagram, TikTok, YouTube, Threads, Bluesky, Facebook and more). Call this first to get a connectionId.",
      schema: z.object({ platform: z.string().optional().describe('Only accounts on this platform, e.g. "linkedin".') }),
    },
  );
}

/** Schedule a post to the account's next free queue slot, at a set time, or now. */
export function createPost(opts: ShapelessAIOptions = {}) {
  const call = client(opts);
  return tool(
    async ({ connectionId, text, scheduledAt, publishNow }) => {
      const body: Record<string, unknown> = { connectionId, postText: text };
      // No time and no "now" means the next queue slot, so nothing posts at an odd hour by accident.
      if (scheduledAt) body.scheduledAt = scheduledAt;
      else if (!publishNow) body.queue = true;
      const p = await call<Post>("/api/posts", { method: "POST", body: JSON.stringify(body) });
      return JSON.stringify({ id: p.id, status: p.status, scheduledAt: p.scheduledAt ?? null, url: p.publishedLocation ?? null, error: p.error ?? null });
    },
    {
      name: "shapelessai_create_post",
      description:
        "Create a social media post on one connected account through ShapelessAI. With no time it goes to the account's next free queue slot; set scheduledAt for a time, or publishNow only when the user asked to post right now.",
      schema: z.object({
        connectionId: z.string().describe("From shapelessai_list_accounts."),
        text: z.string().min(1).describe("The post text, exactly as it should appear."),
        scheduledAt: z.string().optional().describe("ISO 8601 time to publish at."),
        publishNow: z.boolean().optional().describe("True only when the user asked to post right now."),
      }),
    },
  );
}

/** Recent posts and their status: scheduled, published (with its URL) or failed (with the reason). */
export function listPosts(opts: ShapelessAIOptions = {}) {
  const call = client(opts);
  return tool(
    async ({ status, limit }) => {
      const q = new URLSearchParams({ limit: String(limit ?? 20), ...(status ? { status } : {}) });
      const { posts } = await call<{ posts: Post[] }>(`/api/posts?${q}`);
      return JSON.stringify(
        posts.map((p) => ({
          id: p.id,
          connectionId: p.connectionId,
          platform: p.platform,
          status: p.status,
          text: p.postText,
          scheduledAt: p.scheduledAt ?? null,
          publishedAt: p.publishedAt ?? null,
          url: p.publishedLocation ?? null,
          error: p.error ?? null,
        })),
      );
    },
    {
      name: "shapelessai_list_posts",
      description: "List recent ShapelessAI posts with their status, scheduled time, live URL once published, and the error if one failed.",
      schema: z.object({
        status: z.enum(["proposed", "scheduled", "publishing", "published", "handoff", "failed", "canceled"]).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
    },
  );
}

/**
 * For LangChain's humanInTheLoopMiddleware({ interruptOn: approvePosts }): the agent pauses
 * before a post is created. Without it, the tool runs as soon as the model calls it.
 */
export const approvePosts: Record<string, { allowedDecisions: ("approve" | "edit" | "reject")[] }> = {
  shapelessai_create_post: { allowedDecisions: ["approve", "edit", "reject"] },
};

/** All three tools: `new ShapelessAIToolkit().getTools()`. */
export class ShapelessAIToolkit extends BaseToolkit {
  tools: StructuredToolInterface[];

  constructor(opts: ShapelessAIOptions = {}) {
    super();
    this.tools = [listAccounts(opts), createPost(opts), listPosts(opts)];
  }
}
