#!/usr/bin/env bash
# Deploy HumanLoop to the Google Cloud VM. Run from the repo root (Git Bash or any POSIX shell with gcloud).
#
#   deploy/gcp/deploy.sh env               write the VM's settings file from scripts/.env (operator key) once
#   deploy/gcp/deploy.sh import-db <file>  copy a coordinator database to the VM; it is imported on the next start
#   deploy/gcp/deploy.sh                   ship the committed HEAD, rebuild and restart
#
# Override the target with HL_GCP_PROJECT, HL_GCP_ZONE, HL_GCP_VM and HL_SITE_HOST.
set -euo pipefail

PROJECT=${HL_GCP_PROJECT:-humanloop-harbor-2026}
ZONE=${HL_GCP_ZONE:-asia-southeast1-b}
VM=${HL_GCP_VM:-humanloop}
SITE_HOST=${HL_SITE_HOST:-35-247-188-241.sslip.io}
# SSH goes through Google IAP: port 22 is closed to the internet (firewall rule allow-ssh-iap).
G=(--project "$PROJECT" --zone "$ZONE" --tunnel-through-iap --quiet)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

remote() { gcloud compute ssh "$VM" "${G[@]}" --command "$1" </dev/null; }
upload() {
  local src=$1
  command -v cygpath >/dev/null && src=$(cygpath -m "$src")  # Windows gcloud needs a Windows path
  gcloud compute scp "${G[@]}" "$src" "$VM:$2"
}

case "${1:-ship}" in
  env)
    mnemonic=$(grep -E '^DEPLOYER_MNEMONIC=' scripts/.env | head -1 | cut -d= -f2- | tr -d '"\r')
    [ -n "$mnemonic" ] || { echo "DEPLOYER_MNEMONIC missing in scripts/.env" >&2; exit 1; }
    umask 077
    {
      echo "OPERATOR_MNEMONIC=$mnemonic"
      echo "PUBLIC_URL=https://$SITE_HOST"
      echo "SITE_HOST=$SITE_HOST"
    } > "$TMP/humanloop.env"
    upload "$TMP/humanloop.env" /tmp/humanloop.env
    remote "sudo mkdir -p /opt/humanloop/data && sudo install -m 600 -o root -g root /tmp/humanloop.env /opt/humanloop/humanloop.env && rm /tmp/humanloop.env"
    echo "settings written to /opt/humanloop/humanloop.env on $VM"
    ;;
  import-db)
    [ -f "${2:-}" ] || { echo "usage: deploy.sh import-db <coordinator.db>" >&2; exit 1; }
    upload "$2" /tmp/incoming.db
    remote "sudo mkdir -p /opt/humanloop/data && sudo mv /tmp/incoming.db /opt/humanloop/data/incoming.db"
    echo "uploaded; it is imported when the app next starts (run deploy.sh)"
    ;;
  ship)
    [ -z "$(git status --porcelain -- . ':!fly.toml')" ] || echo "note: uncommitted changes are not shipped (HEAD only)" >&2
    git archive --format=tar.gz -o "$TMP/src.tar.gz" HEAD
    upload "$TMP/src.tar.gz" /tmp/humanloop-src.tar.gz
    # One line: a multi-line --command can leave the Windows ssh client (plink) waiting after the work is done.
    remote "sudo rm -rf /opt/humanloop/src.new && sudo mkdir -p /opt/humanloop/src.new && sudo tar -xzf /tmp/humanloop-src.tar.gz -C /opt/humanloop/src.new && rm /tmp/humanloop-src.tar.gz && sudo rm -rf /opt/humanloop/src && sudo mv /opt/humanloop/src.new /opt/humanloop/src && cd /opt/humanloop/src/deploy/gcp && sudo env GIT_COMMIT=$(git rev-parse --short HEAD) docker compose build --progress=quiet app && sudo docker compose up -d --force-recreate && sudo docker image prune -f >/dev/null && sudo docker compose ps --format '{{.Name}} {{.Status}}'"
    echo "deployed $(git rev-parse --short HEAD) to https://$SITE_HOST"
    ;;
  *)
    echo "usage: deploy.sh [env | import-db <file> | ship]" >&2; exit 1 ;;
esac
