#!/usr/bin/env bash
# install.sh —— 把闸门装进一个站点仓库（一条命令，不改你现有代码）
#
# 用法：
#   bash scripts/install.sh <站点仓库路径>              # 默认装到 <repo>/src/nsfw
#   bash scripts/install.sh <站点仓库路径> --dir app/lib/nsfw
#   bash scripts/install.sh <站点仓库路径> --check       # 只检查装没装
#
# 做三件事：复制 guard 三个文件、复制 D1 建表 SQL、打印要贴进路由的三段代码。
# 它不会改你的路由——那一步必须由（人或 Agent）看清业务后手动加。

set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KIT="$SKILL_DIR/assets/kit"
TARGET="${1:-}"
shift || true
DIR="src/nsfw"
CHECK=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) DIR="${2:-src/nsfw}"; shift 2 ;;
    --check) CHECK=1; shift ;;
    *) shift ;;
  esac
done

if [[ -z "$TARGET" ]]; then
  echo "用法: bash scripts/install.sh <站点仓库路径> [--dir src/nsfw] [--check]"; exit 2
fi
if [[ ! -d "$TARGET" ]]; then echo "目标目录不存在: $TARGET"; exit 2; fi
TARGET="$(cd "$TARGET" && pwd)"

if [[ "$CHECK" == "1" ]]; then
  ok=0
  for f in guard.js providers.js keywords.js; do
    [[ -f "$TARGET/$DIR/$f" ]] && echo "  ✓ $DIR/$f" || { echo "  ✗ 缺 $DIR/$f"; ok=1; }
  done
  [[ -f "$TARGET/$DIR/../..//nsfw-schema/d1.sql" ]] || echo "  ℹ 未找到 nsfw-schema/d1.sql（建表 SQL 没复制）"
  echo; [[ "$ok" == "0" ]] && echo "已安装：$TARGET/$DIR" || echo "未安装完整"
  exit "$ok"
fi

mkdir -p "$TARGET/$DIR"
cp "$KIT/src/"*.js "$TARGET/$DIR/"
mkdir -p "$TARGET/nsfw-schema"
cp "$KIT/schema/d1.sql" "$TARGET/nsfw-schema/d1.sql"

echo "✓ 已复制到 $TARGET/$DIR"
echo "✓ 建表 SQL: $TARGET/nsfw-schema/d1.sql"
echo
echo "下一步（人工/Agent 操作，三条命令）："
echo "  1) npx wrangler d1 execute <DB名> --file=nsfw-schema/d1.sql"
echo "  2) npx wrangler secret put OPENAI_API_KEY"
echo "  3) 在提交用户内容的路由里加下面三段（顺序不能换）"
echo
cat <<'SNIP'
  import { pauseGate, checkText, checkImage } from "./nsfw/guard.js";

  const stopped = await pauseGate(request, env);        // ① 刹车（只拦写）
  if (stopped) return stopped;

  const t = await checkText({ text, env, ctx: { jobId, stage: "input_text" } });
  if (t.response) return t.response;                    // ② block→422 / review→202

  const i = await checkImage({ base64, mime, env, ctx: { jobId, stage: "input_image" } });
  if (i.response) return i.response;                    // ③ 必须在写存储之前

  // 只有到这里，才允许落盘 / 调模型 / 返回公开 URL
SNIP
echo
echo "装完跑验收（缺一条都不算完成）："
echo "  node --test $SKILL_DIR/assets/kit/test/"
echo "  bash $SKILL_DIR/scripts/audit-site.sh <站点URL> [--share /board]"
echo "  bash $SKILL_DIR/scripts/smoke.sh <站点URL> <POST路径>"
