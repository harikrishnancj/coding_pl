#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=4.145.2
SHA256=2f6db6c3e8b733dd6b3aeee83532e148b2bae2e392353ba85452d03572348962
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || { echo 'This pinned installer supports Linux x86_64.' >&2; exit 1; }
mkdir -p .runtime
if [[ ! -x .runtime/code-server/bin/code-server ]]; then
  curl -fL --retry 3 "https://github.com/coder/code-server/releases/download/v${VERSION}/code-server-${VERSION}-linux-amd64.tar.gz" -o .runtime/code-server.tar.gz
  echo "$SHA256  .runtime/code-server.tar.gz" | sha256sum -c -
  tar -xzf .runtime/code-server.tar.gz -C .runtime
  mv ".runtime/code-server-${VERSION}-linux-amd64" .runtime/code-server
fi
export PATH="$PWD/.runtime/code-server/lib/node/bin:$PATH"
if ! command -v node >/dev/null; then export PATH="/tmp/node-v22.16.0-linux-x64/bin:$PATH"; fi
npm ci
mkdir -p .runtime/extensions .runtime/user-data/User
if [[ ! -f .runtime/user-data/User/settings.json ]]; then
cat > .runtime/user-data/User/settings.json <<'SETTINGS'
{"workbench.colorTheme":"Default Dark Modern","workbench.startupEditor":"none","telemetry.telemetryLevel":"off","security.workspace.trust.enabled":false,"terminal.integrated.defaultProfile.linux":"bash","workbench.secondarySideBar.defaultVisibility":"hidden","chat.commandCenter.enabled":false}
SETTINGS
fi
echo 'Ready: npm run ide'
