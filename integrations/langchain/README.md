# langchain-shapelessai

[ShapelessAI](https://shapelessai.com) toolkit for [LangChain.js](https://docs.langchain.com/oss/javascript/langchain/overview): your agent can see the social accounts you connected, schedule or publish a post, and check what went live.

```bash
npm install langchain-shapelessai langchain @langchain/core @langchain/langgraph @langchain/openai
```

Make an API key at [shapelessai.com/studio/api-keys](https://shapelessai.com/studio/api-keys) with the `read` and `publish` scopes, and set `SHAPELESSAI_API_KEY`. The example model also needs `OPENAI_API_KEY`.

```ts
import { createAgent, humanInTheLoopMiddleware } from "langchain";
import { Command, MemorySaver } from "@langchain/langgraph";
import { ShapelessAIToolkit, approvePosts } from "langchain-shapelessai";

const agent = createAgent({
  model: "openai:gpt-5-mini",
  tools: new ShapelessAIToolkit().getTools(),
  middleware: [humanInTheLoopMiddleware({ interruptOn: approvePosts })],
  checkpointer: new MemorySaver(),
});

const config = { configurable: { thread_id: "1" } };
const paused = await agent.invoke(
  { messages: [{ role: "user", content: 'Schedule "We just shipped dark mode" to my LinkedIn in the next free slot.' }] },
  config,
);

// The agent stops before the post is created. Show it to a person, then resume.
console.log(JSON.stringify(paused.__interrupt__, null, 2));
const done = await agent.invoke(new Command({ resume: { decisions: [{ type: "approve" }] } }), config);
console.log(done.messages.at(-1)?.content);
```

| tool | does |
|---|---|
| `shapelessai_list_accounts` | connected accounts (X, LinkedIn, Instagram, TikTok, YouTube, Threads, Bluesky, Facebook and more) with their `connectionId` |
| `shapelessai_create_post` | a post on one account: next free queue slot by default, or `scheduledAt`, or `publishNow` |
| `shapelessai_list_posts` | recent posts with status, time, live URL and any error |

**Approval is yours to switch on.** `approvePosts` is the policy for LangChain's human-in-the-loop middleware, as above. Leave the middleware out and a post is created as soon as the model calls the tool.

Each tool is also exported on its own (`listAccounts()`, `createPost()`, `listPosts()`), and the toolkit and every factory take `{ apiKey, baseURL }`.

For everything else (video, images, Brand Memory, agents) use the ShapelessAI MCP server: [shapelessai.com/docs/mcp](https://shapelessai.com/docs/mcp).

MIT
