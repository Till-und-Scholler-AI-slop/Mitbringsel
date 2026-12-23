#!/usr/bin/env bash
# Checks the volume for recipe images and the off-site backup with the real
# production compose files, a local restic repository and throwaway passwords.
# Runs in CI (job "Deploy config"); by hand, from the repository root:
#
#   docker build -t ghcr.io/till-und-scholler-ai-slop/mitbringsel-backend:check backend
#   bash deploy/check-backup.sh check
#
# Everything it starts belongs to its own Compose project and is removed at
# the end. It publishes no ports and never touches another project.

set -euo pipefail
cd "$(dirname "$0")"

readonly PROJECT=tuolino-backup-check
readonly TOOLS=restic/restic:0.20.0
readonly BACKEND_USER=65532:65532

# These win over the values of .env.example.
export COMPOSE_PROJECT_NAME=$PROJECT
export IMAGE_TAG=${1:?usage: check-backup.sh <tag of the backend image>}
export TRAEFIK_NETWORK=$PROJECT-proxy
export BACKUP_DIR=dumps
export BACKUP_USER=1000:1000
export RESTIC_REPOSITORY=/restic-repo
export RESTIC_PASSWORD=check-only
export BACKUP_HEARTBEAT_URL=http://heartbeat:8080/ping
export DISK_HEARTBEAT_URL=http://heartbeat:8080/disk
# The computer running this may have less free space than a server needs.
export DISK_MIN_FREE_GIB=1

dc() {
  docker compose --progress quiet --env-file .env.example -f docker-compose.yml \
    -f docker-compose.production.yml -f docker-compose.check.yml "$@"
}
offsite() { dc run --rm -T backup-offsite "$@"; }
restic() { dc run --rm -T --entrypoint restic backup-offsite "$@"; }
# in_volume <volume> <user> <command>: a shell with the volume at /volume.
in_volume() {
  docker run --rm --network none --user "$2" -v "${PROJECT}_$1:/volume" --entrypoint sh "$TOOLS" -c "$3"
}
snapshots() { restic snapshots --tag "$1" --json | grep -o '"short_id"' | wc -l; }
last_ping() { dc exec -T heartbeat tail -n 1 /tmp/pings; }
# The last two on one line: the disk check comes before the backup.
last_run() { dc exec -T heartbeat tail -n 2 /tmp/pings | paste -sd ' '; }

step() { printf '\n[check] %s\n' "$*"; }
fail() { printf '[check] FAILED: %s\n' "$*" >&2; exit 1; }
expect() { [[ $2 == "$3" ]] || fail "$1: expected '$3', got '$2'"; }

cleanup() {
  dc down --volumes --remove-orphans --timeout 1 >/dev/null 2>&1 || true
  docker network rm "$TRAEFIK_NETWORK" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
docker network create "$TRAEFIK_NETWORK" >/dev/null

step "backup-offsite mounts the new volume first, then the backend starts"
dc up --no-start backup-offsite
in_volume restic-repo 0:0 "chown $BACKUP_USER /volume"
in_volume dumps 0:0 "chown $BACKUP_USER /volume"
offsite init
dc up --detach --wait --wait-timeout 90 db backend heartbeat
expect "owner of the volume" "$(in_volume recipe-images 0:0 'stat -c %u:%g /volume')" "$BACKEND_USER"

step "an empty volume is no failure"
dc run --rm -T backup now
offsite now
expect "heartbeat" "$(last_ping)" /ping
expect "dumps" "$(snapshots db-dump)" 1
expect "image snapshots" "$(snapshots recipe-images)" 1
free='[0-9]+ GiB free'
[[ $(last_run) =~ ^/disk\ /backups:\ $free,\ /data/images:\ $free\ .*\ /ping$ ]] \
  || fail "disk heartbeat: $(last_run)"

step "images are saved, .tmp files are not, snapshots older than 14 days go"
in_volume recipe-images "$BACKEND_USER" 'umask 022; echo picture >/volume/a-large.jpg; echo half >/volume/b-large.jpg.tmp'
old=$(date -u -d '20 days ago' '+%Y-%m-%d %H:%M:%S')
restic backup --quiet --tag db-dump --time "$old" /etc/hostname
restic backup --quiet --tag recipe-images --time "$old" /data/images
offsite now
expect "heartbeat" "$(last_ping)" /ping
for tag in db-dump recipe-images; do
  expect "old snapshots of $tag" "$(restic snapshots --tag "$tag" --json | grep -c "${old% *}" || true)" 0
done
expect "files in the snapshot" "$(restic ls latest --tag recipe-images | grep '^/data/images/')" /data/images/a-large.jpg

step "the backup container cannot change the images"
if dc run --rm -T --user "$BACKEND_USER" --entrypoint touch backup-offsite /data/images/x 2>/dev/null; then
  fail "backup-offsite could write to the volume"
fi

step "restore into an empty volume (docs/deployment.md)"
in_volume recipe-images "$BACKEND_USER" 'rm /volume/a-large.jpg /volume/b-large.jpg.tmp'
dc stop backend
# Only here: the local repository belongs to the backup user, S3 has no owner.
in_volume restic-repo "$BACKUP_USER" 'chmod -R a+rwX /volume'
dc run --rm -T --user "$BACKEND_USER" -v recipe-images:/restore --entrypoint restic \
  backup-offsite restore latest:/data/images --tag recipe-images --target /restore
expect "restored image" "$(in_volume recipe-images "$BACKEND_USER" 'cat /volume/a-large.jpg; stat -c %u:%a /volume/a-large.jpg')" \
  "$(printf 'picture\n65532:644')"
dump=$(restic ls latest --tag db-dump | grep '\.dump$')
# shellcheck disable=SC2016 # expanded by the shell in the db container
restic dump latest "$dump" --tag db-dump |
  dc exec -T db sh -c 'pg_restore --clean --if-exists --exit-on-error -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
dc up --detach --wait --wait-timeout 90 backend

step "images cannot be read: the dump is saved, the heartbeat reports a failure"
in_volume recipe-images "$BACKEND_USER" 'umask 077; echo secret >/volume/c-large.jpg'
before=$(restic snapshots --tag db-dump --latest 1 --json | grep -o '"short_id":"[^"]*"')
if offsite now; then fail "unreadable image went unnoticed"; fi
expect "heartbeat" "$(last_ping)" /ping/fail
[[ $(restic snapshots --tag db-dump --latest 1 --json | grep -o '"short_id":"[^"]*"') != "$before" ]] \
  || fail "the dump was not saved"
in_volume recipe-images "$BACKEND_USER" 'rm /volume/c-large.jpg'

# disk_alarm <name> <docker compose run options>: the disk heartbeat reports a
# failure, but the backup runs and its own heartbeat reports success.
disk_alarm() {
  step "$1: the disk heartbeat reports a failure, the backup still succeeds"
  dc run --rm -T "${@:2}" backup-offsite now
  [[ $(last_run) == "/disk/fail "*" /ping" ]] || fail "heartbeats: $(last_run)"
}
disk_alarm "too little space" -e DISK_MIN_FREE_GIB=1000000
disk_alarm "invalid limit" -e DISK_MIN_FREE_GIB=10GB
# A df that always fails, found first in PATH.
in_volume dumps "$BACKUP_USER" 'printf "#!/bin/sh\nexit 1\n" >/volume/df; chmod +x /volume/df'
disk_alarm "unreadable disk" -e PATH=/backups:/usr/bin:/bin

step "no dump: the images are saved, the heartbeat reports a failure"
in_volume dumps "$BACKUP_USER" 'find /volume -name "*.dump" -delete'
before=$(restic snapshots --tag recipe-images --latest 1 --json | grep -o '"short_id":"[^"]*"')
if offsite now; then fail "missing dump went unnoticed"; fi
expect "heartbeat" "$(last_ping)" /ping/fail
[[ $(restic snapshots --tag recipe-images --latest 1 --json | grep -o '"short_id":"[^"]*"') != "$before" ]] \
  || fail "the images were not saved"

step "all checks passed"
