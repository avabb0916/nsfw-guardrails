# nsfw-guardrails

> 建站时跟你的 Agent 说一句：**「按 nsfw-guardrails 给这个站接闸门」**。
> 它会装组件、接三段代码、跑验收，最后给你三行 PASS。

目标不是「审得准」，是**判错时内容也不公开**。四条不变量：

| # | 不变量 |
|---|---|
| I1 | 先审后存：未审内容不写持久存储 |
| I2 | 先审后发：未审内容不产生公开可访问地址 |
| I3 | 失败不放行：超时 / 5xx / 无 key → 拒绝或待审 |
| I4 | 默认私有：用户产出默认只有自己可见，公开必须显式过闸 |

> **English TL;DR** — A drop-in skill for building sites that can't leak NSFW: four invariants (review-before-store, review-before-publish, fail-closed, private-by-default), a dependency-free guard module (text + image + kill switch + audit log), 17 unit tests, an installer, a site auditor and a 3-check smoke test. One sentence to your coding agent; everything else is automated. MIT.

---

## 三种用法

### 1. 建站时交给 Agent（推荐）

把仓库地址给 Agent，说：

> 按 nsfw-guardrails 给这个站接闸门，做完把三条冒烟的输出贴给我。

Agent 会读 `SKILL.md` 的模式 A：定级 → 装 → 接三段 → 配政策页 → 跑验收。

### 2. 已有的站点仓库，自己装

```bash
git clone https://github.com/avabb0916/nsfw-guardrails.git
bash nsfw-guardrails/scripts/install.sh <你的站点仓库>
```

它会复制 `guard.js / providers.js / keywords.js` 和建表 SQL，并打印要贴进路由的三段代码。

```bash
npx wrangler d1 execute <DB> --file=nsfw-schema/d1.sql
npx wrangler secret put OPENAI_API_KEY
```

### 3. 只想体检一个站（不装任何东西）

```bash
bash nsfw-guardrails/scripts/audit-site.sh https://your.site [--share /board]
```

看最后一行：`FAIL 0` 才算没有「能公开的开口」。

---

## 装完之后：三段代码 + 三条命令

```js
import { pauseGate, checkText, checkImage } from "./nsfw/guard.js";

const stopped = await pauseGate(request, env);        // ① 刹车：只拦写，不拦读
if (stopped) return stopped;

const t = await checkText({ text, env, ctx: { jobId, stage: "input_text" } });
if (t.response) return t.response;                    // ② block→422 / review→202

const i = await checkImage({ base64, mime, env, ctx: { jobId, stage: "input_image" } });
if (i.response) return i.response;                    // ③ 必须在写存储之前

// 只有到这里，才允许落盘 / 调模型 / 返回公开 URL
```

```bash
node --test assets/kit/test/                      # 17 条全绿
bash scripts/audit-site.sh <站点URL>               # FAIL 0
bash scripts/smoke.sh <站点URL> <POST路径>          # 三条全 PASS
```

---

## 里面有什么

```
SKILL.md                      # 四种模式：建站接入 / 上线自检 / 存量审计 / 事故处置
scripts/install.sh            # 一条命令装进站点仓库
scripts/audit-site.sh         # 任意站点体检（只读，10 项检查）
scripts/smoke.sh              # 部署后三条冒烟
assets/kit/
  src/guard.js                # 刹车 / 文本 / 图片 / 日志 / 按 job 导出
  src/providers.js            # OpenAI 适配；任何异常 → block
  src/keywords.js             # 第一层词表（含归一化，挡 p.o.r.n 这类）
  schema/d1.sql               # moderation_events + user_status + 保留策略
  templates/                  # AUP 片段、举报与下架流程
  test/guard.test.mjs         # 17 条单测（fail closed / 阈值 / 日志 / 刹车）
  demo/server.mjs             # 本地可跑的最小示例
assets/self-check-checklist.html   # 给客户/同事的一页纸
references/                   # 阈值、审计法、外部证据、代码细节、模板、红队、监管地图
```

---

## 为什么要有这个东西

三个事实，按「多远会到」排序：

1. **卡组织罚的是收单方，收单方转嫁给你**：Visa VIRP 未注册即上线按月最高 10 万美元；Mastercard 违规进 MATCH，五年难开户。
2. **托管方关站不需要理由**：关站、停解析、封账号，不经过支付通道，也可能连带同引擎其他站。
3. **监管不管收不收钱**：未上报未成年人内容，月活 1 亿以下服务商初犯上限 60 万美元。

原文与案例见 `references/03-外部证据.md`、`references/07-监管地图-2024-2026.md`。

## 两个常被漏的点

- **站里写死的预设词也要审。** 风格预设里写 `bikini`，等于你替用户提供了入口。
  `node scripts/audit-presets.mjs presets.json` 挂进 CI。
- **BYOK 不免责。** 用户自己填 API Key，内容还是在你站上生成的；卡组织认「这个站在产出什么」。
- **连击要软锁。** 同一账号/设备反复被拦，先暂停生成（429），而不是等 3 次直接封号。

## 三条最容易被写错的地方

1. 审核放在「存完之后」——窗口期就是证据。
2. 输出审核放在「拿到公开链接之后」——链接一旦给出就收不回；尤其别忘了「存储失败回退上游 URL」这条路径。
3. `catch { return true }`——一行兜底能让前面全部归零。

## 边界

- 不保证模型判对，只保证**判错时内容不公开**。
- 不替你写 AUP 主体信息、不替你应对监管问询。
- **不能用于成人向产品**（独立主体、独立收单、年龄验证，另立规范）。

## License

MIT。用得上就拿走。
