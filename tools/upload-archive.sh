#! /usr/bin/env bash
#
# Uploads the files listed in plans/alpha-r2-manifest.txt from the backup of the
# old origin server to the R2 bucket that worker/index.ts serves them from. Each
# file's R2 key is its path relative to the backup directory.
#
# Usage: tools/upload-archive.sh --local|--remote [BACKUP_DIR] [MANIFEST]
#
#   --local   Writes to the local R2 simulation that `wrangler dev` uses
#             (.wrangler/state), for testing.
#   --remote  Writes to the production bucket.
#
# BACKUP_DIR defaults to ~/backup/sandstorm-alpha/www/sandstorm.io and MANIFEST
# to plans/alpha-r2-manifest.txt. The backup is only read.
#
# Uploading a key again overwrites it, so the script can be rerun after a
# failure.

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
MANIFEST=${3:-plans/alpha-r2-manifest.txt}

# Check every file first, so that a bad manifest fails before anything is uploaded.
missing=0
while IFS= read -r key; do
  if [ ! -f "$BACKUP/$key" ]; then
    echo "missing: $BACKUP/$key" >&2
    missing=1
  fi
done < "$MANIFEST"
[ $missing = 0 ] || exit 1

total=$(wc -l < "$MANIFEST")
n=0
while IFS= read -r key; do
  n=$((n + 1))
  case "$key" in
    *.spk) type=application/octet-stream ;;
    *.tar.xz) type=application/x-xz ;;
    *.jpg) type=image/jpeg ;;
    *.png) type=image/png ;;
    *)
      echo "no content type for: $key" >&2
      exit 1
      ;;
  esac
  echo "[$n/$total] $key"
  npx wrangler r2 object put "$BUCKET/$key" --file "$BACKUP/$key" \
    --content-type "$type" "$TARGET" < /dev/null > /dev/null
done < "$MANIFEST"

echo "Uploaded $total files to $BUCKET ($TARGET)."
