#!/usr/bin/env bash
#
# Install the mcp-inspector CLI from GitHub.
#
#   curl -fsSL https://raw.githubusercontent.com/Dhananjay-JSR/mcp-inspector/main/scripts/install-cli.sh | bash
#
# Re-run the same command to update. The checkout lives in ~/.mcp-inspector/src,
# and the command is written to ~/.local/bin/mcp-inspector.
#
# Options (or the matching MCP_INSPECTOR_* environment variables):
#   --ref <branch|tag>   Git ref to install (default: main)
#   --home <dir>         Managed checkout root (default: ~/.mcp-inspector)
#   --bin <dir>          Directory for the command (default: ~/.local/bin)
#   --repo <url>         Git repository (default: the GitHub repo)
#   --no-path            Do not edit a shell profile
#   -h, --help

set -euo pipefail

REPO_URL="${MCP_INSPECTOR_REPO:-https://github.com/Dhananjay-JSR/mcp-inspector.git}"
REF="${MCP_INSPECTOR_REF:-main}"
HOME_DIR="${MCP_INSPECTOR_HOME:-$HOME/.mcp-inspector}"
BIN_DIR="${MCP_INSPECTOR_BIN_DIR:-${XDG_BIN_HOME:-$HOME/.local/bin}}"
NO_PATH="${MCP_INSPECTOR_NO_PATH:-0}"

say() {
	printf '%s\n' "$*"
}

die() {
	printf 'mcp-inspector installer: %s\n' "$*" >&2
	exit 1
}

usage() {
	cat <<'EOF'
Install the mcp-inspector CLI from GitHub.

Usage:
  install-cli.sh [options]

Options:
  --ref <branch|tag>   Git ref to install (default: main)
  --home <dir>         Managed checkout root (default: ~/.mcp-inspector)
  --bin <dir>          Directory for the command (default: ~/.local/bin)
  --repo <url>         Git repository (default: the GitHub repo)
  --no-path            Do not edit a shell profile
  -h, --help           Show this help

Environment:
  MCP_INSPECTOR_REPO, MCP_INSPECTOR_REF, MCP_INSPECTOR_HOME,
  MCP_INSPECTOR_BIN_DIR, MCP_INSPECTOR_NO_PATH
EOF
}

while [ "$#" -gt 0 ]; do
	case "$1" in
	--ref)
		[ "$#" -ge 2 ] || die "--ref needs a value"
		REF="$2"
		shift 2
		;;
	--home)
		[ "$#" -ge 2 ] || die "--home needs a value"
		HOME_DIR="$2"
		shift 2
		;;
	--bin)
		[ "$#" -ge 2 ] || die "--bin needs a value"
		BIN_DIR="$2"
		shift 2
		;;
	--repo)
		[ "$#" -ge 2 ] || die "--repo needs a value"
		REPO_URL="$2"
		shift 2
		;;
	--no-path)
		NO_PATH=1
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		die "unknown argument: $1 (try --help)"
		;;
	esac
done

SRC_DIR="$HOME_DIR/src"
CLI_JS="$SRC_DIR/packages/cli/dist/cli.js"

command -v git >/dev/null 2>&1 ||
	die "git is required. Install Git and try again."
command -v node >/dev/null 2>&1 ||
	die "Node.js 22.14 or newer is required: https://nodejs.org"

node -e '
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 14)) process.exit(1);
' || die "Node.js 22.14 or newer is required (found $(node -v))."

YARN_VERSION="$(yarn --version 2>/dev/null || true)"
case "$YARN_VERSION" in
1.22.*) ;;
*)
	if command -v corepack >/dev/null 2>&1; then
		corepack enable >/dev/null 2>&1 || true
		COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack prepare yarn@1.22.22 --activate >/dev/null 2>&1 || true
	fi
	YARN_VERSION="$(yarn --version 2>/dev/null || true)"
	case "$YARN_VERSION" in
	1.22.*) ;;
	*) die "Yarn 1.22 is required (found ${YARN_VERSION:-none}). Install it with: npm install -g yarn@1.22.22" ;;
	esac
	;;
esac

if [ -d "$SRC_DIR/.git" ]; then
	say "Updating $SRC_DIR to $REF..."
	git -C "$SRC_DIR" fetch --depth 1 --tags origin "$REF" >/dev/null ||
		die "could not fetch $REF from $REPO_URL"
	git -C "$SRC_DIR" reset --hard --quiet FETCH_HEAD ||
		die "could not check out $REF"
elif [ -e "$SRC_DIR" ]; then
	die "$SRC_DIR exists but is not a git checkout. Move it or set MCP_INSPECTOR_HOME."
else
	say "Cloning $REPO_URL at $REF..."
	mkdir -p "$HOME_DIR"
	git clone --depth 1 --branch "$REF" "$REPO_URL" "$SRC_DIR" ||
		die "could not clone $REPO_URL"
fi

say "Installing dependencies..."
(
	cd "$SRC_DIR"
	yarn install --frozen-lockfile --non-interactive
)

say "Building the CLI..."
(
	cd "$SRC_DIR"
	yarn build:core
	yarn build:cli
)

[ -f "$CLI_JS" ] || die "the build did not produce $CLI_JS"

mkdir -p "$BIN_DIR" 2>/dev/null ||
	die "could not create $BIN_DIR"
[ -w "$BIN_DIR" ] ||
	die "$BIN_DIR is not writable. Set MCP_INSPECTOR_BIN_DIR to a writable directory."

WRAPPER="$BIN_DIR/mcp-inspector"
cat >"$WRAPPER" <<EOF
#!/usr/bin/env bash
set -euo pipefail
exec node "$CLI_JS" "\$@"
EOF
chmod +x "$WRAPPER"

case ":$PATH:" in
*":$BIN_DIR:"*) ON_PATH=1 ;;
*) ON_PATH=0 ;;
esac

RC=""
case "${SHELL:-}" in
*/zsh) RC="$HOME/.zshrc" ;;
*/bash)
	if [ -f "$HOME/.bashrc" ]; then
		RC="$HOME/.bashrc"
	else
		RC="$HOME/.bash_profile"
	fi
	;;
*) RC="$HOME/.profile" ;;
esac

RC_EDITED=""
if [ "$NO_PATH" != "1" ] && [ "$ON_PATH" = "0" ] && [ -n "$RC" ]; then
	PATH_LINE="export PATH=\"$BIN_DIR:\$PATH\""
	if ! grep -Fqx "$PATH_LINE" "$RC" 2>/dev/null; then
		printf '\n# mcp-inspector\n%s\n' "$PATH_LINE" >>"$RC"
		RC_EDITED="$RC"
	fi
fi

VERSION="$(node -e 'console.log(require(process.argv[1]).version)' "$SRC_DIR/packages/cli/package.json" 2>/dev/null || true)"
[ -n "$VERSION" ] || VERSION="unknown"

"$WRAPPER" --help >/dev/null 2>&1 ||
	die "the installed command could not run"

say ""
say "mcp-inspector $VERSION installed"
say "  command: $WRAPPER"
say "  source:  $SRC_DIR"

if [ "$ON_PATH" = "0" ]; then
	say ""
	if [ -n "$RC_EDITED" ]; then
		say "Added $BIN_DIR to PATH in $RC_EDITED."
		say "Open a new terminal, or run: source \"$RC_EDITED\""
	else
		say "Add this to your shell profile, then open a new terminal:"
		say "  export PATH=\"$BIN_DIR:\$PATH\""
	fi
fi

say ""
say "View rendering also needs Chromium:"
say "  npx playwright install chromium"
