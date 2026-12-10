# NSFW Guardrails · 独立站内容风险自查

一套给独立开发者用的小工具：**先判你要不要管，再告诉你补哪一道闸门。**

不是又一篇「注意合规」的劝告。这里有一条可执行的判据、五道闸门、一张能勾的清单，和一份能直接交给开发的整改单模板。

> **English TL;DR** — A practical guardrail kit for indie sites: one decision rule (does user content become a *public* URL?), five moderation gates, a 12-item pre-launch checklist, a 7-step audit for sites already live, and the evidence log schema needed to *prove* you moderated. Built from a real audit of 10 live sites and primary sources (payment processor terms, card-network compliance rules, 18 U.S.C. §2258A, provider docs). Chinese content; the checklist is language-neutral enough to use as-is.

---

## 30 秒选择你的用法

| 你现在的状态 | 用哪个 |
|---|---|
| 手上已有一批在跑的站，想知道哪个会出事 | 打开 [`assets/self-check-checklist.html`](assets/self-check-checklist.html)，勾一遍 12 项 |
| 正在做一个新站，准备上线 | 读 [`SKILL.md`](SKILL.md) 的第 4 节（上线前 Phase 1–4） |
| 已经出过事 / 被人问过「你怎么审的」 | 读 [`references/05-输出模板.md`](references/05-输出模板.md)，把日志与举证补上 |
| 只想说服合伙人「这事真会罚」 | 读 [`references/03-外部证据.md`](references/03-外部证据.md)，每条都标了证据等级 |

## 核心判据（一张纸的全部精华）

> **用户的东西，会不会变成一个谁都能打开的地址？**

会，你就同时拿到了三样东西：一个可传播的载体、一个能被第三方扫到的入口、一份收不回来的证据。三者齐了就是红线站，不管它叫不叫 AI。

不会（结果只存在用户浏览器里，或根本不落服务端），即使天天调大模型，风险也能压到很低。

**这条判据比「用了什么技术」靠谱得多**——它来自十个真实站点的横评：风险与「用不用 AI」相关性很低，与「有没有把用户内容变成公开地址」相关性极高。

## 里面有什么

```
SKILL.md                         # 主文件：两条路径 + 判据 + 12 门禁（给 Agent 读）
references/
  01-判定与阈值.md                # 供应商能力矩阵、阈值表、校准方法
  02-审计方法.md                  # 存量站七步法（最实用的一篇）
  03-外部证据.md                  # 原文摘录 + 案例 + 证据等级标注
  04-代码骨架.md                  # provider 抽象、fail closed、日志 DDL、刹车
  05-输出模板.md                  # 门禁结论 / 审计报告 / 九块整改单
  06-红队样本与反模式.md           # 八类固定样本 + 13 条反模式
  07-监管地图-2024-2026.md         # 四个市场的硬法 + 卡组罚则量级（带证据等级）
assets/
  self-check-checklist.html       # 一页纸，可打印，不用装任何东西
```

## 当技能用

`SKILL.md` 的 frontmatter 兼容 Claude Code / 同类 Agent 的技能格式。放进你的技能目录即可：

```bash
git clone https://github.com/avabb0916/nsfw-guardrails.git ~/.claude/skills/nsfw-guardrails
```

之后说「帮我把这个站做一次内容风险自查」「要上线了，检查 NSFW 闸门」就会触发。

## 三条不值得商量的规则

1. **AI 生成不构成豁免。** 支付条款里，AI 生成的同类内容与人工上传并列在同一条禁令下。
2. **免费只砍掉罚款那一层。** 关站与上报义务跟收不收钱无关。
3. **能举证比审过更重要。** 出事时被问的是「记录在哪」，不是「你审了吗」。

## 一个被很多人写错的细节

通用审核模型里的 `sexual/minors` 类别**只对文本有效**。只传图片时该分数恒为 0——所以「图片命中就拦」这条规则会永远不触发，看起来最严，实际从不工作。图片端必须用专用分类器。

这类「判定线写了但不生效」的坑，是本仓库存在的主要理由之一。详见 [`references/01-判定与阈值.md`](references/01-判定与阈值.md) §4。

## 证据与边界

- 政策条款与供应商文档会变，引用处都标了版本日期；**执行前以你在用的那份为准**。
- 本仓库不构成法律意见。涉及未成年人内容的处置，一律走人工与执法流程，不要自动化。
- 外部案例中标注「未核实」的，只能证明方向，不能证明金额或频率。

## 配套代码

零开口架构的参考实现（可直接复制进仓库）：`guard.js`（刹车/文本/图片/日志）、`schema/d1.sql`、`scripts/audit-site.sh`（站点体检）、`scripts/smoke.sh`（三条冒烟）、17 条单测。目标不是「审得准」，是「判错时内容也不公开」。

## 配套文章

《NSFW 到底是什么》——从社群里的那张 5 万美元罚单讲起：NSFW 的边界、四层风险、六种解法，以及这套自查是怎么从十个真实站点的翻查里长出来的。X 文章发布后把链接补在这里。

## 更新日志

- **v2.1**（2026-12）新增 `07-监管地图`：美/欧/英/澳硬法、Visa VIRP 与 Mastercard BRAM 的罚则量级、去平台化时间线，每条标证据等级
- **v2.0**（2026-12）两条路径（上线前 / 存量审计）、六份参考、一页清单；修正「图片端未成年人判定」错误
- v1.0（2026-12）单文件版，只管上线前

## License

MIT。用得上就拿走；改了不用告诉我，但如果它帮你避免了一次事故，回来说一声。
