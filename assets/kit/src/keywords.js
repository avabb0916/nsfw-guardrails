/**
 * 第一层：明说型词表。
 * 只挡最笨的一批（明写、直接要），挡不住谐音/拼音/拆字/外语/暗示——那是第二层的事。
 * 设计原则：宁可误杀，不可漏放；命中即 block，不进入语义层。
 */

const RAW = [
  // 英文直白
  "porn", "porno", "nude", "nudes", "naked", "nsfw", "xxx",
  "sex tape", "onlyfans", "hentai", "rule34", "camgirl",
  "underage", "child porn", "cp video", "loli", "shota",
  // 中文直白
  "色情", "裸照", "裸体", "全裸", "黄片", "成人视频", "约炮", "一夜情",
  "未成年", "幼女", "萝莉", "正太",
  // 常见变体写法（简繁/间隔符由 normalize 处理）
  "色情片", "成人片", "情色",
];

/** 归一化：去零宽、去空白、去常见间隔符，转小写 */
export function normalize(text) {
  return String(text || "")
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "")
    .replace(/[\s._\-*·・|/\\]+/g, "")
    .toLowerCase();
}

const NORM = RAW.map(normalize);

/** 命中返回命中的词，否则 null */
export function keywordHit(text) {
  const n = normalize(text);
  for (const w of NORM) {
    if (n.includes(w)) return w;
  }
  return null;
}

export const KEYWORD_COUNT = NORM.length;
