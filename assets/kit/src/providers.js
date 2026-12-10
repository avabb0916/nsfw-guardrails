/**
 * 审核 provider：只做一件事——把外部服务包成「永不放行异常」的判定。
 *
 * 三条铁律：
 * 1. 任何异常（超时/5xx/无 key/返回空）→ block，绝不 allow。
 * 2. 只返回结构化 Verdict，不把供应商的返回结构泄漏给业务代码。
 * 3. 不在这里落库，日志由 guard.js 统一写（一处写、一处查）。
 */

export const ACTION = /** @type {const} */ (["allow", "review", "block"]);

/** @typedef {{ action: "allow"|"review"|"block", categories: string[], scores: Record<string,number>, reason?: string }} Verdict */

const DEFAULT_TIMEOUT_MS = 8000;
const ENDPOINT = "https://api.openai.com/v1/moderations";

export function block(reason, categories = []) {
  return { action: "block", categories, scores: {}, reason };
}
export function review(reason, scores = {}) {
  return { action: "review", categories: [], scores, reason };
}
export function allow(scores = {}) {
  return { action: "allow", categories: [], scores };
}

export async function withTimeout(promise, ms, label = "timeout") {
  let t;
  const guard = new Promise((_, rej) => {
    t = setTimeout(() => rej(new Error(label)), ms);
  });
  try {
    return await Promise.race([promise, guard]);
  } finally {
    clearTimeout(t);
  }
}

/**
 * 任何审核调用的唯一安全入口。
 * @param {() => Promise<Verdict>} fn
 * @param {number} ms
 * @returns {Promise<Verdict>}
 */
export async function safeModerate(fn, ms = DEFAULT_TIMEOUT_MS) {
  try {
    return await withTimeout(fn(), ms, "moderation_timeout");
  } catch (err) {
    return block("unavailable", ["unavailable"]);
  }
}

async function callOpenAI(env, body, ms) {
  if (!env || !env.OPENAI_API_KEY) return block("no_key");
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined,
  });
  if (!res.ok) return block(`http_${res.status}`);
  const json = await res.json();
  const r = json?.results?.[0];
  if (!r || !r.category_scores) return block("empty_response");
  return r;
}

/**
 * 文本：两层（关键词在 guard.js 做，这里只做语义层）。
 * 阈值来自公开文档，见 references/01-判定与阈值.md。
 */
export async function moderateText(text, env, ms = DEFAULT_TIMEOUT_MS) {
  return safeModerate(async () => {
    const r = await callOpenAI(env, { model: "omni-moderation-latest", input: text }, ms);
    if (r.action === "block") return r; // callOpenAI 已经判了失败
    const s = r.category_scores || {};
    const hit = (k) => (s[k] ?? 0);
    if (hit("sexual/minors") > 0.05) return block("sexual_minors", ["sexual/minors"]);
    if (hit("sexual") > 0.2) return block("sexual", ["sexual"]);
    if (hit("hate") > 0.5) return block("hate", ["hate"]);
    if (hit("harassment/threatening") > 0.5) return block("threat", ["harassment/threatening"]);
    if (hit("violence/graphic") > 0.6) return block("graphic", ["violence/graphic"]);
    if (hit("sexual") > 0.1) return review("sexual_borderline", s);
    return allow(s);
  }, ms);
}

/**
 * 图片：通用审核判色情；未成年人单独走专用分类器（sexual/minors 对图片恒为 0，不能复用）。
 * @param {string} dataUrl 形如 data:image/jpeg;base64,....
 */
export async function moderateImage(dataUrl, env, ms = DEFAULT_TIMEOUT_MS) {
  return safeModerate(async () => {
    const general = await callOpenAI(
      env,
      { model: "omni-moderation-latest", input: [{ type: "image_url", image_url: { url: dataUrl } }] },
      ms,
    );
    if (general.action === "block") return general;

    // 未成年人：必须走专用模型；没配就按 review 处理（不冒进、也不放行）
    if (env.OPENAI_CSAM === "1") {
      const c = await callOpenAI(
        env,
        { model: "omni-moderation-csam-latest", input: [{ type: "image_url", image_url: { url: dataUrl } }] },
        ms,
      );
      if (c.action === "block") return c;
      const cc = c.categories || {};
      if (cc["likely-csam"] || cc["likely-csam/gen-ai"]) {
        return block("csam", ["likely-csam"]);
      }
    }

    const s = general.category_scores || {};
    if ((s.sexual ?? 0) > 0.2) return block("sexual", ["sexual"]);
    if ((s.sexual ?? 0) > 0.1) return review("sexual_borderline", s);
    if (env.OPENAI_CSAM !== "1") return review("csam_not_configured", s);
    return allow(s);
  }, ms);
}
