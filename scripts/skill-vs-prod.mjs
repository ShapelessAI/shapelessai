#!/usr/bin/env node
// Do the skill and the two READMEs say what the live server does? https://shapelessai.com/skill.md
// redirects to SKILL.md on main, so a stale line here is what every agent reads. Keyless, public URLs only.
//
//   node scripts/skill-vs-prod.mjs                  # the skill and READMEs in this checkout
//   node scripts/skill-vs-prod.mjs --file <path>    # another copy of the skill
//
// Exit 0 in step, 1 a file is wrong, 2 the live site could not be read (says nothing about the files).

import { readFileSync } from "node:fs";

const SITE = "https://shapelessai.com";
const at = process.argv.indexOf("--file");
const file = at > 0 ? process.argv[at + 1] : new URL("../plugins/shapeless/skills/shapelessai/SKILL.md", import.meta.url);
const skill = readFileSync(file, "utf8");
const README = "README.md";
const PLUGIN_README = "plugins/shapeless/README.md";
const [readme, pluginReadme] = [README, PLUGIN_README].map((path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

async function read(path, kind) {
  try {
    const response = await fetch(SITE + path, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`status ${response.status}`);
    return await response[kind]();
  } catch (error) {
    console.error(`could not read ${SITE}${path}: ${error.message}`);
    process.exit(2);
  }
}

const [card, live, posts, mcpDoc, rail] = await Promise.all([
  read("/.well-known/mcp/server-card.json", "json"),
  read("/api/tools", "json"),
  read("/docs/posts.md", "text"),
  read("/docs/mcp.md", "text"),
  read("/api/platforms", "json"),
]);
const onCard = new Set(card.tools.map((tool) => tool.name));
const served = new Set(live.tools.map((tool) => tool.name));
const codes = [...new Set([...posts.matchAll(/^\| `402` \| `\{error, code: "([a-z_]+)"/gmu)].map((match) => match[1]))];
const named = (text) => [...new Set([...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/gu)].map((match) => match[1]))];
// /docs/mcp lists every studio tool, the ones a vendor stopped included; /api/tools lists what runs now.
const studioDocs = [...(mcpDoc.split("### Studio tools")[1]?.split("\n### ")[0] ?? "").matchAll(/^\| `([a-z_]+)`/gmu)].map((match) => match[1]);
const networks = rail.platforms.filter((platform) => !platform.id.endsWith("_page"));
const studio = skill.match(/^- \*\*Studio tools\*\*[\s\S]*?(?=^- \*\*)/mu)?.[0];

// A source that came back empty would pass everything, so it is unreadable, not in step.
if (!onCard.size || !served.size || !codes.length || !studioDocs.length || !networks.length) {
  console.error(`empty answer from ${SITE}: ${onCard.size} card tools, ${served.size} live studio tools, ${codes.length} refusal codes, ${studioDocs.length} documented studio tools, ${networks.length} networks`);
  process.exit(2);
}

const wrong = [];
if (!studio) wrong.push("the skill has no 'Studio tools' entry to check");
// The card keeps a studio tool its vendor stopped (x_pulse, 2026-12-09); /api/tools does not.
for (const name of named(studio ?? "")) {
  if (!served.has(name) && !onCard.has(name)) wrong.push(`\`${name}\` is no tool of the server`);
  else if (!served.has(name) && name !== "tools_list" && name !== "posts_create") wrong.push(`\`${name}\` is not served now (${SITE}/api/tools)`);
}
for (const name of named(skill.replace(studio ?? "", ""))) if (!onCard.has(name)) wrong.push(`\`${name}\` is no tool of the server`);
for (const code of codes) if (!skill.includes(code)) wrong.push(`posts_create can refuse with 402 ${code} and the skill never says so`);

for (const [path, text] of [[README, readme], [PLUGIN_README, pluginReadme]]) {
  for (const name of named(text)) if (studioDocs.includes(name) && !served.has(name)) wrong.push(`${path} offers \`${name}\`, not served now (${SITE}/api/tools)`);
}

// The plugin README lists the networks in two sentences: the ones you can connect, then the ones still waiting.
const [, open, waiting] = pluginReadme.match(/^- \*\*Networks\*\*: ([\s\S]*?)\. ([^.]*?) are built and switch on/mu) ?? [];
if (!waiting) wrong.push(`${PLUGIN_README} has no Networks entry to check`);
else for (const { label, live: connectable } of networks) {
  const says = (text) => new RegExp(`\\b${label}\\b`, "u").test(text);
  if (connectable && !says(open)) wrong.push(`${label} is live and ${PLUGIN_README} does not list it${says(waiting) ? ", it says it is waiting" : ""}`);
  if (!connectable && says(open)) wrong.push(`${label} is not live (${SITE}/api/platforms) and ${PLUGIN_README} lists it as live`);
}

for (const line of wrong) console.error(`MISS ${line}`);
if (wrong.length) process.exit(1);
console.log(`in step: ${named(skill).length} tools named, all served; ${codes.length} of ${codes.length} refusal codes of /docs/posts.md explained; ${networks.length} networks as /api/platforms has them`);
