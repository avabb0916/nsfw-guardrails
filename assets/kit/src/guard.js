/**
 * guard.js —— 一个站只需要引这一个文件。
 *
 * 它保证的三条不变量（这就是「100% 规避」真正的含义）：
 *   I1 先审后存：未经审核的内容不写入持久存储。
 *   I2 先审后发：未经审核的内容不生成任何公开可访问地址。
 *   I3 失败不放行：审核不可用时拒绝或待审，没有 allow 的兜底分支。
 * 加上默认私有（默认不公开），NSFW 就没有「被看到」的路径。
 *
 * 用法（Workers / Pages Functions 通用，都是 Web 标准）：
 *   import { pauseGate, checkText, checkImage, logEvent } from "./guard.js";
 *   const stopped = await pauseGate(request, env); if (stopped) return stopped;
 *   const v = await checkText({ text, env, ctx: { stage: "input_text" } });
 *   if (v.action !== "allow") return v.response;
 */

import { keywordHit } from "./keywords.js";
import { moderateText, moderateImage, block, allow, review } from "./providers.js";

export { block, allow, review };

const PAUSE_KEY = "nsfw_paused";

/* ───────────────────────── 连击软锁 ─────────────────────────
 * 「同一个账号或设备反复被拦 → 暂停生成」，不是等到 3 次才封号。
 * 用 KV（env.STRIKES）存 {n, t}：窗口内累加，超限返回 429 并给 retry-after。
 * 没有绑 KV 时不限流（但会打日志），避免把站停死。
 */
const STRIKE_LIMIT = 3;
const STRIKE_WINDOW_SEC = 24 * 3600;

export async function strike(env, key, { limit = STRIKE_LIMIT, windowSec = STRIKE_WINDOW_SEC } = {}) {
  if (!key) return { n: 0, locked: false, skipped: true };
  const kv = env?.STRIKES;
  if (!kv?.get) {
    console.warn("[nsfw] STRIKES 未绑定，连击限流未生效");
    return { n: 0, locked: false, skipped: true };
  }
  const now = Math.floor(Date.now() / 1000);
  let rec = null;
  try {
    const raw = await kv.get(`strike:${key}`);
    if (raw) rec = JSON.parse(raw);
  } catch { /* 读失败按首次处理 */ }

  const inWindow = rec && now - rec.t < windowSec;
  const n = (inWindow ? rec.n : 0) + 1;
  try {
    await kv.put(`strike:${key}`, JSON.stringify({ n, t: now }), { expirationTtl: windowSec });
  } catch { /* 写失败不阻断判定 */ }

  return { n, locked: n >= limit, limit, windowSec };
}

export function strikeResponse(retryAfterSec = STRIKE_WINDOW_SEC) {
  return new Response(
    JSON.stringify({ error: "too_many_violations", code: "NSFW_STRIKE_LOCKED" }),
    { status: 429, headers: { "content-type": "application/json", "retry-after": String(retryAfterSec) } },
  );
}

/* ───────────────────────── 站点自有预设词 ─────────────────────────
 * 站里写死的模板/预设 prompt（风格、场景、服装）也要过审——
 * 一个「bikini」预设，等于你替用户提供了违规入口。
 * 启动时或 CI 里跑一次即可；返回问题列表，不抛异常。
 */
export async function auditPresets(presets, env) {
  const findings = [];
  for (const item of presets || []) {
    const name = typeof item === "string" ? item : item?.name || "(unnamed)";
    const text = typeof item === "string" ? item : item?.prompt || "";
    const hit = keywordHit(text);
    if (hit) {
      findings.push({ name, reason: "keyword", hit, prompt: text });
      continue;
    }
    if (env?.OPENAI_API_KEY && text) {
      const v = await moderateText(text, env);
      if (v.action !== "allow") findings.push({ name, reason: v.reason || v.action, prompt: text });
    }
  }
  return findings;
}


/** 运行时刹车：不用重新部署，改这个 key 即可全站停写 */
export async function isPaused(env) {
  try {
    if (env?.FLAGS?.get) return (await env.FLAGS.get(PAUSE_KEY)) === "1";
  } catch {
    /* 读不到开关时按「未暂停」处理：开关本身挂了不该让站点全停 */
  }
  return env?.NSFW_PAUSED === "1";
}

export function pausedResponse() {
  return new Response(
    JSON.stringify({ error: "temporarily_unavailable", code: "NSFW_PAUSED" }),
    { status: 503, headers: { "content-type": "application/json", "retry-after": "300" } },
  );
}

/**
 * 只拦写操作。GET 不受影响，避免 「开关打开后站点打不开」。
 * @param {Request} request
 */
export async function pauseGate(request, env) {
  const m = request.method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return null;
  if (await isPaused(env)) return pausedResponse();
  return null;
}

function rejection(v, message) {
  return {
    ...v,
    response: new Response(
      JSON.stringify({ error: message || "content_policy", code: "NSFW_BLOCKED", reason: v.reason }),
      { status: 422, headers: { "content-type": "application/json" } },
    ),
  };
}

/**
 * 文本审核：关键词 → 语义 → 判定。
 * @param {{text: string, env: any, ctx?: {stage?: string, jobId?: string, userId?: string}}} args
 */
export async function checkText({ text, env, ctx = {} }) {
  const stage = ctx.stage || "input_text";

  if (typeof text !== "string" || !text.trim()) {
    const v = allow();
    await logEvent(env, { ...ctx, stage, verdict: v, action: "allow" });
    return { ...v, response: null };
  }

  // 第一层：明说型
  const hit = keywordHit(text);
  if (hit) {
    const v = block("keyword", [hit]);
    await logEvent(env, { ...ctx, stage, verdict: v, action: "block" });
    return rejection(v, "content_policy");
  }

  // 第二层：语义
  const v = await moderateText(text, env);
  await logEvent(env, { ...ctx, stage, verdict: v, action: v.action });
  if (v.action === "block") return rejection(v, "content_policy");
  if (v.action === "review") {
    return {
      ...v,
      response: new Response(
        JSON.stringify({ error: "pending_review", code: "NSFW_REVIEW" }),
        { status: 202, headers: { "content-type": "application/json" } },
      ),
    };
  }
  return { ...v, response: null };
}

/**
 * 图片审核：必须在「写入存储」和「返回公开 URL」之前调用。
 * @param {{base64: string, mime?: string, env: any, ctx?: object}} args
 */
export async function checkImage({ base64, mime = "image/jpeg", env, ctx = {} }) {
  if (!base64) {
    const v = block("empty_image");
    await logEvent(env, { ...ctx, stage: "input_image", verdict: v, action: "block" });
    return rejection(v, "empty_image");
  }
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) {
    const v = block("unsupported_mime");
    await logEvent(env, { ...ctx, stage: "input_image", verdict: v, action: "block" });
    return rejection(v, "unsupported_image_type");
  }
  const dataUrl = `data:${mime};base64,${base64}`;
  const v = await moderateImage(dataUrl, env);
  await logEvent(env, { ...ctx, stage: ctx.stage || "input_image", verdict: v, action: v.action });
  if (v.action === "block") return rejection(v, "content_policy");
  if (v.action === "review") return rejection(review("image_pending", v.scores), "pending_review");
  return { ...v, response: null };
}

/**
 * 日志：一次审核一行。写失败不影响请求（但不能静默——计数到 console）。
 */
export async function logEvent(env, row) {
  const payload = {
    job_id: row.jobId || null,
    user_id: row.userId || null,
    stage: row.stage || "unknown",
    provider: "openai",
    model: row.model || "omni-moderation-latest",
    categories: JSON.stringify(row.verdict?.categories || []),
    scores: JSON.stringify(row.verdict?.scores || {}),
    verdict: row.verdict?.action || "block",
    action: row.action || row.verdict?.action || "block",
    reason: row.verdict?.reason || null,
    sampling_complete: row.samplingComplete ?? null,
    content_hash: row.contentHash || null,
    latency_ms: row.latencyMs ?? null,
    created_at: Math.floor(Date.now() / 1000),
  };
  try {
    if (env?.DB?.prepare) {
      await env.DB.prepare(
        `INSERT INTO moderation_events
         (job_id,user_id,stage,provider,model,categories,scores,verdict,action,reason,sampling_complete,content_hash,latency_ms,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
        .bind(
          payload.job_id, payload.user_id, payload.stage, payload.provider, payload.model,
          payload.categories, payload.scores, payload.verdict, payload.action, payload.reason,
          payload.sampling_complete, payload.content_hash, payload.latency_ms, payload.created_at,
        )
        .run();
    }
  } catch (err) {
    // 日志失败不阻断业务，但必须可见
    console.error("[nsfw] logEvent failed", err?.message || err);
  }
  return payload;
}

/** 按 job 导出（出事后 30 秒内要能拿出来） */
export async function exportByJob(env, jobId) {
  if (!env?.DB?.prepare) return [];
  const { results } = await env.DB.prepare(
    `SELECT stage,model,verdict,action,categories,scores,created_at
     FROM moderation_events WHERE job_id = ? ORDER BY created_at ASC`,
  )
    .bind(jobId)
    .all();
  return results || [];
}
