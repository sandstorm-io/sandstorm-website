#! /usr/bin/env bash
#
# Uploads the files listed in plans/alpha-r2-manifest.txt from the backup of the
# old origin server to the R2 bucket that worker/index.ts serves them from. Each
# file's R2 key is its path relative to the backup directory.
#
# Usage: tools/upload-archive.sh --local|--remote [BACKUP_DIR] [MANIFEST]
#
#   --local   Writes to the local R2 simulation that `wrangler dev` uses
#             (.wrangler/state), for testing. Uses wrangler.
#   --remote  Writes to the production bucket with rclone, through the `r2:`
#             remote, capped at 2 MiB/s (override with BWLIMIT=...). The bucket
#             must already exist: `npx wrangler r2 bucket create
#             sandstorm-old-website`.
#
# BACKUP_DIR defaults to ~/backup/sandstorm-alpha/www/sandstorm.io and MANIFEST
# to plans/alpha-r2-manifest.txt. The backup is only read.
#
# Safe to rerun: wrangler overwrites keys, and rclone skips objects that were
# already uploaded with the same size and modification time.

set -euo pipefail

BUCKET=sandstorm-old-website

case "${1:-}" in
  --local | --remote) TARGET=$1 ;;
  *)
    echo "usage: $0 --local|--remote [BACKUP_DIR] [MANIFEST]" >&2
    exit 1
    ;;
esac

cd "$(dirname "$0")/.."
BACKUP=${2:-$HOME/backup/sandstorm-alpha/www/sandstorm.io}
MANIFEST=$(realpath "${3:-plans/alpha-r2-manifest.txt}")

# The content type for a key, or nothing if the manifest has a type we don't expect.
content_type() {
  case "$1" in
    *.spk) echo application/octet-stream ;;
    *.tar.xz) echo application/x-xz ;;
    *.jpg) echo image/jpeg ;;
    *.png) echo image/png ;;
  esac
}

# Check every file first, so that a bad manifest fails before anything is uploaded.
bad=0
while IFS= read -r key; do
  if [ ! -f "$BACKUP/$key" ]; then
    echo "missing: $BACKUP/$key" >&2
    bad=1
  elif [ -z "$(content_type "$key")" ]; then
    echo "no content type for: $key" >&2
    bad=1
  fi
done < "$MANIFEST"
[ $bad = 0 ] || exit 1

total=$(wc -l < "$MANIFEST")

if [ "$TARGET" = --local ]; then
  n=0
  while IFS= read -r key; do
    n=$((n + 1))
    echo "[$n/$total] $key"
    npx wrangler r2 object put "$BUCKET/$key" --file "$BACKUP/$key" \
      --content-type "$(content_type "$key")" --local < /dev/null > /dev/null
  done < "$MANIFEST"
  echo "Uploaded $total files to $BUCKET (local)."
  exit 0
fi

# --remote: one rclone pass per content type, smallest files first, so that the
# images work early. Each pass is capped separately, and they run one after the
# other, so the total never exceeds BWLIMIT.
BWLIMIT=${BWLIMIT:-2M}
LISTS=$(mktemp -d)
trap 'rm -rf "$LISTS"' EXIT

for ext in jpg png tar.xz spk; do
  list="$LISTS/$ext.txt"
  grep -F ".$ext" "$MANIFEST" | grep -E "\.${ext//./\\.}\$" > "$list" || true
  [ -s "$list" ] || continue
  echo "Uploading $(wc -l < "$list") .$ext files..."
  rclone copy "$BACKUP" "r2:$BUCKET" --files-from-raw "$list" --no-traverse \
    --header-upload "Content-Type: $(content_type "x.$ext")" \
    --bwlimit "$BWLIMIT" --transfers 4 --s3-chunk-size 64M \
    --progress --stats-one-line
done

echo "Uploaded $total files to $BUCKET. The bucket now has:"
rclone size "r2:$BUCKET"
echo "(Expected: $total objects.)"
