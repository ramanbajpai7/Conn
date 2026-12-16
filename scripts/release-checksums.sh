#!/bin/sh
# SHA256SUMS for the installers in a dist directory.
set -eu
dir=${1:-dist}
cd "$dir"
found=0
set --
for f in conn-*.exe conn-*.deb conn-*.AppImage conn-*.dmg; do
  [ -f "$f" ] || continue
  found=1
  set -- "$@" "$f"
done
if [ "$found" -eq 0 ]; then
  echo "no release artifacts in $dir" >&2
  exit 1
fi
# Keep the last complete manifest until every installer has been hashed.
tmp=$(mktemp ./SHA256SUMS.XXXXXX)
trap 'rm -f "$tmp"' 0
trap 'exit 1' HUP INT TERM
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$@" > "$tmp"
else
  shasum -a 256 "$@" > "$tmp"
fi
mv -f "$tmp" SHA256SUMS
echo "wrote $dir/SHA256SUMS"
