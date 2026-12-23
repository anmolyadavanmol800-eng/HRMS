#!/usr/bin/env bash
set -euo pipefail
: "${MONGO_URI:?Set MONGO_URI in environment}"
ARCHIVE="${1:?Usage: restore.sh path/to/backup.archive.gz}"
echo "WARNING: this replaces matching collections in the target database."
read -r -p "Type RESTORE to continue: " CONFIRM
[[ "$CONFIRM" == "RESTORE" ]] || exit 1
mongorestore --uri="$MONGO_URI" --archive="$ARCHIVE" --gzip --drop
