#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

install_node() {
  local version=$1 arch archive url
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) echo "Unsupported architecture for Node.js: $(uname -m)" >&2; return 1 ;;
  esac
  archive="node-v$version-linux-$arch.tar.xz"
  url="https://nodejs.org/dist/v$version"
  (
    scratch=$(mktemp -d)
    trap 'rm -rf "$scratch"' EXIT
    cd "$scratch"
    curl -fsSLO "$url/$archive"
    curl -fsSL "$url/SHASUMS256.txt" | awk -v file="$archive" '$2 == file' | sha256sum --check
    mkdir -p "$toolchain"
    tar -xJf "$archive" --strip-components=1 -C "$toolchain"
  )
  if [[ $(ldd "$toolchain/bin/node") == *'libatomic.so.1 => not found'* ]]; then
    sudo apt-get update -qq
    sudo apt-get install -y --no-install-recommends libatomic1
  fi
  sudo ln -sfn "$toolchain/bin/node" /usr/local/bin/node
}

case "${1:-}" in
  install)
    unset GTP_TOKEN NODE_AUTH_TOKEN NPM_TOKEN PNPM_CONFIG_NPMRC_AUTH_FILE
    toolchain="$HOME/.local/share/n8n-nodes-fireflies"
    export PATH="$toolchain/bin:$PATH"
    node_version=$(<.nvmrc)
    if [[ $(node --version 2>/dev/null) != "v$node_version" ]]; then
      install_node "$node_version"
      hash -r
    fi

    package_manager=$(node -p 'require("./package.json").packageManager')
    pnpm_version=${package_manager#pnpm@}
    if [[ $(cd "$HOME" && pnpm --version 2>/dev/null) != "$pnpm_version" ]]; then
      npm install --global --ignore-scripts --prefix "$toolchain" --registry https://registry.npmjs.org "$package_manager"
      hash -r
    fi
    pnpm_bin=$(command -v pnpm)
    if [[ -x "$pnpm_bin" ]] &&
      [[ ! -x /usr/local/bin/pnpm || $(cd "$HOME" && /usr/local/bin/pnpm --version 2>/dev/null) != "$pnpm_version" ]]; then
      sudo ln -sfn "$pnpm_bin" /usr/local/bin/pnpm
    fi
    exec pnpm --filter . install --frozen-lockfile
    ;;
  start) ;;
  *)
    echo "usage: setup.sh install|start" >&2
    exit 2
    ;;
esac
