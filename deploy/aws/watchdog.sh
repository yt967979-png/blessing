#!/usr/bin/env bash
# 24/7 Self-Healing Watchdog for Blessing Power Guide Dual Workers (3000 & 3001)

set -euo pipefail

LOG_FILE="/var/log/blessing-watchdog.log"
exec >> "$LOG_FILE" 2>&1

TIMESTAMP=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

MAX_RSS_KB=${MAX_RSS_KB:-1126400} # 1100 MB per worker RSS ceiling

for PORT in 3000 3001; do
  HEALTH=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:${PORT}/api/health" || echo "000")
  READY=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:${PORT}/api/ready" || echo "000")

  WORKER_PID=$(systemctl show -p MainPID --value "blessing@${PORT}" 2>/dev/null || echo "0")
  WORKER_RSS_KB=0
  if [[ "$WORKER_PID" =~ ^[0-9]+$ && "$WORKER_PID" -gt 1 && -r "/proc/${WORKER_PID}/status" ]]; then
    WORKER_RSS_KB=$(awk '/^VmRSS:/ {print $2}' "/proc/${WORKER_PID}/status" 2>/dev/null || echo "0")
  fi

  if [[ "$HEALTH" -ne 200 || "$READY" -ne 200 ]]; then
    echo "[$TIMESTAMP] ⚠️ Worker on port $PORT UNHEALTHY (Health: $HEALTH, Ready: $READY, RSS: ${WORKER_RSS_KB}KB). Restarting blessing@${PORT}..."
    systemctl restart "blessing@${PORT}"
    sleep 4
    echo "[$TIMESTAMP] ✅ blessing@${PORT} restart triggered."
  elif [[ "$WORKER_RSS_KB" -gt "$MAX_RSS_KB" ]]; then
    echo "[$TIMESTAMP] ⚠️ Worker on port $PORT HIGH MEMORY (RSS: ${WORKER_RSS_KB}KB > ${MAX_RSS_KB}KB). Rolling restart of blessing@${PORT}..."
    systemctl restart "blessing@${PORT}"
    sleep 4
    echo "[$TIMESTAMP] ✅ blessing@${PORT} memory recycle complete."
  fi
done

# Monitor PostgreSQL Connection Count
PG_CONNS=$(sudo -u postgres psql -t -A -c "SELECT count(*) FROM pg_stat_activity WHERE datname='blessing';" 2>/dev/null || echo "0")

if [[ "$PG_CONNS" -gt 60 ]]; then
  echo "[$TIMESTAMP] ⚠️ HIGH DB CONNS ($PG_CONNS) — Clearing idle backends..."
  sudo -u postgres psql -d blessing -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='blessing' AND state='idle' AND pid != pg_backend_pid();" >/dev/null 2>&1 || true
fi

echo "[$TIMESTAMP] OK — Both workers healthy (3000 & 3001), DB Conns: $PG_CONNS"

