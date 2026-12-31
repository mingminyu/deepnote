#!/usr/bin/env bash
# 将整个 deepnote 项目打包为 zip。
#
# 用法:
#   ./package.sh                # 输出 deepnote-<时间戳>.zip 到项目根目录
#   ./package.sh 自定义名.zip   # 指定输出文件名
#
# 排除规则（EXCLUDES 数组，按需增删）:
#   - web/node_modules          # 前端依赖（体积大，可重装）
#   - web/.next                 # Next.js 构建缓存/产物
#   - web/out                   # Next.js 静态导出产物
#   - backend/.venv             # Python 虚拟环境（pip 可重装）
#   - .git                      # git 仓库历史
#   - *.zip                     # 打包产物自身，避免历史 deepnote-xxx.zip 被卷进新包
#   - __MACOSX*                 # macOS 解压产生的元数据目录（含 __MACOSX__ 变体）
# 其余全部文件（含隐藏文件）都打包。
set -euo pipefail
cd "$(dirname "$0")"

OUTPUT="${1:-deepnote-$(date +%Y%m%d-%H%M%S).zip}"

EXCLUDES=(
  "web/node_modules/*"
  "web/node_modules/"
  "web/.next/*"
  "web/.next/"
  "web/out/*"
  "web/out/"
  "backend/.venv/*"
  "backend/.venv/"
  ".git/*"
  ".git/"
  "*.zip"
  "*__MACOSX*"
  "*__MACOSX/*"
)

if command -v zip >/dev/null 2>&1; then
  ZIP_CMD="zip"
elif [ -x "/usr/bin/zip" ]; then
  ZIP_CMD="/usr/bin/zip"
else
  echo "[ERROR] 未找到 zip 命令，请先安装（macOS 自带；Ubuntu: apt install zip）。"
  exit 1
fi

echo "[1/2] 正在打包整个项目 -> $OUTPUT ..."
# 先删除同名旧包：zip 默认增量更新，旧包里已存在的内容（包括过去误打进来的排除项）会被保留
rm -f "$OUTPUT"
ARGS=()
for pattern in "${EXCLUDES[@]}"; do
  ARGS+=(-x "$pattern")
done
"$ZIP_CMD" -r -q "$OUTPUT" . "${ARGS[@]}"

echo "[2/2] 校验产物 ..."
ENTRIES=$(zipinfo -1 "$OUTPUT" 2>/dev/null | wc -l | tr -d ' ')
SIZE=$(du -h "$OUTPUT" | cut -f1 | tr -d ' ')

# 校验所有排除项：包内出现任意应排除的条目即警告并退出
CHECK_RES=(
  "^web/node_modules/"
  "^web/\.next/"
  "^web/out/"
  "^backend/\.venv/"
  "^\.git/"
  "\.zip$"
  "__MACOSX"
)
CHECK_RE="$(IFS='|'; echo "${CHECK_RES[*]}")"
LEFTOVER=$(zipinfo -1 "$OUTPUT" 2>/dev/null | grep -E -c "$CHECK_RE" || true)

echo "----------------------------------------"
echo "打包完成: $(pwd)/$OUTPUT"
echo "  包大小:   $SIZE"
echo "  条目数:   $ENTRIES"
if [ "${LEFTOVER:-0}" -gt 0 ]; then
  echo "  [警告] 仍包含应排除的条目 $LEFTOVER 个，示例如下："
  zipinfo -1 "$OUTPUT" 2>/dev/null | grep -E "$CHECK_RE" | head -10
  exit 2
fi
echo "  排除校验: node_modules / .next / out / .venv / .git / zip / __MACOSX 均未打包 ✓"
