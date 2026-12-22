#!/usr/bin/env bash
# 将整个 deepnote 项目打包为 zip。
#
# 用法:
#   ./package.sh                # 输出 deepnote-<时间戳>.zip 到项目根目录
#   ./package.sh 自定义名.zip   # 指定输出文件名
#
# 排除规则（EXCLUDES 数组，按需增删）:
#   - web/node_modules          # 前端依赖（用户要求不打包）
#   - *.zip                     # 打包产物自身，避免历史包被卷进新包
# 其余全部文件（含 web/out 构建产物、backend/.venv、.git、隐藏文件）都打包。
set -euo pipefail
cd "$(dirname "$0")"

OUTPUT="${1:-deepnote-$(date +%Y%m%d-%H%M%S).zip}"

EXCLUDES=(
  "web/node_modules/*"
  "web/node_modules/"
  "*.zip"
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
ARGS=()
for pattern in "${EXCLUDES[@]}"; do
  ARGS+=(-x "$pattern")
done
"$ZIP_CMD" -r -q "$OUTPUT" . "${ARGS[@]}"

echo "[2/2] 校验产物 ..."
ENTRIES=$(zipinfo -1 "$OUTPUT" 2>/dev/null | wc -l | tr -d ' ')
LEFTOVER=$(zipinfo -1 "$OUTPUT" 2>/dev/null | grep -c "^web/node_modules/" || true)
SIZE=$(du -h "$OUTPUT" | cut -f1 | tr -d ' ')

echo "----------------------------------------"
echo "打包完成: $(pwd)/$OUTPUT"
echo "  包大小:   $SIZE"
echo "  条目数:   $ENTRIES"
if [ "${LEFTOVER:-0}" -gt 0 ]; then
  echo "  [警告] 仍包含 web/node_modules 条目 $LEFTOVER 个，请检查排除规则！"
  exit 2
fi
echo "  排除校验: web/node_modules 未被打包 ✓"
