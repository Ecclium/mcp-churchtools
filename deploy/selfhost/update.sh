#!/usr/bin/env bash
# update.sh of the bundle for self-hosting (ADR 0082): changes to another
# published version, its images and the files of the bundle, on the host,
# when the operator calls it.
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
# It needs Docker with Compose and buildx, flock, curl, and gh for the check
# of the attestation. It fetches the bundle of the new version from its
# release and verifies that one file; the bundle names the digests of the
# images, so the check covers them too. gh gets the attestation as a file,
# since it asks for an account when it fetches one itself. Without a passed
# check nothing changes, and no option skips it. It runs nothing it fetched
# except through Compose, in the containers of the bundle; a new update.sh
# runs with the next call.
#
# Files of the bundle that differ are shown and replaced only after a yes in
# the terminal. Of the files of the operator it writes only the digests in
# .env. The backup in backup/<time>/ holds .env, the files of the bundle,
# config/ and both volumes of state, never the volumes of keys. A way back
# does not touch config/: the containers mount it read-only, so no version
# changed it, and a kill switch set meanwhile must stay.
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
readonly releases=https://github.com/Ecclium/mcp-churchtools/releases/download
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

# --- Bundle -----------------------------------------------------------------

# The folder of a fetched bundle, and the one with the files to change to.
work=''
source=''
# The files to replace. rebuild says that the containers must be made anew:
# they keep a replaced file they mount, and networks may differ.
files=()
rebuild=''

bundle_files() { (cd -- "$1" && find . -type f | sed 's|^\./||' | sort); }

# Fetches and verifies the bundle of the target version.
fetch_bundle() {
  local name="ecclium-selfhost-$target_version" file tool
  for tool in curl gh; do
    command -v "$tool" >/dev/null || fail "$tool fehlt. Es wurde nichts geändert."
  done
  work=$(mktemp -d ./.update.XXXXXX)
  for file in "$name.tar.gz" "$name.attestation.json"; do
    curl --fail --silent --show-error --location --proto '=https' \
      --max-time 300 --max-filesize 10000000 --output "$work/$file" \
      "$releases/v$target_version/$file" ||
      fail "$file liess sich nicht vom Release laden. Es wurde nichts geändert."
  done
  gh attestation verify "$work/$name.tar.gz" \
    --bundle "$work/$name.attestation.json" \
    --repo "$repository" --signer-workflow "$workflow" \
    --source-ref "$source_ref" >/dev/null ||
    fail "Die Herkunft von $name.tar.gz ist nicht belegt. Es wurde nichts geändert."

  source=$work/bundle
  mkdir "$source"
  tar -xzf "$work/$name.tar.gz" -C "$source" &&
    [[ -f $source/docker-compose.yml && -f $source/update.sh &&
      -z $(find "$source" ! -type f ! -type d) ]] ||
    fail "$name.tar.gz ist kein Bundle für das Self-Hosting. Es wurde nichts geändert."
  while IFS= read -r file; do
    case $file in
      .env | server.env | runner.env | egress/targets.conf | *[!A-Za-z0-9._/-]* | \
        backup/* | config/* | image/* | init-state/* | secrets/*)
        fail "$name.tar.gz enthält «$file», das nicht zum Bundle gehört. Es wurde nichts geändert."
        ;;
    esac
  done < <(bundle_files "$source")
  # The draft of a release leaves the digests empty.
  [[ $(sed -n 's/^VERSION=//p' "$source/images.env") == "$target_version" &&
    $(digest_of SERVER_DIGEST "$source/images.env") == "$target_server" &&
    $(digest_of RUNNER_DIGEST "$source/images.env") == "$target_runner" ]] ||
    fail "$name.tar.gz nennt andere Images als die Registry. Es wurde nichts geändert."
}

# Fetches what the target version needs and is not here yet. The digests are
# verified: they come from the bundle, or from .env, where an earlier change
# wrote them.
fetch_images() {
  local images image
  images=$(SERVER_DIGEST=$target_server RUNNER_DIGEST=$target_runner COMPOSE_PROFILES=tls \
    docker compose --project-directory . --file "$source/docker-compose.yml" \
    config --images server runner egress caddy) ||
    fail 'Docker Compose liest die neue docker-compose.yml nicht. Es wurde nichts geändert.'
  [[ $images == *"$server_image@$target_server"* && $images == *"$runner_image@$target_runner"* ]] ||
    fail 'Die neue docker-compose.yml nimmt die Images nicht aus .env. Es wurde nichts geändert.'
  tools_image=$(grep -E '(^|/)caddy:' <<<"$images") ||
    fail 'Die neue docker-compose.yml nennt kein Image von Caddy. Es wurde nichts geändert.'
  for image in $images; do
    docker image inspect "$image" >/dev/null 2>&1 ||
      docker pull --quiet "$image" >/dev/null ||
      fail "$image liess sich nicht laden. Es wurde nichts geändert."
  done
}

# Shows the files of the bundle that change and asks. images.env differs in
# every version and is nothing to decide on.
confirm_files() {
  local file answer=''
  while IFS= read -r file; do
    if [[ $file == images.env ]]; then
      files+=("$file")
    elif ! diff -- "$file" "$source/$file" >/dev/null 2>&1; then
      files+=("$file")
      [[ -n $rebuild ]] || say 'Diese Dateien des Bundles ändern sich:'
      rebuild=yes
      if [[ -e $file ]]; then
        diff -u -- "$file" "$source/$file" || true
      else
        say "Neu: $file"
      fi
    fi
  done < <(bundle_files "$source")
  [[ -n $rebuild ]] || return 0
  say 'Was Sie selbst an diesen Dateien geändert haben, geht verloren. Die bisherigen Dateien liegen danach in der Sicherung.'
  [[ -t 0 ]] ||
    fail 'Geänderte Dateien des Bundles brauchen Ihre Bestätigung im Terminal. Es wurde nichts geändert.'
  read -r -p 'Dateien ersetzen und wechseln? [j/N] ' answer || true
  [[ $answer =~ ^[jJ]a?$ ]] || fail 'Abgebrochen. Es wurde nichts geändert.'
}

# Puts a file of a folder in the place of the one here. mv, so that a
# running update.sh keeps the file it reads.
put_file() {
  local mode=644
  if [[ $2 == update.sh ]]; then mode=755; fi
  mkdir -p -- "$(dirname -- "$2")" && cp -- "$1/$2" "$2.new" &&
    chmod "$mode" "$2.new" && mv -- "$2.new" "$2"
}
save_files() {
  local file
  mkdir "$backup/bundle"
  while IFS= read -r file; do
    if [[ -e $file ]]; then
      mkdir -p -- "$(dirname -- "$backup/bundle/$file")"
      cp -p -- "$file" "$backup/bundle/$file"
    fi
  done < <(bundle_files "$source")
}
replace_files() {
  local file
  for file in ${files[@]+"${files[@]}"}; do put_file "$source" "$file"; done
}
restore_files() {
  local file
  for file in ${files[@]+"${files[@]}"}; do
    if [[ -e $backup/bundle/$file ]]; then
      put_file "$backup/bundle" "$file" || return 1
    else
      rm -f -- "$file" || return 1
    fi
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

# Removes the containers and networks and keeps the volumes.
remove_containers() { COMPOSE_PROFILES=tls docker compose down </dev/null; }

# Starts server and runner and judges them. Caddy and Squid keep running
# unless files of the bundle changed; then all that ran starts again.
services=(server runner)
start_services() {
  docker compose up --detach --no-build --pull never --wait \
    --wait-timeout 300 "${services[@]}" </dev/null &&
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
  [[ -z $work ]] || rm -rf -- "$work"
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
    # Before the files: Compose needs the ones it made the containers from.
    [[ -z $rebuild ]] || remove_containers
    restore_files && cp -p "$backup/env" .env.new && mv .env.new .env ||
      stuck '.env und die Dateien des Bundles liessen sich nicht zurücksetzen.'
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

# Changes to the target version, with the state of a former backup when an
# argument names one.
change_to() {
  local service running
  server_volume=$(state_volume server) && runner_volume=$(state_volume runner) ||
    fail 'Server und Runner haben noch keinen Container. Starten Sie das Bundle zuerst.'

  if [[ -n $rebuild ]]; then
    running=$(COMPOSE_PROFILES=tls docker compose ps --services) ||
      fail 'Docker Compose nennt die laufenden Dienste nicht. Es wurde nichts geändert.'
    for service in $running; do
      [[ $service == server || $service == runner ]] || services+=("$service")
    done
  fi

  mkdir -p backup
  backup="backup/$(date -u +%Y-%m-%dT%H%M%SZ)"
  mkdir "$backup"
  say 'Runner und Server halten an. Ein begonnener Schreibvorgang bekommt bis zu fünf Minuten.'
  under_way=stopped
  stop_services
  pack "$PWD/config" "$backup/config.tar"
  save_state "$backup"
  save_files
  # Last, so that a backup with this file is complete.
  cp -p .env "$backup/env"
  say "Gesichert in $backup/."

  under_way=switched
  if [[ -n $rebuild ]]; then
    remove_containers
  fi
  replace_files
  if [[ -n $1 ]]; then
    restore_state "$1"
  fi
  write_digests "$target_server" "$target_runner" "$installed_server" "$installed_runner"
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
  # The folder, because every file in it may be replaced.
  exec 9<.
  flock -n 9 || fail 'Ein anderer Lauf von update.sh ist noch nicht fertig.'
fi

if [[ $mode == rollback ]]; then
  previous_server=$(digest_of SERVER_DIGEST_PREVIOUS .env)
  previous_runner=$(digest_of RUNNER_DIGEST_PREVIOUS .env)
  [[ -n $previous_server && -n $previous_runner ]] ||
    fail '.env nennt keine vorige Fassung.'
  # The newest complete backup of that version; the names sort by time.
  saved=''
  for folder in backup/*/; do
    [[ -f ${folder}env ]] || continue
    if [[ $(digest_of SERVER_DIGEST "${folder}env") == "$previous_server" &&
      $(digest_of RUNNER_DIGEST "${folder}env") == "$previous_runner" ]]; then
      saved=${folder%/}
    fi
  done
  [[ -n $saved ]] || fail 'In backup/ liegt keine Sicherung der vorigen Fassung.'
  source=$saved/bundle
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
  fetch_bundle
fi

fetch_images
target_version=$(installed_version "$server_image@$target_server") ||
  fail 'Das neue Image des Servers nennt keine gültige Version.'

say "Wechsel von $installed zu $target_version."
if [[ $mode == minor ]]; then
  say 'Eine neue Minor-Version kann die Konfiguration ändern. Lesen Sie im Changelog den Abschnitt «Handlungsbedarf für Betreiber».'
fi
confirm_files
change_to "${restore:+$saved}"
say "Es läuft $target_version. Zurück geht es mit ./update.sh --rollback."
show_doctor
