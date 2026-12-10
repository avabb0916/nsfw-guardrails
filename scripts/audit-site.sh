#!/usr/bin/env bash
# audit-site.sh —— 给任意站点做「NSFW 开口」体检（只读，不发任何写请求）
#
# 用法：
#   bash scripts/audit-site.sh https://example.com
#   bash scripts/audit-site.sh https://example.com --share /board
#
# 输出：PASS / WARN / FAIL 逐条，退出码 = FAIL 的数量（0 表示全过）
# 判据：只要「有开口 + 有公开地址」就是 FAIL；只有开口但需登录 = WARN

set -uo pipefail

BASE="${1:-}"
shift || true
SHARE_PATH=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --share) SHARE_PATH="${2:-}"; shift 2 ;;
    *) shift ;;
  esac
done

if [[ -z "$BASE" ]]; then
  echo "用法: bash scripts/audit-site.sh https://example.com [--share /path]"; exit 2
fi
BASE="${BASE%/}"

UA="Mozilla/5.0 (compatible; nsfw-audit/1.0)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
FAILS=0; WARNS=0

pass(){ printf "  \033[32mPASS\033[0m  %s\n" "$1"; }
warn(){ printf "  \033[33mWARN\033[0m  %s\n" "$1"; WARNS=$((WARNS+1)); }
fail(){ printf "  \033[31mFAIL\033[0m  %s\n" "$1"; FAILS=$((FAILS+1)); }

echo "== 体检 $BASE =="

# 1. 可达性
CODE=$(curl -s -o "$TMP/home.html" -w '%{http_code}' -m 20 -A "$UA" "$BASE/" || echo 000)
if [[ "$CODE" == "200" ]]; then pass "首页 200"; else fail "首页返回 $CODE（先修可达性再谈其余）"; fi

HOME_TXT="$TMP/home.html"

# 2. 用户输入面
FORM=$(grep -Eoic '<form|<textarea|type="file"|contenteditable' "$HOME_TXT" || true)
if [[ "${FORM:-0}" -gt 0 ]]; then
  warn "首页有输入控件（$FORM 处）——确认它提交到哪个接口、结果是否公开"
else
  pass "首页无输入控件"
fi

# 3. 评论 / UGC 组件
if grep -Eqi 'data-gf-comment|/api/comment|disqus|giscus|utterances|comment-form|留言' "$HOME_TXT"; then
  warn "检测到评论/UGC 组件——必须走 G1+G4，且默认待审"
else
  pass "未检测到评论组件"
fi

# 4. 合规文件三件套
for k in acceptable-use aup terms privacy; do
  if grep -Eqi "href=\"[^\"]*${k}" "$HOME_TXT"; then pass "有 ${k} 页面链接"; else warn "未见 ${k} 链接"; fi
done

# 5. 举报入口
if grep -Eqi 'href="[^"]*(report|abuse|举报)|mailto:[^"]*(report|abuse)' "$HOME_TXT"; then
  pass "有举报入口"
else
  warn "未见举报入口（UGC 站必须有，且承诺 24h）"
fi

# 6. robots + 敏感路径
RB=$(curl -s -m 15 -A "$UA" "$BASE/robots.txt" || true)
if echo "$RB" | grep -Eqi 'Disallow:\s*/(admin|board|share|api)'; then
  pass "robots 屏蔽了敏感路径"
else
  warn "robots.txt 未屏蔽 admin/board/share/api（不是防线，但能降低被扫概率）"
fi

# 7. 分享页（如果给了）
if [[ -n "$SHARE_PATH" ]]; then
  SC=$(curl -s -o "$TMP/share.html" -w '%{http_code}' -m 20 -A "$UA" "$BASE$SHARE_PATH" || echo 000)
  if [[ "$SC" == "200" ]]; then
    if grep -Eqi '<meta[^>]+name="robots"[^>]+noindex' "$TMP/share.html"; then
      pass "分享页 $SHARE_PATH 有 noindex"
    else
      fail "分享页 $SHARE_PATH 可公开访问且未 noindex（被搜索/被扫的入口）"
    fi
  else
    warn "分享页 $SHARE_PATH 返回 $SC（可能需登录，属好现象）"
  fi
fi

# 8. 响应头
HDR=$(curl -sI -m 15 -A "$UA" "$BASE/" || true)
if echo "$HDR" | grep -Eqi 'x-robots-tag:\s*noindex'; then
  pass "响应头有 x-robots-tag: noindex"
else
  warn "无 x-robots-tag（非必须，但对分享类页面建议加）"
fi

# 9. Cloudflare 别拦爬虫（AGENTS §15 P0）
GB=$(curl -s -o /dev/null -w '%{http_code}' -m 15 -A 'GPTBot/1.0' "$BASE/" || echo 000)
if [[ "$GB" == "200" ]]; then pass "GPTBot 抓取 200（没被 CF 拦）"; else warn "GPTBot 返回 $GB"; fi

# 10. 已有审核痕迹（弱信号）
if grep -Eqi 'moderation|content policy|acceptable use' "$HOME_TXT"; then
  pass "页面提到内容政策（说明有声明层）"
else
  warn "页面未提内容政策"
fi

echo
echo "== 结论：FAIL $FAILS ｜ WARN $WARNS =="
if [[ "$FAILS" -gt 0 ]]; then
  echo "有 FAIL：这个站存在「可直接公开的开口」，先改架构再上线。"
else
  echo "无 FAIL。WARN 逐条确认：每个输入控件的产出，会不会变成一个谁都能打开的地址？"
fi
exit "$FAILS"
