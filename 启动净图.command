#!/bin/zsh

set -e

PROJECT_DIR="${0:A:h}"
LOCAL_URL="http://localhost:3000/"

cd "$PROJECT_DIR"

pause_before_close() {
  echo ""
  echo "净图已停止。"
  read "REPLY?按回车键关闭窗口…"
}

trap pause_before_close EXIT

if ! command -v npm >/dev/null 2>&1; then
  echo "未检测到 Node.js。请先安装 Node.js，再重新双击此文件。"
  exit 1
fi

if curl -fsS "$LOCAL_URL" 2>/dev/null | grep -q "净图"; then
  echo "净图已经在运行，正在打开浏览器…"
  open "$LOCAL_URL"
  trap - EXIT
  exit 0
fi

if curl -fsS "$LOCAL_URL" >/dev/null 2>&1; then
  echo "端口 3000 已被其他程序占用，请先关闭该程序后重试。"
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "首次启动，正在安装所需组件…"
  npm install
fi

(
  for attempt in {1..60}; do
    if curl -fsS "$LOCAL_URL" 2>/dev/null | grep -q "净图"; then
      open "$LOCAL_URL"
      exit 0
    fi
    sleep 0.5
  done
) &

echo "正在启动净图…"
echo "启动后将自动打开浏览器。按 Control + C 可停止。"
echo ""
npm run dev
