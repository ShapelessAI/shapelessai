import { strict as assert } from "node:assert";
import { test } from "node:test";
import { AIMessage } from "@langchain/core/messages";
import { FakeListChatModel } from "@langchain/core/utils/testing";
import { Command, MemorySaver } from "@langchain/langgraph";
import { createAgent, humanInTheLoopMiddleware } from "langchain";
import { ShapelessAIToolkit, approvePosts, createPost, listAccounts, listPosts } from "../dist/index.js";

// Each tool against a fake API: the request it sends and the text it answers, which is
// what the model sees. Then one real agent loop with a scripted model. No network.
function fakeFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method ?? "GET"} ${u.pathname}`;
    calls.push({ key, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined, query: Object.fromEntries(u.searchParams) });
    const route = routes[key];
    if (!route) return new Response(JSON.stringify({ error: `no route ${key}` }), { status: 404 });
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200 });
  };
  return calls;
}

const opts = { apiKey: "slk_test" };
const queued = { "POST /api/posts": { body: { id: "p1", status: "scheduled", scheduledAt: "2026-12-20T09:00:00.000Z" } } };

test("the toolkit carries the three tools", () => {
  const names = new ShapelessAIToolkit(opts).getTools().map((t) => t.name);
  assert.deepEqual(names, ["shapelessai_list_accounts", "shapelessai_create_post", "shapelessai_list_posts"]);
  assert.deepEqual(Object.keys(approvePosts), ["shapelessai_create_post"]);
});

test("listAccounts keeps only live OAuth accounts and names the connectionId", async () => {
  const calls = fakeFetch({
    "GET /api/connections": {
      body: {
        connections: [
          { id: "c1", platform: "linkedin", handle: "acme", displayName: "Acme", mode: "oauth", status: "active" },
          { id: "c2", platform: "x", handle: "acme", mode: "oauth", status: "expired" },
          { id: "c3", platform: "tiktok", handle: "tracked", mode: "tracked", status: "active" },
        ],
      },
    },
  });
  assert.deepEqual(JSON.parse(await listAccounts(opts).invoke({})), [{ connectionId: "c1", platform: "linkedin", handle: "acme", name: "Acme" }]);
  assert.equal(calls[0].headers.Authorization, "Bearer slk_test");
});

test("createPost queues by default, schedules with a time, publishes only on publishNow", async () => {
  const calls = fakeFetch(queued);
  const post = createPost(opts);
  const answer = JSON.parse(await post.invoke({ connectionId: "c1", text: "Shipped." }));
  await post.invoke({ connectionId: "c1", text: "Shipped.", scheduledAt: "2026-12-20T09:00:00Z" });
  await post.invoke({ connectionId: "c1", text: "Shipped.", publishNow: true });
  assert.deepEqual(calls.map((c) => c.body), [
    { connectionId: "c1", postText: "Shipped.", queue: true },
    { connectionId: "c1", postText: "Shipped.", scheduledAt: "2026-12-20T09:00:00Z" },
    { connectionId: "c1", postText: "Shipped." },
  ]);
  assert.deepEqual(answer, { id: "p1", status: "scheduled", scheduledAt: "2026-12-20T09:00:00.000Z", url: null, error: null });
});

test("listPosts passes the filter and drops fields a model does not need", async () => {
  const calls = fakeFetch({
    "GET /api/posts": { body: { posts: [{ id: "p1", connectionId: "c1", platform: "linkedin", status: "published", postText: "Hi", secret: "never" }] } },
  });
  const [post] = JSON.parse(await listPosts(opts).invoke({ status: "published", limit: 5 }));
  assert.deepEqual(calls[0].query, { limit: "5", status: "published" });
  assert.equal(post.text, "Hi");
  assert.equal("secret" in post, false);
});

test("a refused key, a refused post and a missing key each answer a sentence to act on", async () => {
  fakeFetch({ "GET /api/connections": { status: 401, body: {} } });
  await assert.rejects(listAccounts(opts).invoke({}), /refused the API key/);
  fakeFetch({ "POST /api/posts": { status: 422, body: { error: "LinkedIn posts are at most 3000 characters." } } });
  await assert.rejects(createPost(opts).invoke({ connectionId: "c1", text: "x" }), /3000 characters/);
  delete process.env.SHAPELESSAI_API_KEY;
  await assert.rejects(listAccounts().invoke({}), /SHAPELESSAI_API_KEY/);
});

// A model that answers from a script: first a tool call, then a closing line.
class ScriptedModel extends FakeListChatModel {
  constructor(script) {
    super({ responses: [""] });
    this.script = script;
    this.turn = 0;
  }
  bindTools() {
    return this;
  }
  async _generate() {
    const message = this.script[Math.min(this.turn++, this.script.length - 1)];
    return { generations: [{ text: String(message.content), message }] };
  }
}

const agentFor = () =>
  createAgent({
    model: new ScriptedModel([
      new AIMessage({ content: "", tool_calls: [{ id: "t1", name: "shapelessai_create_post", args: { connectionId: "c1", text: "Shipped." } }] }),
      new AIMessage("Scheduled."),
    ]),
    tools: new ShapelessAIToolkit(opts).getTools(),
    middleware: [humanInTheLoopMiddleware({ interruptOn: approvePosts })],
    checkpointer: new MemorySaver(),
  });

for (const [decision, posts] of [[{ type: "approve" }, 1], [{ type: "reject", message: "Not today" }, 0]]) {
  test(`an agent pauses before the post; ${decision.type} sends ${posts}`, async () => {
    const calls = fakeFetch(queued);
    const agent = agentFor();
    const config = { configurable: { thread_id: decision.type } };
    const paused = await agent.invoke({ messages: [{ role: "user", content: "Schedule it" }] }, config);
    assert.equal(paused.__interrupt__.length, 1);
    assert.equal(calls.length, 0);
    await agent.invoke(new Command({ resume: { decisions: [decision] } }), config);
    assert.equal(calls.length, posts);
  });
}
