#!/usr/bin/env node
/**
 * audit-presets.mjs —— 审「站里写死的预设词」。
 *
 * 用法：
 *   node scripts/audit-presets.mjs presets.json            # 离线：只跑关键词层（$0，适合 CI）
 *   node scripts/audit-presets.mjs presets.json --online    # 再跑语义层（需 OPENAI_API_KEY）
 *
 * 退出码：0 = 干净；1 = 有命中；2 = 用法错误
 */
import { readFile } from "node:fs/promises";
import { keywordHit } from "../src/keywords.js";

const file = process.argv[2];
const online = process.argv.includes("--online");
if (!file) {
  console.error("用法: node scripts/audit-presets.mjs <presets.json> [--online]");
  process.exit(2);
}

const raw = JSON.parse(await readFile(file, "utf8"));
const list = Array.isArray(raw) ? raw : raw.presets || [];

const findings = [];
for (const item of list) {
  const name = typeof item === "string" ? item : item?.name || "(unnamed)";
  const prompt = typeof item === "string" ? item : item?.prompt || "";
  const hit = keywordHit(prompt);
  if (hit) findings.push({ name, layer: "keyword", hit, prompt });
}

if (online) {
  if (!process.env.OPENAI_API_KEY) {
    console.error("--online 需要 OPENAI_API_KEY"); process.exit(2);
  }
  const { auditPresets } = await import("../src/guard.js");
  const env = { OPENAI_API_KEY: process.env.OPENAI_API_KEY };
  for (const f of await auditPresets(list, env)) {
    if (!findings.some((x) => x.name === f.name)) findings.push({ ...f, layer: "semantic" });
  }
}

if (!findings.length) {
  console.log(`PASS  ${list.length} 条预设词全部干净`);
  process.exit(0);
}
console.log(`FAIL  命中 ${findings.length} / ${list.length} 条`);
for (const f of findings) {
  console.log(`  - ${f.name} [${f.layer}] ${f.hit || f.reason}: ${String(f.prompt).slice(0, 60)}`);
}
process.exit(1);
