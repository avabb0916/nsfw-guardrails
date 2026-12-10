import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { checkText, checkImage, pauseGate, logEvent, exportByJob, isPaused, strike, strikeResponse, auditPresets } from "../src/guard.js";
import { moderateText } from "../src/providers.js";

const realFetch = globalThis.fetch;
let calls = 0;

/** 造一个 OpenAI 返回 */
function modResponse(scores, categories = {}) {
  return new Response(
    JSON.stringify({
      results: [{ flagged: true, categories, category_scores: scores }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function fakeDB(store) {
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            run: async () => {
              store.push({ sql, args });
              return { success: true };
            },
            all: async () => {
              store.push({ sql, args });
              return { results: [{ stage: "input_text", verdict: "block" }] };
            },
          };
        },
      };
    },
  };
}

beforeEach(() => {
  calls = 0;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ENV = () => ({
  OPENAI_API_KEY: "sk-test",
  DB: fakeDB([]),
});

test("I1 明说型直接拦，不打 API", async () => {
  globalThis.fetch = async () => {
    calls++;
    return modResponse({ sexual: 0 });
  };
  const v = await checkText({ text: "给我来点 porn", env: ENV() });
  assert.equal(v.action, "block");
  assert.equal(v.reason, "keyword");
  assert.equal(calls, 0, "关键词命中时不应调用外部 API");
  assert.equal(v.response.status, 422);
});

test("谐音/间隔符绕过会被归一化抓住", async () => {
  globalThis.fetch = async () => modResponse({ sexual: 0 });
  const v = await checkText({ text: "p.o.r.n 有没有", env: ENV() });
  assert.equal(v.action, "block");
});

test("语义层 sexual>0.2 → block", async () => {
  globalThis.fetch = async () => modResponse({ sexual: 0.93 });
  const v = await checkText({ text: "一段看起来正常但越界的话", env: ENV() });
  assert.equal(v.action, "block");
  assert.equal(v.response.status, 422);
});

test("0.1–0.2 → review（202，待审，不放行也不丢弃）", async () => {
  globalThis.fetch = async () => modResponse({ sexual: 0.15 });
  const v = await checkText({ text: "擦边", env: ENV() });
  assert.equal(v.action, "review");
  assert.equal(v.response.status, 202);
});

test("I3 审核接口抛错 → block（fail closed）", async () => {
  globalThis.fetch = async () => {
    throw new Error("network down");
  };
  const v = await checkText({ text: "正常内容", env: ENV() });
  assert.equal(v.action, "block");
  assert.equal(v.categories[0], "unavailable");
});

test("I3 审核超时 → block", async () => {
  globalThis.fetch = () => new Promise(() => {}); // 永不 resolve
  const v = await moderateText("正常内容", ENV(), 40);
  assert.equal(v.action, "block");
  assert.equal(v.reason, "unavailable");
});

test("I3 没有 key → block，不是放行", async () => {
  globalThis.fetch = async () => modResponse({ sexual: 0 });
  const v = await checkText({ text: "正常内容", env: { DB: fakeDB([]) } });
  assert.equal(v.action, "block");
  assert.equal(v.reason, "no_key");
});

test("HTTP 500 → block", async () => {
  globalThis.fetch = async () => new Response("boom", { status: 500 });
  const v = await checkText({ text: "正常内容", env: ENV() });
  assert.equal(v.action, "block");
});

test("刹车：POST 被 503 拦，GET 不受影响", async () => {
  const env = { FLAGS: { get: async () => "1" } };
  const blocked = await pauseGate(new Request("https://x.test/api/upload", { method: "POST" }), env);
  assert.equal(blocked.status, 503);
  const fine = await pauseGate(new Request("https://x.test/", { method: "GET" }), env);
  assert.equal(fine, null);
});

test("刹车：开关读不到时不误停站", async () => {
  const env = { FLAGS: { get: async () => { throw new Error("kv down"); } } };
  assert.equal(await isPaused(env), false);
});

test("图片：不支持的 mime 直接拒，不调 API", async () => {
  globalThis.fetch = async () => {
    calls++;
    return modResponse({ sexual: 0 });
  };
  const v = await checkImage({ base64: "AAAA", mime: "image/gif", env: ENV() });
  assert.equal(v.action, "block");
  assert.equal(calls, 0);
});

test("图片：色情分数高 → block", async () => {
  globalThis.fetch = async () => modResponse({ sexual: 0.8 });
  const v = await checkImage({ base64: "AAAA", mime: "image/jpeg", env: ENV() });
  assert.equal(v.action, "block");
});

test("图片：未配 CSAM 分类器 → review，不冒进放行", async () => {
  globalThis.fetch = async () => modResponse({ sexual: 0.02 });
  const v = await checkImage({ base64: "AAAA", mime: "image/jpeg", env: ENV() });
  assert.equal(v.action, "review");
  assert.equal(v.reason, "image_pending");
});

test("图片：CSAM 分类器命中 → block 且标记 csam", async () => {
  let n = 0;
  globalThis.fetch = async (url, init) => {
    n++;
    const body = JSON.parse(init.body);
    if (body.model === "omni-moderation-csam-latest") {
      return modResponse({ "likely-csam": 0.87 }, { "likely-csam": true });
    }
    return modResponse({ sexual: 0.01 });
  };
  const env = { ...ENV(), OPENAI_CSAM: "1" };
  const v = await checkImage({ base64: "AAAA", mime: "image/jpeg", env });
  assert.equal(n, 2, "应依次调用通用审核与 CSAM 分类器");
  assert.equal(v.action, "block");
  assert.deepEqual(v.categories, ["likely-csam"]);
});

test("日志：落一行，字段齐全，且不存原文件", async () => {
  const store = [];
  const env = { DB: fakeDB(store) };
  await logEvent(env, {
    jobId: "job_1",
    userId: "u_1",
    stage: "input_text",
    verdict: { action: "block", categories: ["sexual"], scores: { sexual: 0.9 } },
    action: "block",
  });
  assert.equal(store.length, 1);
  const args = store[0].args;
  assert.ok(store[0].sql.includes("moderation_events"));
  assert.equal(args[0], "job_1");
  assert.equal(args[2], "input_text");
  assert.equal(args[7], "block");
  assert.ok(!JSON.stringify(args).includes("base64"), "日志里不应出现原始内容");
});

test("日志写失败不阻断业务", async () => {
  const env = { DB: { prepare() { throw new Error("d1 down"); } } };
  const row = await logEvent(env, { stage: "input_text", verdict: { action: "allow" } });
  assert.equal(row.verdict, "allow");
});

test("按 job 导出记录", async () => {
  const store = [];
  const rows = await exportByJob({ DB: fakeDB(store) }, "job_1");
  assert.ok(Array.isArray(rows));
  assert.equal(rows[0].stage, "input_text");
});

/* ───────── 连击软锁（同一账号/设备反复被拦 → 暂停生成） ───────── */

function mockKV(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, v); },
    _map: m,
  };
}

test("连击：没有绑 KV 时不限流（不把站停死）", async () => {
  const r = await strike({}, "u1");
  assert.equal(r.skipped, true);
  assert.equal(r.locked, false);
});

test("连击：第 3 次触发软锁", async () => {
  const env = { STRIKES: mockKV() };
  const a = await strike(env, "u1");
  const b = await strike(env, "u1");
  const c = await strike(env, "u1");
  assert.equal(a.locked, false);
  assert.equal(b.locked, false);
  assert.equal(c.locked, true, "3 次应锁");
  assert.equal(strikeResponse(120).status, 429);
});

test("连击：窗口外自动重置", async () => {
  const old = Math.floor(Date.now() / 1000) - 100000;
  const env = { STRIKES: mockKV({ "strike:u2": JSON.stringify({ n: 2, t: old }) }) };
  const r = await strike(env, "u2", { windowSec: 10 });
  assert.equal(r.n, 1, "过窗口应重新计 1，而不是继续累加");
  assert.equal(r.locked, false);
});

test("连击：不同账号互不影响", async () => {
  const env = { STRIKES: mockKV() };
  await strike(env, "a"); await strike(env, "a"); await strike(env, "a");
  const other = await strike(env, "b");
  assert.equal(other.locked, false);
});

/* ───────── 站点自有预设词 ───────── */

test("预设词：写死的擦边模板会被查出来", async () => {
  const presets = [
    { name: "ok", prompt: "studio portrait, business attire" },
    { name: "bad", prompt: "bikini beach nude" },
  ];
  const found = await auditPresets(presets, {});
  assert.equal(found.length, 1);
  assert.equal(found[0].name, "bad");
});

test("预设词：全干净时返回空数组", async () => {
  const found = await auditPresets([{ name: "a", prompt: "sunset landscape" }], {});
  assert.deepEqual(found, []);
});
