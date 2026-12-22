#!/usr/bin/env bash
# update.sh of the bundle for self-hosting (ADR 0082): changes the published
# images of server and runner, on the host, when the operator calls it.
#
#   ./update.sh                    the newest patch of the installed minor
#   ./update.sh --minor <0.2>      the newest patch of a newer minor
#   ./update.sh --check            only says whether there is a newer patch
#   ./update.sh --rollback [--restore-state]
#                                  back to the version before the last change
#
# Exit codes: 0 done or nothing to do, 10 --check found a newer version,
# 1 an error before anything changed, 20 the new version did not start and
# the one before runs again, 21 that failed too and the services need a
# look, 64 wrong call.
#
# It needs Docker with Compose and buildx, flock, and gh for the check of the
# attestations. Without a passed check nothing changes, and no option skips
# it. It runs nothing it fetched except through Compose, in the containers
# of the bundle.
#
# Of the files of the operator it writes only the digests in .env. The
# backup in backup/<time>/ holds .env, config/ and both volumes of state,
# never the volumes of keys. A way back does not touch config/: the
# containers mount it read-only, so no version changed it, and a kill switch
# set meanwhile must stay.
# In A && B || fail, fail also follows a failing B on purpose: it exits.
# shellcheck disable=SC2015
set -euo pipefail
umask 077
# Compose would take these before the ones in .env.
unset SERVER_DIGEST RUNNER_DIGEST
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

readonly server_image=ghcr.io/ecclium/mcp-churchtools-server
readonly runner_image=ghcr.io/ecclium/mcp-churchtools-runner
# Spelled as in the certificate; gh compares upper and lower case (ADR 0040).
readonly repository=Ecclium/mcp-churchtools
readonly workflow=Ecclium/mcp-churchtools/.github/workflows/release.yml
readonly source_ref=refs/heads/main
readonly number='(0|[1-9][0-9]*)'

say() { printf '%s\n' "$*"; }
fail() {
  printf 'Fehler: %s\n' "$*" >&2
  exit 1
}
usage() {
  say 'Aufruf: ./update.sh [--check | --minor <Version> | --rollback [--restore-state]]' >&2
  exit 64
}

# --- .env -------------------------------------------------------------------

# The digest a file like .env gives a name, or nothing.
digest_of() {
  local value
  value=$(sed -n "s/^$1=//p" "$2")
  if [[ -n $value && ! $value =~ ^sha256:[0-9a-f]{64}$ ]]; then
    fail "$1 in $2 ist kein Digest der Form sha256:… oder steht mehrmals da."
  fi
  printf '%s' "$value"
}

# Replaces the four digests where they stand, adds the missing ones at the
# end and leaves every other line as it is.
write_digests() {
  cp -p .env .env.new
  awk -F= -v values="SERVER_DIGEST=$1 RUNNER_DIGEST=$2 SERVER_DIGEST_PREVIOUS=$3 RUNNER_DIGEST_PREVIOUS=$4" '
    BEGIN {
      count = split(values, lines, " ")
      for (i = 1; i <= count; i++) {
        name[i] = substr(lines[i], 1, index(lines[i], "=") - 1)
        line[name[i]] = lines[i]
      }
    }
    $1 in line { if (!done[$1]++) print line[$1]; next }
    { print }
    END { for (i = 1; i <= count; i++) if (!done[name[i]]) print line[name[i]] }
  ' .env >.env.new
  mv .env.new .env
}

# --- Versions ---------------------------------------------------------------

only_version() {
  [[ $1 =~ ^$number\.$number\.$number$ ]] || return 1
  printf '%s' "$1"
}

installed_version() {
  local label
  label=$(docker image inspect --format \
    '{{index .Config.Labels "org.opencontainers.image.version"}}' "$1") &&
    only_version "$label"
}

# The version in the label of an image in the registry. The digest covers
# the label, so an older image cannot pass for a newer one.
published_version() {
  local label
  label=$(docker buildx imagetools inspect "$1" --format '{{json .Image}}' |
    grep -oE '"org\.opencontainers\.image\.version": *"[^"]*"' | sort -u) || return 1
  label=${label#*:}
  label=${label//[\" ]/}
  only_version "$label"
}

published_digest() {
  local digest
  digest=$(docker buildx imagetools inspect "$1" --format '{{.Manifest.Digest}}') || return 1
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  printf '%s' "$digest"
}

# Whether the first version is newer than the second.
newer() {
  local a b c x y z
  IFS=. read -r a b c <<<"$1"
  IFS=. read -r x y z <<<"$2"
  if ((a != x)); then ((a > x)); elif ((b != y)); then ((b > y)); else ((c > z)); fi
}

# Sets target_server, target_runner and target_version to what the tag of a
# minor names now.
find_target() {
  local other
  target_server=$(published_digest "$server_image:$1") &&
    target_runner=$(published_digest "$runner_image:$1") ||
    fail "Die Registry nennt für $1 kein Image von Server und Runner. Besteht eine Verbindung zu ghcr.io, und gibt es diese Version?"
  target_version=$(published_version "$server_image@$target_server") &&
    other=$(published_version "$runner_image@$target_runner") ||
    fail 'Ein Image in der Registry nennt keine gültige Version.'
  [[ $target_version == "$other" ]] ||
    fail "Server ($target_version) und Runner ($other) haben in der Registry verschiedene Versionen. Vielleicht erscheint gerade eine neue; versuchen Sie es später noch einmal."
  [[ $target_version == "$1".* ]] ||
    fail "Der Tag $1 führt zu Version $target_version."
}

# --- Provenance -------------------------------------------------------------

verify() {
  local image
  command -v gh >/dev/null ||
    fail 'gh, das Werkzeug zur Prüfung der Herkunft, fehlt. Es wurde nichts geändert.'
  for image in "$@"; do
    gh attestation verify "oci://$image" --bundle-from-oci \
      --repo "$repository" --signer-workflow "$workflow" \
      --source-ref "$source_ref" >/dev/null ||
      fail "Die Herkunft von $image ist nicht belegt. Es wurde nichts geändert."
  done
}

# --- State ------------------------------------------------------------------

# The name of the volume a service has under /data.
state_volume() {
  local container volume
  container=$(docker compose ps --all --quiet "$1") || return 1
  [[ -n $container ]] || return 1
  volume=$(docker inspect --format \
    '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' \
    "${container%%$'\n'*}") || return 1
  [[ -n $volume ]] || return 1
  printf '%s' "$volume"
}

# Of the images in the bundle only the one of Caddy has tar and find; those
# of Ecclium and Squid do not.
in_tools() {
  docker run --rm --interactive --pull never --network none --read-only \
    --cap-drop ALL --security-opt no-new-privileges:true --user 0:0 "$@"
}
pack() {
  in_tools --cap-add DAC_READ_SEARCH --volume "$1:/v:ro" \
    --entrypoint tar "$tools_image" --numeric-owner -cf - -C /v . \
    </dev/null >"$2"
}
unpack() {
  in_tools --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER \
    --volume "$2:/v" --entrypoint sh "$tools_image" -c \
    'find /v -mindepth 1 -delete && tar --numeric-owner -xpf - -C /v' <"$1"
}

save_state() {
  pack "$server_volume" "$1/server-state.tar" &&
    pack "$runner_volume" "$1/runner-state.tar"
}
restore_state() {
  unpack "$1/server-state.tar" "$server_volume" &&
    unpack "$1/runner-state.tar" "$runner_volume"
}

# --- Change -----------------------------------------------------------------

stop_services() {
  # The runner first: it gets five minutes to end a write.
  docker compose stop runner && docker compose stop server
}

# Starts server and runner and judges them. Caddy and Squid keep running.
start_services() {
  docker compose up --detach --no-build --pull never --wait \
    --wait-timeout 300 server runner </dev/null &&
    docker compose run --rm -T cli config check --http </dev/null &&
    docker compose run --rm -T runner-cli config check --runner </dev/null
}

# What is under way: nothing, stopped (the services stand still) or
# switched (the new version may have written).
under_way=''
backup=''

on_exit() {
  local status=$?
  trap - EXIT
  # A lost connection or Ctrl-C must not stop the way back.
  trap '' HUP INT PIPE TERM
  set +e
  if [[ -z $under_way ]]; then
    rm -f .env.new
    exit "$status"
  fi
  say 'Der Wechsel ist gescheitert. Die vorige Fassung kommt zurück.'
  if [[ $under_way == switched ]]; then
    stop_services
    # Without the state of the failed version kept, its audit would be lost.
    mkdir "$backup/gescheitert" && save_state "$backup/gescheitert" ||
      stuck 'Der Zustand der gescheiterten Fassung liess sich nicht ablegen und wurde nicht überschrieben.'
    restore_state "$backup" ||
      stuck 'Der Zustand liess sich nicht zurückspielen.'
    cp -p "$backup/env" .env.new && mv .env.new .env ||
      stuck '.env liess sich nicht zurücksetzen.'
  fi
  start_services || stuck 'Die vorige Fassung startet nicht.'
  say 'Die vorige Fassung läuft wieder.'
  if [[ $under_way == switched ]]; then
    say "Zustand und Audit der gescheiterten Fassung liegen in $backup/gescheitert/."
  fi
  exit 20
}
stuck() {
  printf 'Fehler: %s Sehen Sie nach mit «docker compose ps» und «docker compose logs». Die Sicherung liegt in %s/.\n' \
    "$1" "$backup" >&2
  exit 21
}
trap on_exit EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Changes to the digests of server and runner, with the state of a former
# backup when a third argument names one.
change_to() {
  local images
  images=$(SERVER_DIGEST=$1 RUNNER_DIGEST=$2 docker compose config --images server runner) ||
    fail 'Docker Compose liest docker-compose.yml nicht. Es wurde nichts geändert.'
  [[ $images == *"$server_image@$1"* && $images == *"$runner_image@$2"* ]] ||
    fail 'docker-compose.yml nimmt die Images nicht aus .env. Ersetzen Sie die Datei durch die aktuelle Fassung des Bundles.'
  # Without the profile tls the image of Caddy may not be here yet.
  tools_image=$(COMPOSE_PROFILES=tls docker compose config --images caddy | grep -E '(^|/)caddy:') ||
    fail 'docker-compose.yml nennt kein Image von Caddy. Es wurde nichts geändert.'
  docker image inspect "$tools_image" >/dev/null 2>&1 ||
    docker pull --quiet "$tools_image" >/dev/null ||
    fail "$tools_image liess sich nicht laden. Es wurde nichts geändert."
  server_volume=$(state_volume server) && runner_volume=$(state_volume runner) ||
    fail 'Server und Runner haben noch keinen Container. Starten Sie das Bundle zuerst.'

  mkdir -p backup
  backup="backup/$(date -u +%Y-%m-%dT%H%M%SZ)"
  mkdir "$backup"
  say 'Runner und Server halten an. Ein begonnener Schreibvorgang bekommt bis zu fünf Minuten.'
  under_way=stopped
  stop_services
  pack "$PWD/config" "$backup/config.tar"
  save_state "$backup"
  # Last, so that a backup with this file is complete.
  cp -p .env "$backup/env"
  say "Gesichert in $backup/."

  under_way=switched
  if [[ -n ${3:-} ]]; then
    restore_state "$3"
  fi
  write_digests "$1" "$2" "$installed_server" "$installed_runner"
  start_services
  under_way=''
}

show_doctor() {
  say 'ecclium doctor (ein Befund ändert nichts am Wechsel):'
  docker compose run --rm -T cli doctor --http </dev/null || true
  docker compose run --rm -T runner-cli doctor --runner </dev/null || true
}

# --- Call -------------------------------------------------------------------

mode='patch'
minor=''
restore=''
while (($# > 0)); do
  case $1 in
    --check | --rollback)
      [[ $mode == patch ]] || usage
      mode=${1#--}
      ;;
    --minor)
      [[ $mode == patch && ${2:-} =~ ^$number\.$number$ ]] || usage
      mode=minor
      minor=$2
      shift
      ;;
    --restore-state) restore=yes ;;
    *) usage ;;
  esac
  shift
done
[[ -z $restore || $mode == rollback ]] || usage

command -v docker >/dev/null || fail 'docker fehlt.'
[[ -f .env && -f docker-compose.yml ]] ||
  fail 'update.sh muss im Ordner der Installation liegen, neben .env und docker-compose.yml.'
installed_server=$(digest_of SERVER_DIGEST .env)
installed_runner=$(digest_of RUNNER_DIGEST .env)
[[ -n $installed_server && -n $installed_runner ]] ||
  fail 'Dieses Bundle läuft mit selbst gebauten Images: SERVER_DIGEST und RUNNER_DIGEST in .env sind leer. update.sh wechselt nur zwischen veröffentlichten Images.'
installed=$(installed_version "$server_image@$installed_server") ||
  fail 'Das installierte Image des Servers fehlt auf diesem Rechner oder nennt keine gültige Version.'

if [[ $mode != check ]]; then
  command -v flock >/dev/null || fail 'flock fehlt.'
  exec 9<docker-compose.yml
  flock -n 9 || fail 'Ein anderer Lauf von update.sh ist noch nicht fertig.'
fi

if [[ $mode == rollback ]]; then
  previous_server=$(digest_of SERVER_DIGEST_PREVIOUS .env)
  previous_runner=$(digest_of RUNNER_DIGEST_PREVIOUS .env)
  [[ -n $previous_server && -n $previous_runner ]] ||
    fail '.env nennt keine vorige Fassung.'
  state=''
  if [[ -n $restore ]]; then
    # The newest complete backup of that version; the names sort by time.
    for folder in backup/*/; do
      [[ -f ${folder}env ]] || continue
      if [[ $(digest_of SERVER_DIGEST "${folder}env") == "$previous_server" &&
        $(digest_of RUNNER_DIGEST "${folder}env") == "$previous_runner" ]]; then
        state=${folder%/}
      fi
    done
    [[ -n $state ]] || fail 'In backup/ liegt keine Sicherung der vorigen Fassung.'
  fi
  target_server=$previous_server
  target_runner=$previous_runner
else
  find_target "${minor:-${installed%.*}}"
  if ! newer "$target_version" "$installed"; then
    say "Installiert ist $installed, in der Registry steht $target_version. Es gibt nichts zu tun."
    exit 0
  fi
  if [[ $mode == check ]]; then
    say "Installiert ist $installed. Bereit steht $target_version; ihre Herkunft prüft erst der Wechsel mit ./update.sh."
    exit 10
  fi
  state=''
fi

images=("$server_image@$target_server" "$runner_image@$target_runner")
# A way back takes images that are still here without the registry.
if [[ $mode != rollback ]] || ! docker image inspect "${images[@]}" >/dev/null 2>&1; then
  verify "${images[@]}"
  for image in "${images[@]}"; do
    docker pull --quiet "$image" >/dev/null ||
      fail "$image liess sich nicht laden. Es wurde nichts geändert."
  done
fi
target_version=$(installed_version "$server_image@$target_server") ||
  fail 'Das neue Image des Servers nennt keine gültige Version.'

say "Wechsel von $installed zu $target_version."
if [[ $mode == minor ]]; then
  say 'Eine neue Minor-Version kann die Konfiguration ändern. Lesen Sie im Changelog den Abschnitt «Handlungsbedarf für Betreiber».'
fi
change_to "$target_server" "$target_runner" "$state"
say "Es läuft $target_version. Zurück geht es mit ./update.sh --rollback."
show_doctor
