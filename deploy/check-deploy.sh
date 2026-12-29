#!/usr/bin/env bash
# Tries deploy.sh, above all its rollback and its check of the free disk space.
# Runs in CI (job "Deploy config"); by hand, in a few seconds:
#
#   bash deploy/check-deploy.sh
#
# Every case runs in its own throwaway container without network, all at the
# same time. Docker itself is a stub in there: no image is pulled, no service
# started, and nothing outside the container can be reached. The disks are in
# memory; their size is only a limit, they take up a few KiB.

set -euo pipefail

readonly TOKEN=check-only-token

# --- Inside the container ----------------------------------------------------

fail() { printf 'FAILED: %s\n' "$*"; exit 1; }
expect() { [[ $2 == "$3" ]] || fail "$1: expected '$3', got '$2'"; }

# Stands in for docker. FAILS lists the calls that fail as <command>:<tag>,
# with the tag that .env names at that moment, for example "up:new".
write_stub() {
  mkdir /stub
  cat >/stub/docker <<'EOF'
#!/usr/bin/env bash
command=$1
[[ $1 != compose ]] || command=$2
call=$command:$(sed -n 's/^IMAGE_TAG=//p' .env)
case $command in login | pull | up | image) echo "$call" >>/calls ;; esac
# Without --wait, Docker does not notice containers that never get healthy.
[[ $command != up || $* == *" --wait "* ]] || exit 0
[[ " $FAILS " != *" $call "* ]] || exit 1

case $command in
  info) echo /docker ;;
  # Like the real one, it stores the token in the Docker config.
  login) cat >"${DOCKER_CONFIG:-$HOME/.docker}/config.json" ;;
  # All services would include the database and restart it.
  pull) [[ $* == *" backend web" ]] || exit 1 ;;
  # Without the label it would remove images of other projects.
  image) [[ $* == *"--filter label="* ]] || exit 1 ;;
esac
EOF
  chmod +x /stub/docker
  export PATH=/stub:$PATH
}

# write_version <directory> <version>: its compose files. Each version has an
# override file the other one lacks, so a leftover shows up.
write_version() {
  mkdir -p "$1"
  echo "$2" >"$1/docker-compose.yml"
  echo "$2" >"$1/docker-compose.$2.yml"
}
write_env() { printf 'DOMAIN=example.org\nIMAGE_TAG=%s\nSECRET=a&b/c\n' "$2" >"$1/.env"; }

# The directory on the server before the deploy in /deploy, and what it must
# look like afterwards in /expected/<state>.
write_directories() {
  write_version /deploy old
  write_env /deploy old
  write_version /deploy/previous older
  write_version /deploy/incoming new
  cp /deploy.sh /deploy/incoming/

  mkdir /expected
  cp -R /deploy /expected/unchanged

  cp -R /deploy /expected/rolled-back
  rm -r /expected/rolled-back/previous
  write_version /expected/rolled-back/previous old

  write_version /expected/deployed new
  write_env /expected/deployed new
  write_version /expected/deployed/previous old
}

# run_case <exit code> <state> <calls> <message>...
run_case() {
  local code=0 message
  write_stub
  write_directories
  mkdir -p ~/.docker
  touch /calls
  cd /deploy
  # The same call as in .github/workflows/deploy.yml.
  bash incoming/deploy.sh new somebody <<<"$TOKEN" >/output 2>&1 || code=$?
  cat /output

  expect "exit code" "$code" "$1"
  diff -r "/expected/$2" /deploy || fail "the directory is not '$2'"
  expect "calls of docker" "$(paste -sd ' ' /calls)" "$3"
  for message in "${@:4}"; do
    grep -qF -- "$message" /output || fail "no message '$message'"
  done
  if grep -rqF "$TOKEN" /output /deploy /tmp ~; then fail "the token was left behind"; fi
}

if [[ ${1:-} == --inside ]]; then
  [[ -f /.dockerenv ]] || fail "--inside is only for the container"
  run_case "${@:2}"
  exit
fi

# --- Outside -----------------------------------------------------------------

cd "$(dirname "$0")"

# The image of the database has all the tools, and check-backup.sh needs it
# anyway.
image=$(docker compose --env-file .env.example -f docker-compose.yml config --images db)
docker image inspect "$image" >/dev/null 2>&1 || docker pull --quiet "$image" >/dev/null
readonly image

# Just above and just below the 2 GiB that deploy.sh asks for.
readonly ENOUGH=2049m
readonly TOO_LITTLE=2047m

# try <name> <size of the deploy disk> <size of Docker's disk, empty: there is
# none> <failing calls> <arguments of run_case>
try() {
  local output disks=(--tmpfs "/deploy:size=$2")
  [[ -z $3 ]] || disks+=(--tmpfs "/docker:size=$3")
  if output=$(docker run --rm --network none "${disks[@]}" --env FAILS="$4" \
    --volume "$PWD/deploy.sh:/deploy.sh:ro" --volume "$PWD/check-deploy.sh:/check-deploy.sh:ro" \
    --entrypoint bash "$image" /check-deploy.sh --inside "${@:5}" 2>&1); then
    printf '[check] ok: %s\n' "$1"
  else
    printf '[check] FAILED: %s\n%s\n\n' "$1" "$output"
    return 1
  fi
}

pids=()
start() { try "$@" & pids+=($!); }

start "enough space" $ENOUGH $ENOUGH "" \
  0 deployed "login:old pull:new up:new image:new" "deployed new"
start "too little space on the disk of the directory" $TOO_LITTLE $ENOUGH "" \
  1 unchanged "" "MiB free on the disk of /deploy,"
start "too little space on Docker's disk" $ENOUGH $TOO_LITTLE "" \
  1 unchanged "" "MiB free on the disk of /docker,"
start "Docker does not name its directory" $ENOUGH $ENOUGH "info:old" \
  0 deployed "login:old pull:new up:new image:new" "WARNING: cannot read the free disk space of the Docker directory"
start "free space of Docker's directory unreadable" $ENOUGH "" "" \
  0 deployed "login:old pull:new up:new image:new" "WARNING: cannot read the free disk space of /docker"
start "ps fails after a healthy start" $ENOUGH $ENOUGH "ps:new" \
  0 deployed "login:old pull:new up:new image:new" "WARNING: cannot list the containers" "deployed new"
start "the cleanup fails after a healthy start" $ENOUGH $ENOUGH "image:new" \
  0 deployed "login:old pull:new up:new image:new" "WARNING: cannot remove the old images" "deployed new"
start "pull fails" $ENOUGH $ENOUGH "pull:new" \
  1 rolled-back "login:old pull:new up:old" "rolled back to old"
start "up fails" $ENOUGH $ENOUGH "up:new" \
  1 rolled-back "login:old pull:new up:new up:old" "rolled back to old"
start "up fails, then ps" $ENOUGH $ENOUGH "up:new ps:new" \
  1 rolled-back "login:old pull:new up:new up:old" "rolled back to old"
start "up fails, then logs" $ENOUGH $ENOUGH "up:new logs:new" \
  1 rolled-back "login:old pull:new up:new up:old" "rolled back to old"
start "up fails, for the previous version too" $ENOUGH $ENOUGH "up:new up:old" \
  1 rolled-back "login:old pull:new up:new up:old" "rollback to old failed as well"

failed=0
for pid in "${pids[@]}"; do
  wait "$pid" || failed=$((failed + 1))
done
((failed == 0)) || { printf '[check] %s of %s cases failed\n' "$failed" "${#pids[@]}"; exit 1; }
printf '[check] all %s cases passed\n' "${#pids[@]}"
