#!/usr/bin/env bash
# Sauvegarde quotidienne du site LSPD (lancée par /etc/cron.d/lspd-backup, voir README « Sauvegardes »).
# Archive /var/backups/lspd/lspd-AAAAMMJJ-HHMM.tar.zst : base SQLite (copie à chaud cohérente, vérifiée) + images.
# TOTP_ENC_KEY (.env) n'y est volontairement pas : à conserver à part.
set -euo pipefail
umask 077

CONTAINER=lspd-site
APP_DIR=/opt/lspd
DEST=/var/backups/lspd
KEEP_DAYS=14
TMP_IN_CONTAINER=/tmp/sauvegarde.db

WORK=$(mktemp -d)
cleanup() {
  rm -rf "$WORK"
  docker exec "$CONTAINER" rm -f "$TMP_IN_CONTAINER" "$TMP_IN_CONTAINER-wal" "$TMP_IN_CONTAINER-shm" >/dev/null 2>&1 || true
}
trap cleanup EXIT
mkdir -p "$DEST"

# API de sauvegarde SQLite (cohérente même pendant des écritures), copie rendue autonome (un seul fichier,
# sans -wal ni -shm), puis contrôle d'intégrité.
docker exec "$CONTAINER" node -e '
  const Database = require("better-sqlite3");
  const [src, dest] = [process.env.DB_FILE, process.argv[1]];
  const db = new Database(src, { readonly: true, fileMustExist: true });
  db.backup(dest).then(() => {
    db.close();
    const copy = new Database(dest);
    copy.pragma("journal_mode = DELETE");
    const result = copy.pragma("integrity_check", { simple: true });
    copy.close();
    if (result !== "ok") throw new Error(`integrity_check : ${result}`);
  }).catch((e) => { console.error(e.message); process.exit(1); });
' "$TMP_IN_CONTAINER"
docker exec "$CONTAINER" cat "$TMP_IN_CONTAINER" > "$WORK/lspd.db"
cp -a "$APP_DIR/data/uploads" "$WORK/uploads"

FILE="$DEST/lspd-$(date +%Y%m%d-%H%M).tar.zst"
tar -C "$WORK" --zstd -cf "$FILE.tmp" lspd.db uploads
mv "$FILE.tmp" "$FILE"
find "$DEST" -name 'lspd-*.tar.zst' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) OK $FILE ($(du -h "$FILE" | cut -f1))"
