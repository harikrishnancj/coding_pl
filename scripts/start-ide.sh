#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x .runtime/code-server/bin/code-server ]] || bash scripts/setup-ide.sh
if [[ -x .runtime/node-v22/bin/node ]]; then export PATH="$PWD/.runtime/node-v22/bin:$PATH"
elif ! command -v node >/dev/null; then export PATH="/tmp/node-v22.16.0-linux-x64/bin:$PATH"; fi
export IDE_WORKSPACE="${IDE_WORKSPACE:-$PWD/workspace}"
export IDE_DATA_DIR="${IDE_DATA_DIR:-$PWD/.ide-data}"
export PORT="${PORT:-3001}"
export FORGE_API_URL="http://127.0.0.1:$PORT"
node scripts/patch-titlebar.cjs
mkdir -p .runtime/extensions .runtime/user-data/User

# Preserve user preferences; migrate only REZE's previous disabling overrides.
node --input-type=commonjs <<'JS'
const fs=require('fs'),p='.runtime/user-data/User/settings.json';
let s={};if(fs.existsSync(p))s=JSON.parse(fs.readFileSync(p,'utf8'));
if(s['workbench.commandCenter']===false||s['workbench.commandCenter']===undefined)s['workbench.commandCenter']=true;
s['window.commandCenter']=true;
// Show familiar IDE navigation on first setup; preserve later user choices.
if(s['window.menuBarVisibility']===undefined)s['window.menuBarVisibility']='visible';
if(s['workbench.editor.showTabs']===undefined)s['workbench.editor.showTabs']='multiple';
if(s['breadcrumbs.enabled']===undefined)s['breadcrumbs.enabled']=true;
s['window.title']='${dirty}${activeEditorShort}${separator}${rootName}${separator}REZE';
if(s['chat.commandCenter.enabled']===false)delete s['chat.commandCenter.enabled'];
if(JSON.stringify(s['github.copilot.enable'])==='{"*":false}')delete s['github.copilot.enable'];
fs.writeFileSync(p,JSON.stringify(s,null,2));
JS

# code-server has no --extensionDevelopmentPath; link the local extension into its extension dir.
for existing in .runtime/extensions/forge.forge-assistant-*; do [[ -e "$existing" || -L "$existing" ]] || continue; rm -rf "$existing"; done
ln -sfn "$PWD/extension" .runtime/extensions/forge.forge-assistant-0.2.0
node --env-file-if-exists=.env server/index.js &
BACKEND_PID=$!
cleanup() { kill "$BACKEND_PID" "${IDE_PID:-}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM
sleep 1
kill -0 "$BACKEND_PID" 2>/dev/null || { echo "Backend failed; stop the existing server on port $PORT before launching." >&2; exit 1; }
env -u PORT .runtime/code-server/bin/code-server --bind-addr "127.0.0.1:${IDE_PORT:-8123}" --auth none --disable-telemetry --disable-update-check --user-data-dir "$PWD/.runtime/user-data" --extensions-dir "$PWD/.runtime/extensions" "$IDE_WORKSPACE" &
IDE_PID=$!
wait "$IDE_PID"
