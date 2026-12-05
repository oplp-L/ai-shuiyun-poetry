#!/usr/bin/env bash
# AI 水韵诗笺 · 云服务器一键部署脚本（腾讯轻量云 Ubuntu 实测适用）
# 用法：把项目解压到 /opt/shuiyun 后执行  bash /opt/shuiyun/deploy/cloud-deploy.sh
set -e

APP_DIR="/opt/shuiyun"
PORT=8080

echo "==> 1/4 检查 Python（要求 ≥3.10，本项目零第三方依赖）"
PYTHON="$(command -v python3 || true)"
if [ -z "$PYTHON" ]; then
  echo "    未找到 python3，尝试 apt 安装…"
  apt-get update -y && apt-get install -y python3
  PYTHON="$(command -v python3)"
fi
echo "    使用 $($PYTHON --version)"

echo "==> 2/4 准备数据目录"
mkdir -p "$APP_DIR/data/cards" "$APP_DIR/data/images"

echo "==> 3/4 写入 systemd 服务（开机自启 + 崩溃自动拉起）"
cat > /etc/systemd/system/shuiyun.service <<EOF
[Unit]
Description=AI Shuiyun Poetry Booth (shuiyun-os)
After=network.target

[Service]
WorkingDirectory=$APP_DIR
ExecStart=$PYTHON -X utf8 -B -m app.server --no-open --port $PORT
Restart=always
RestartSec=3
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now shuiyun

echo "==> 4/4 自检"
sleep 2
if curl -sf "http://127.0.0.1:$PORT/api/health" > /dev/null; then
  PUBLIC_IP=$(curl -s --max-time 5 ifconfig.me || echo "你的公网IP")
  echo ""
  echo "✅ 部署完成！观众端入口： http://$PUBLIC_IP:$PORT/m"
  echo "   作品页示例：        http://$PUBLIC_IP:$PORT/p/1"
  echo "   查看日志：          journalctl -u shuiyun -f"
  echo "   重启服务：          systemctl restart shuiyun"
  echo ""
  echo "⚠️  别忘了在轻量云控制台【防火墙】放行 TCP $PORT"
else
  echo "❌ 服务未响应，查看日志： journalctl -u shuiyun -n 50 --no-pager"
  exit 1
fi
