#!/usr/bin/env bash
# Bring a backup back, on this server or on a new one (install.sh first).
#   sudo ./restore.sh                                 choose a copy from Cloudflare R2
#   sudo ./restore.sh backups/gracelink-….sqlite      a copy that backup.sh made
#   sudo ./restore.sh gracelink-….glbackup            a copy you downloaded from Cloudflare
# The website keeps running until the copy is opened and checked and you have typed RESTORE. The old database and
# the old .env are kept in backups/. If GraceLink does not start with the copy, everything is put back.
set -euo pipefail
file="${1:-}"
[[ -z "$file" || "$file" != -* ]] || { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
[[ -z "$file" ]] || file="$(realpath -e "$file")"
cd "$(dirname "$0")"
umask 077
[[ -f .env ]] || { echo "No .env yet: run ./install.sh <domain> first, then restore."; exit 1; }

run() { docker compose run --rm --no-deps "$@"; }
tool=(node --experimental-sqlite --disable-warning=ExperimentalWarning --import tsx apps/api/server/backup/restore.ts)
healthy() {
  for _ in $(seq 1 60); do
    [[ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || true)" == healthy ]] && return 0
    echo -n "."; sleep 2
  done
  return 1
}

# (stdin is for the questions in "fetch" only: every other step gets none)
run -T api "${tool[@]}" done < /dev/null
if [[ -n "$file" ]]; then
  echo "Reading $file..."
  run -T api sh -c 'umask 077; mkdir -p /data/restore; cat > /data/restore/upload' < "$file"
fi
tty=(); [[ -t 0 ]] || tty=(-T)
run "${tty[@]}" api "${tool[@]}" fetch

stamp="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p backups
key="$(run -T api sh -c 'cat /data/restore/encryption-key 2>/dev/null || true' < /dev/null)"
[[ -z "$key" || "$key" =~ ^[A-Za-z0-9+/]{43}=$ ]] || { echo "The copy holds no valid ENCRYPTION_KEY. Nothing was changed."; exit 1; }

put_back() {
  trap - EXIT
  echo; echo "Putting everything back as it was..."
  docker compose stop api || true
  run -T api "${tool[@]}" undo < /dev/null
  [[ ! -f "backups/before-restore-$stamp.env" ]] || cp "backups/before-restore-$stamp.env" .env
  docker compose up -d api
  if healthy; then echo " ok"; else echo; echo "GraceLink did not start again. Logs: docker compose logs --tail 60 api"; fi
  run -T api "${tool[@]}" done < /dev/null
  echo "Nothing was restored."
  exit 1
}
trap put_back EXIT

echo "Stopping GraceLink for a moment..."
docker compose stop api
run -T api "${tool[@]}" swap < /dev/null
if [[ -n "$key" ]]; then
  cp .env "backups/before-restore-$stamp.env"
  # written into the same file, so that its owner and permissions stay
  lines="$(grep -v '^ENCRYPTION_KEY=' .env || true)"
  printf '%s\nENCRYPTION_KEY=%s\n' "$lines" "$key" > .env
fi
echo -n "Starting with the copy"
docker compose up -d api
healthy || { echo; docker compose logs --tail 40 api; exit 1; }
echo " ok"
trap - EXIT

if run -T api test -f /data/restore/before.sqlite < /dev/null; then
  for part in "" -wal; do # the second one only when the old database was damaged
    run -T api test -f "/data/restore/before.sqlite$part" < /dev/null || continue
    docker compose cp "api:/data/restore/before.sqlite$part" "backups/before-restore-$stamp.sqlite$part"
    chmod 600 "backups/before-restore-$stamp.sqlite$part"
  done
  echo "The database from before is in $(pwd)/backups/before-restore-$stamp.sqlite"
  [[ -z "$key" ]] || echo "Its ENCRYPTION_KEY is in $(pwd)/backups/before-restore-$stamp.env. Keep the two together."
fi
run -T api "${tool[@]}" done < /dev/null
echo
echo "Restored. Everybody has to sign in to the admin panel again."
echo "The website shows the restored content in about a minute."
