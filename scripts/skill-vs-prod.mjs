#!/usr/bin/env node
// Does the skill say what the live server does? https://shapelessai.com/skill.md redirects to
// SKILL.md on main, so a stale line here is what every agent reads. Keyless, public URLs only.
//
//   node scripts/skill-vs-prod.mjs                  # the skill in this checkout
//   node scripts/skill-vs-prod.mjs --file <path>    # another copy
//
// Exit 0 in step, 1 the skill is wrong, 2 the live site could not be read (says nothing about the skill).

import { readFileSync } from "node:fs";

const SITE = "https://shapelessai.com";
const at = process.argv.indexOf("--file");
const file = at > 0 ? process.argv[at + 1] : new URL("../plugins/shapeless/skills/shapelessai/SKILL.md", import.meta.url);
const skill = readFileSync(file, "utf8");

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

const [card, live, posts] = await Promise.all([
  read("/.well-known/mcp/server-card.json", "json"),
  read("/api/tools", "json"),
  read("/docs/posts.md", "text"),
]);
const onCard = new Set(card.tools.map((tool) => tool.name));
const served = new Set(live.tools.map((tool) => tool.name));
const codes = [...new Set([...posts.matchAll(/^\| `402` \| `\{error, code: "([a-z_]+)"/gmu)].map((match) => match[1]))];
const named = (text) => [...new Set([...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/gu)].map((match) => match[1]))];
const studio = skill.match(/^- \*\*Studio tools\*\*[\s\S]*?(?=^- \*\*)/mu)?.[0];

// A source that came back empty would pass everything, so it is unreadable, not in step.
if (!onCard.size || !served.size || !codes.length) {
  console.error(`empty answer from ${SITE}: ${onCard.size} card tools, ${served.size} live studio tools, ${codes.length} refusal codes`);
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

for (const line of wrong) console.error(`MISS ${line}`);
if (wrong.length) process.exit(1);
console.log(`in step: ${named(skill).length} tools named, all served; ${codes.length} of ${codes.length} refusal codes of /docs/posts.md explained`);
