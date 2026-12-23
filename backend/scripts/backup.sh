#!/usr/bin/env bash
set -euo pipefail
: "${MONGO_URI:?Set MONGO_URI in environment}"
DEST="${1:-./backups}"
mkdir -p "$DEST"
STAMP=$(date +%Y%m%d-%H%M%S)
mongodump --uri="$MONGO_URI" --archive="$DEST/peopleflow-$STAMP.archive.gz" --gzip
echo "Backup created: $DEST/peopleflow-$STAMP.archive.gz"
