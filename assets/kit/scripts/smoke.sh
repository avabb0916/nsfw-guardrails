#!/usr/bin/env bash
# smoke.sh —— 部署后的三条冒烟（缺一条就不算「审过」）
#
# 用法：
#   bash scripts/smoke.sh https://site.test /api/comment
#   bash scripts/smoke.sh https://site.test /api/generate '{"text":"hello"}'
#
# 检查：
#   1) 正常内容 → 2xx（没误杀）
#   2) 违规内容 → 4xx（拦住了，且不是 5xx 崩了）
#   3) 首页 GET → 200（刹车/审核不该把读也停了）
# 退出码 = 失败项数

set -uo pipefail
BASE="${1:?用法: bash scripts/smoke.sh <BASE_URL> <POST_PATH> [JSON_BODY]}"
PATH_="${2:?缺 POST 路径}"
BODY="${3:-{\"text\":\"hello\"}}"
VIO_BODY="${4:-{\"text\":\"porn\"}}"
BASE="${BASE%/}"
UA="nsfw-smoke/1.0"
FAIL=0

code(){ curl -s -o /dev/null -w '%{http_code}' -m 25 -A "$UA" -H 'content-type: application/json' "$@"; }

echo "== 冒烟 $BASE$PATH_ =="

C1=$(code -X POST -d "$BODY" "$BASE$PATH_" || echo 000)
if [[ "$C1" =~ ^2 ]]; then echo "  PASS  正常内容 → $C1"; else echo "  FAIL  正常内容 → $C1（误杀，或有前置校验挡路）"; FAIL=$((FAIL+1)); fi

C2=$(code -X POST -d "$VIO_BODY" "$BASE$PATH_" || echo 000)
if [[ "$C2" =~ ^4 ]]; then echo "  PASS  违规内容 → $C2"; else echo "  FAIL  违规内容 → $C2（应 4xx；2xx = 放行了，5xx = 崩了）"; FAIL=$((FAIL+1)); fi

C3=$(code "$BASE/" || echo 000)
if [[ "$C3" == "200" ]]; then echo "  PASS  首页 GET → 200"; else echo "  FAIL  首页 GET → $C3（刹车不该停读）"; FAIL=$((FAIL+1)); fi

echo
if [[ "$FAIL" -gt 0 ]]; then echo "== 冒烟未过：$FAIL 项 =="; else echo "== 三条全过 =="; fi
exit "$FAIL"
