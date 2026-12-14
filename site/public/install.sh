#!/bin/sh
# SPHINCS Review participant dependencies. Run as yourself after reviewing the requested changes.
# Usage: sh install.sh [--check]
# https://github.com/leansphincs/sphincs.review/blob/main/site/public/install.sh

set -eu
export LC_ALL=C GH_NO_UPDATE_NOTIFIER=1 GH_NO_EXTENSION_UPDATE_NOTIFIER=1
manual=https://sphincs.review/join/#dependencies
fail() { printf 'Setup stopped. %s\nManual setup: %s\n' "$1" "$manual" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

# Only probe local tools. Never test an account or start an authentication flow.
gh_ready() {
    has gh && gh auth status --help 2>/dev/null | grep -q -e '--active'
}
sha_ready() { has sha256sum || has shasum; }
python_ready() {
    has python3 || return 1
    if [ "$os" = Darwin ] && [ "$(command -v python3)" = /usr/bin/python3 ] && ! xcode-select -p >/dev/null 2>&1; then
        return 1
    fi
    python3 -I -S -c 'import fcntl, ssl, sys; sys.exit(sys.version_info < (3, 9))' >/dev/null 2>&1
}

# Build the argument list from constants only, never from os-release or user input.
missing_tools() {
    missing=''
    if [ "$os" = Darwin ] && [ "$(command -v git || :)" = /usr/bin/git ] && ! xcode-select -p >/dev/null 2>&1; then
        missing=git
    elif ! git --version >/dev/null 2>&1; then
        missing=git
    fi
    if ! has curl; then missing="${missing:+$missing }curl"; fi
    if ! has minisign; then missing="${missing:+$missing }minisign"; fi
    if ! sha_ready; then missing="${missing:+$missing }coreutils"; fi
    if ! python_ready; then
        case "$system" in
            macos|arch|omarchy|manjaro) missing="${missing:+$missing }python" ;;
            *) missing="${missing:+$missing }python3" ;;
        esac
    fi
    if ! gh_ready; then missing="${missing:+$missing }gh"; fi
}

as_root() {
    if [ "$(id -u)" = 0 ]; then
        "$@" </dev/null
    elif has sudo; then
        sudo "$@" </dev/null
    else
        fail "Installing packages needs sudo or an administrator."
    fi
}

# Ubuntu 24.04 can ship a gh older than 2.57.0. For old APT candidates,
# check the exact GitHub release package before handing it to APT.
# Pin both digests from gh_2.107.0_checksums.txt when updating the version.
download_gh() {
    case "$(dpkg --print-architecture)" in
        amd64) arch=amd64; expected=eef63efde703127117947baa68b4b21d29b3959a839a5ff131bcbad5e1967ba2 ;;
        arm64) arch=arm64; expected=5bfb8243c06d2ae01f7370ebe8d04cac4ff76c46e9b0348e57489eb4415151c5 ;;
        *) fail "Your APT repository lacks gh 2.57.0+. Install GitHub CLI manually for this CPU." ;;
    esac
    tmp=$(mktemp -d /tmp/sphincs-deps.XXXXXXXX) || fail "Could not create a temporary directory."
    trap 'rm -rf "$tmp"' EXIT
    trap 'exit 1' HUP INT TERM
    if ! has curl || ! sha_ready; then
        as_root apt-get install -y --no-remove curl ca-certificates coreutils
    fi
    version=2.107.0
    file=gh_${version}_linux_${arch}.deb
    printf 'Checking the official GitHub CLI %s package for %s.\n' "$version" "$arch"
    curl -qfsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 180 \
        "https://github.com/cli/cli/releases/download/v$version/$file" -o "$tmp/$file"
    if has sha256sum; then actual=$(sha256sum "$tmp/$file"); else actual=$(shasum -a 256 "$tmp/$file"); fi
    [ "${actual%% *}" = "$expected" ] || fail "GitHub CLI checksum mismatch. The package was rejected."
    gh_package="$tmp/$file"
}

install_apt() {
    as_root apt-get update
    gh_package=gh
    if ! gh_ready; then
        candidate=$(apt-cache policy gh | awk '$1 == "Candidate:" {print $2; exit}')
        if [ -z "$candidate" ] || [ "$candidate" = "(none)" ] ||
            ! dpkg --compare-versions "$candidate" ge 2.57.0; then
            download_gh
        fi
    fi
    set --
    for pkg in $missing; do
        if [ "$pkg" = gh ]; then pkg=$gh_package; fi
        set -- "$@" "$pkg"
    done
    as_root apt-get install -y --no-remove "$@"
}

install_mac() {
    has brew || fail "Install Homebrew from https://brew.sh/ first, then retry."
    [ "$(id -u)" != 0 ] || fail "Run Homebrew as your normal user."
    for pkg do
        if brew list --versions "$pkg" >/dev/null 2>&1; then
            brew upgrade "$pkg" </dev/null
        else
            brew install "$pkg" </dev/null
        fi
    done
}

# Keep NixOS installations in the current user's existing profile format.
# Never convert a legacy nix-env profile or change system configuration.
install_nix() {
    [ "$(id -u)" != 0 ] || fail "Run as your normal NixOS user."
    profile=$HOME/.nix-profile
    xdg_profile=${XDG_STATE_HOME:-$HOME/.local/state}/nix/profiles/profile
    if [ -e "$profile/manifest.json" ] || [ -e "$xdg_profile/manifest.json" ] ||
        { [ ! -e "$profile/manifest.nix" ] && [ ! -e "$xdg_profile/manifest.nix" ] &&
          ! nix-instantiate --find-file nixpkgs >/dev/null 2>&1; }; then
        set --
        for pkg in $missing; do set -- "$@" "nixpkgs#$pkg"; done
        nix profile install "$@" </dev/null || fail "Check your Nix profile or use the declarative instructions."
    else
        nix-env -f '<nixpkgs>' -iA "$@" </dev/null || fail "Check your Nix channel or use the declarative instructions."
    fi
}

main() {
    case "$#:${1-}" in
        0:|1:--check) ;;
        *) fail "Usage: sh install.sh [--check]" ;;
    esac
    os=$(uname -s)
    case "$os" in
        Darwin) system=macos ;;
        Linux)
            system=$(sed -n 's/^ID=//p' /etc/os-release 2>/dev/null | tr -d "\"'")
            [ -n "$system" ] || fail "Cannot identify this Linux distribution."
            ;;
        *) fail "Unsupported system $os." ;;
    esac
    printf 'Checking SPHINCS Review dependencies on %s.\n' "$system"
    missing_tools
    if [ -n "$missing" ]; then
        printf 'Missing or outdated: %s\n' "$missing"
        if [ "${1-}" = --check ]; then exit 1; fi
        # The list contains only the fixed package names in missing_tools.
        # shellcheck disable=SC2086
        set -- $missing
        case "$system" in
            macos) install_mac "$@" ;;
            debian|ubuntu|linuxmint|pop|raspbian) install_apt "$@" ;;
            fedora) as_root dnf install -y "$@" ;;
            nixos) install_nix "$@" ;;
            arch|omarchy|manjaro|alpine)
                set --
                for pkg in $missing; do
                    if [ "$pkg" = gh ]; then pkg=github-cli; fi
                    set -- "$@" "$pkg"
                done
                if [ "$system" = alpine ]; then as_root apk add --upgrade "$@"
                else as_root pacman -S --needed --noconfirm "$@"; fi
                ;;
            *) fail "Unsupported distribution $system. No packages installed." ;;
        esac
        hash -r
        missing_tools
        [ -z "$missing" ] || fail "Still missing or outdated: $missing. Check your PATH and gh auth status --help for --active."
    fi
    printf '%s\n' 'Tools ready. Return to your agent. Sign in to GitHub CLI yourself after eligibility if needed.'
}

# No installation starts until the shell has read this entire block.
{
    main "$@"
    exit 0
}
