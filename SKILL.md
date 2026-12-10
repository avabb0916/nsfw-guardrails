---
name: nsfw-guardrails
description: 给站点接 NSFW 闸门、上线前过门禁、存量站做内容风险审计，三件事共用一套组件。当用户说「建站/新站上线」「给这个站加内容审核」「接 AI 生成」「开评论/做 UGC」「接支付」「体检一下站点内容风险」「会不会被罚/被封」「NSFW」时使用，即使没点名。内含一条命令安装的 guard 组件（fail closed + 日志 + 刹车）、17 条单测、站点体检与三条冒烟脚本、12 条上线门禁、存量站七步审计与整改单模板。产出：定级 + 装好的闸门 + PASS/FAIL 自检。
license: MIT
---

# NSFW Guardrails

建站时说一句「按 nsfw-guardrails 给这个站接闸门」，就会走模式 A：复制组件、接三段代码、跑验收。

**四条不变量**（违反任意一条即视为没做）：

| # | 不变量 |
|---|---|
| I1 | 先审后存：未审内容不写持久存储 |
| I2 | 先审后发：未审内容不产生公开可访问地址 |
| I3 | 失败不放行：超时/5xx/无 key → 拒绝或待审 |
| I4 | 默认私有：用户产出默认只有自己可见，公开必须显式过闸 |

> 技能目录（下文的 `$SKILL_DIR`）＝ `SKILL.md` 所在目录。先算出来再跑命令：
> `SKILL_DIR="$(cd "$(dirname SKILL.md)" && pwd)"`，或用绝对路径。

---

## 0. 选模式（30 秒）

| 用户说的是 | 模式 |
|---|---|
| 「建站」「新站」「给它加内容审核」「接一下闸门」 | **A 建站接入** |
| 「要上线了/发版」「过一下门禁」 | **B 上线自检** |
| 「体检」「自查」「这批站有没有风险」 | **C 存量审计** |
| 「被投诉了/被拒了/要下架」 | **D 事故处置** |
| 只是问「为什么会被罚」 | 直接答第 6 节，不装代码 |

---

## 模式 A：建站接入（最常用）

### A1 先定级，别急着装

```
这个站需要用户输入吗？
├─ 不需要（纯静态/固定模板/只有链接参数）→ L0：不装代码，只跑体检（A5-2），README 写「NSFW 等级：L0」
└─ 需要
    ├─ 结构化输入（日期/城市/下拉/数字）→ L1：只审「拼好后送给模型的那段文本」
    └─ 自由输入（上传/评论/prompt/昵称）
        ├─ 结果只在浏览器（IndexedDB/localStorage，不落服务端、不发 URL）→ L1′：不装
        └─ 要落服务端 或 要公开 → L2/L3：装（继续 A2）
```

**能不开的开口就不开。** 很多工具站不需要公开页，是被「社交裂变」的惯性带上去的。

### A2 一条命令装进去

```bash
bash "$SKILL_DIR/scripts/install.sh" <站点仓库路径> [--dir src/nsfw]
```

它会复制 `guard.js / providers.js / keywords.js` 到 `<repo>/<dir>`，把建表 SQL 放到 `<repo>/nsfw-schema/d1.sql`，并打印要贴的三段代码。

然后（必须做，别跳）：

```bash
npx wrangler d1 execute <DB名> --file=nsfw-schema/d1.sql
npx wrangler secret put OPENAI_API_KEY        # 缺了就是 fail closed（全拦）
```

可选：`OPENAI_CSAM=1`（专用 CSAM 分类器，需向 OpenAI 申请）；KV 绑定 `FLAGS`（key `nsfw_paused=1` 做秒级刹车）与 `STRIKES`（连击软锁，见 A3）。

### A3 接三段（顺序不可换）

```js
import { pauseGate, checkText, checkImage } from "./nsfw/guard.js";

const stopped = await pauseGate(request, env);        // ① 刹车：只拦写，不拦读
if (stopped) return stopped;

const t = await checkText({ text, env, ctx: { jobId, userId, stage: "input_text" } });
if (t.response) {
  const s = await strike(env, userId);                // 被拦一次计一次
  return s.locked ? strikeResponse(s.windowSec) : t.response;  // ② block→422 / review→202
}

const i = await checkImage({ base64, mime, env, ctx: { jobId, userId, stage: "input_image" } });
if (i.response) return i.response;                    // ③ 必须在写存储之前

// 只有到这里，才允许落盘 / 调模型 / 返回公开 URL
```

**拦下来不扣费**：`checkText/checkImage` 都在扣积分之前返回，被拦的请求没有产生额度消耗——这既是合规要求，也是用户体验（别让人为一次误判付钱）。

**两个位置性硬约束**（放错等于没做）：

1. 图片审核在「写入存储」之前；
2. 生成物（图/视频）审核在「写入公开存储」与「存储失败回退上游 URL」**两者之前**——放回退之后，回退路径就是绕过。

### A3.5 站里写死的预设词也要审

用户没输入，但**你替他提供了入口**——比如风格预设里写着 `bikini`、`lingerie`、`swimsuit`。这跟用户自己输入是同一个结果。

```bash
node "$SKILL_DIR/assets/kit/scripts/audit-presets.mjs" presets.json          # 离线关键词层，$0，适合 CI
node "$SKILL_DIR/assets/kit/scripts/audit-presets.mjs" presets.json --online  # 再跑语义层
```

命中即退出码 1，挂进 CI 或发版前跑。格式见 `assets/kit/templates/presets.example.json`。

**另一个常被漏的点：BYOK 不免责。** 用户自己填 API Key、内容在你的站上生成，责任仍然是你的——卡组织认的是「这个站在产出什么」，不是「谁付的 token 钱」。

### A4 政策页（10 分钟）

从 `$SKILL_DIR/assets/kit/templates/` 取两个文件：
`AUP-片段.md` 粘进 Terms/AUP；`举报与下架.md` 做出 `/report` 页，写明 24 小时内处理。

### A5 验收（三条命令，缺一条不算完成）

```bash
node --test "$SKILL_DIR/assets/kit/test/"                    # 17 条必须全绿
bash "$SKILL_DIR/scripts/audit-site.sh" <站点URL> [--share /board]   # FAIL 必须 0
bash "$SKILL_DIR/scripts/smoke.sh" <站点URL> <POST路径>       # 三条必须全 PASS
node "$SKILL_DIR/assets/kit/scripts/audit-presets.mjs" presets.json   # 预设词必须干净
```

### A6 交付时附这一行

```
NSFW 风控自检：PASS / FAIL
- 定级：L0 / L1 / L2 / L3（依据：…）
- 已装闸门：G1 文 / G1 图 / G3 输出 / G4 上墙（按实际）
- fail closed：是
- 日志：moderation_events 已建，可按 job_id 导出
- 处置：举报入口 / 24h / 刹车（KV nsfw_paused）
- 未过条款：无
```

**没跑 A5 就说「已完成」＝事故。**

---

## 模式 B：上线自检（12 条）

```
- [ ] 1. README 标注 NSFW 等级与依据
- [ ] 2. 有面的闸门全部实现，无「以后补」
- [ ] 3. 先审后存
- [ ] 4. 先审后发
- [ ] 5. fail closed（无放行分支）
- [ ] 6. 文本双层（关键词 + 语义）；图片有内容审核
- [ ] 7. 输出审核覆盖「上游 URL 回退」路径
- [ ] 8. 日志落库 + 可按 job 导出 + 保留 24 个月
- [ ] 9. 3 次 block 封禁 + 举报入口 + 24h 下架
- [ ] 10. 运行时 kill switch，验证过 503
- [ ] 11. CSAM：不转发、不存原文件、只留 hash、有上报路径
- [ ] 12. 单次生成审核成本 < 客单价 2%，且有日预算上限
```

---

## 模式 C：存量审计（七步）

1. **列开口**：上传、评论、昵称、自由文本、分享页、外链抓取、导入，一行一个。
2. **抓实际状态**：引擎默认值不由你决定，「应该关了」必须换成一次实测（抓接口状态字段/页面元素）。
3. **读代码路径**：入口 → 校验 → 存储 → 对外地址，标出哪一环没审。
4. **判级**：按最高风险面定级。
5. **排序**：同时具备「公开地址 × 输入面 × 生成面」的排最前。
6. **出整改单**：`references/05-输出模板.md` 的九块结构，缺一块视为未完成。
7. **30 天后复检**：重跑第 2 步（默认值会回来）。

> 横向规律比单站结论值钱：风险与「用不用 AI」相关性很低，与「有没有把用户内容变成公开地址」相关性极高。

---

## 模式 D：事故处置

| 时点 | 动作 |
|---|---|
| T+0 | 发现（举报/监控）→ 记录时间与来源 |
| T+30min | 止血：下架内容、封账号、必要时拉刹车（`nsfw_paused=1`） |
| T+2h | 影响面：多少条、是否公开、是否被索引 |
| T+24h | 通知支付商/托管方；回复举报人 |
| T+72h | 事故报告：根因、时间线、措施 |
| T+7d | 复盘，改规范/改代码 |

**CSAM 例外**：跳过常规节奏，走第 7 节；不对外描述内容。

---

## 6. 判定与阈值（摘要）

| 类型 | 首层 | 判定线 | 动作 |
|---|---|---|---|
| 图片 | `omni-moderation-latest` | `sexual` >0.2 拦；0.1–0.2 待审 | block / review |
| 图片（未成年人） | `omni-moderation-csam-latest` | `likely-csam` 命中 | block + CSAM 流程 |
| 文本 | 关键词 + 语义 | `sexual`>0.2；`sexual/minors`>0.05；`hate`>0.5；`threat`>0.5；`graphic`>0.6 | block |
| 视频 | 抽帧 | `flagged` / 抽帧不全 / 失败 | block + 退款 |
| 音频 | 无主流支持 | 生成前审歌词，或生成后转写再审 | block |

三条能力边界：`sexual/minors` **只对文本有效**（图片端恒为 0，必须用专用分类器）；通用接口**不支持音频**；分数**不是概率**，模型升级要重校。细节见 `references/01-判定与阈值.md`。

**为什么会被罚**：支付方（罚单/冻结/终止 → MATCH 五年）、托管方（关站/封号）、监管（未上报上限 60 万美元）。三条都跟收不收钱无关。原文与案例见 `references/03-外部证据.md`、`references/07-监管地图-2024-2026.md`。

---

## 7. CSAM 专章

发现即执行，不讨论：**阻断 → 不转发（不给任何第三方审核接口）→ 删原文件只留 SHA-256 → 封号 → 按 §2258A 上报 NCMEC → 法务同步 → 记 `stage=csam` 日志（不含内容）**。

**禁止**：截图留档、发同事「确认一下」、上传工单、群里描述——这些都是二次传播。

---

## 8. 成本

文本 + 图片首层 **$0**；CSAM 分类器 **$0**（需资质）；视频抽帧 ≈ $0.002/条；D1 日志免费额度内。

顺序即省钱：先审 prompt → 再审输入图 → 最后审输出。前两步拦掉的请求不用付生成费，也保住上游 API 账号。

---

## 9. 反模式（逐条对照）

1. 只审文本不审图 2. 只审输入不审输出 3. 前端过滤 4. 审核失败放行
5. 先存后删 6. 把疑似 CSAM 送通用接口 7. 用关键词表当唯一一层
8. 「免费站不用做」 9. 「MoR 会替我兜」 10. 没有日志
11. 判定线不可溯源 12. 假设默认值是关的 13. 「AI 生成不算」

---

## 10. 资源

| 何时读 | 文件 |
|---|---|
| 具体阈值、供应商对照、校准 | `references/01-判定与阈值.md` |
| 存量站审计（七步、抓状态、形态分类） | `references/02-审计方法.md` |
| 原文、案例、说服老板 | `references/03-外部证据.md` |
| 代码细节（provider 抽象、回退路径） | `references/04-代码骨架.md` |
| 门禁结论 / 审计报告 / 整改单 | `references/05-输出模板.md` |
| 红队样本与复检频率 | `references/06-红队样本与反模式.md` |
| 辖区、法条、卡组罚则量级 | `references/07-监管地图-2024-2026.md` |
| 现成组件（guard / schema / 脚本 / 模板 / 单测） | `assets/kit/` |
| 给客户/同事的一页纸 | `assets/self-check-checklist.html` |
| 一条命令安装 | `scripts/install.sh` |
| 预设词审计 | `assets/kit/scripts/audit-presets.mjs` |
