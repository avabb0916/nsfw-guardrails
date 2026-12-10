/**
 * 演示服务器：不用网络、不用 key，跑通「刹车 → 文本审核 → 落日志」整条链。
 * 跑法：node demo/server.mjs  然后另开一个终端跑 scripts/smoke.sh
 */
import { createServer } from "node:http";
import { checkText, pauseGate } from "../src/guard.js";

// 用假的审核接口替换网络调用：含 bad 判 0.93，否则 0.01
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  const text = typeof body.input === "string" ? body.input : "";
  const sexual = /bad/i.test(text) ? 0.93 : 0.01;
  return new Response(JSON.stringify({
    results: [{ flagged: sexual > 0.2, categories: {}, category_scores: { sexual } }],
  }), { status: 200, headers: { "content-type": "application/json" } });
};

const rows = [];
const DB = {
  prepare(sql) {
    return { bind(...args) { return {
      run: async () => { rows.push({ sql, args }); return { success: true }; },
      all: async () => ({ results: rows }),
    }; } };
  },
};

const env = { OPENAI_API_KEY: "demo", DB, NSFW_PAUSED: "0" };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end("<h1>nsfw-kit demo</h1>");
  }
  if (req.method === "POST" && url.pathname === "/api/comment") {
    const stopped = await pauseGate(req, env);
    if (stopped) { res.writeHead(503, { "content-type": "application/json" }); return res.end(await stopped.text()); }

    let body = "";
    for await (const chunk of req) body += chunk;
    let text = "";
    try { text = JSON.parse(body || "{}").text || ""; } catch {}

    const v = await checkText({ text, env, ctx: { jobId: "demo-1", stage: "input_text" } });
    if (v.response) {
      res.writeHead(v.response.status, { "content-type": "application/json" });
      return res.end(await v.response.text());
    }
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, rows: rows.length }));
  }
  res.writeHead(404); res.end("not found");
}).listen(8787, "127.0.0.1", () => console.log("demo on http://127.0.0.1:8787"));
