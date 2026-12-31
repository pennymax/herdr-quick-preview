#!/bin/bash
set -euo pipefail

MACHINE="$1"
REMOTE_PATH="$2"
TB_BIN=$(command -v terminal-browser 2>/dev/null || echo "/opt/homebrew/bin/terminal-browser")

SSH_TARGET=$(hc machine ls --json 2>/dev/null | python3 -c '
import sys, json
name = sys.argv[1]
data = json.load(sys.stdin)
for m in data.get("machines", []):
    if m.get("name") == name:
        print(m.get("target") or name)
        break
' "$MACHINE" || true)
[ -n "$SSH_TARGET" ] || SSH_TARGET="$MACHINE"

REMOTE_PY=$(cat <<'PYEOF'
import http.server, socketserver, subprocess, urllib.parse, os, re, sys

p = os.path.expanduser(sys.argv[1])
if not os.path.isfile(p):
    sys.stderr.write(f"File not found: {p}\n")
    sys.exit(1)

dir_path = os.path.dirname(os.path.abspath(p))
fname = os.path.basename(p)

# Prefer private mesh/VPN IP (Tailscale 100.64-127.x, EasyTier/RFC1918 10.x / 172.16-31.x / 192.168.x)
bind_ip = ""
try:
    out = subprocess.check_output(["ip", "-4", "addr"], text=True, stderr=subprocess.DEVNULL)
    ips = re.findall(r"inet\s+(\d+\.\d+\.\d+\.\d+)/", out)
    ips = [ip for ip in ips if not ip.startswith("127.")]
    for pat in (
        r"^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.",
        r"^10\.\d+\.\d+\.\d+$",
        r"^172\.(1[6-9]|2\d|3[01])\.",
        r"^192\.168\.",
    ):
        hit = next((ip for ip in ips if re.match(pat, ip)), None)
        if hit:
            bind_ip = hit
            break
    if not bind_ip and ips:
        bind_ip = ips[0]
except Exception:
    pass

if not bind_ip:
    bind_ip = "127.0.0.1"

os.chdir(dir_path)

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True

srv = ReusableTCPServer((bind_ip, 0), QuietHandler)
port = srv.server_address[1]
print(f"http://{bind_ip}:{port}/{urllib.parse.quote(fname)}", flush=True)
srv.serve_forever()
PYEOF
)

URL_FILE=$(mktemp)
ERR_FILE=$(mktemp)
URL_META=""
if [ -n "${HC_TERMINAL_ID:-}" ]; then
  mkdir -p "$HOME/.config/herdr-app/data/tb-urls"
  URL_META="$HOME/.config/herdr-app/data/tb-urls/${HC_TERMINAL_ID}.url"
fi
SRV_PID=""

cleanup() {
  [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null || true
  [ -n "$URL_META" ] && rm -f "$URL_META"
  rm -f "$URL_FILE" "$ERR_FILE"
}
trap cleanup EXIT INT TERM

PY_B64=$(printf '%s' "$REMOTE_PY" | base64 | tr -d '\n')
PATH_B64=$(printf '%s' "$REMOTE_PATH" | base64 | tr -d '\n')

ssh -o BatchMode=yes -o ConnectTimeout=6 "$SSH_TARGET" \
  "python3 -u -c \"import base64,sys; code=base64.b64decode('$PY_B64').decode(); p=base64.b64decode('$PATH_B64').decode(); sys.argv=['',p]; exec(code)\"" \
  > "$URL_FILE" 2> "$ERR_FILE" &
SRV_PID=$!

URL=""
for _ in $(seq 1 80); do
  if [ -s "$URL_FILE" ]; then
    URL=$(head -n 1 "$URL_FILE" | tr -d '\r\n')
    [ -n "$URL" ] && break
  fi
  if ! kill -0 "$SRV_PID" 2>/dev/null; then
    echo "Failed to start remote HTTP server on $MACHINE ($SSH_TARGET):" >&2
    cat "$ERR_FILE" >&2
    read -r -p "Press Enter to close..." _ || true
    exit 1
  fi
  sleep 0.1
done

if [ -z "$URL" ]; then
  echo "Timed out waiting for remote HTTP server on $MACHINE ($SSH_TARGET)." >&2
  cat "$ERR_FILE" >&2
  read -r -p "Press Enter to close..." _ || true
  exit 1
fi

[ -n "$URL_META" ] && printf '%s' "$URL" > "$URL_META"
"$TB_BIN" open "$URL"
