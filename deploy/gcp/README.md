# Hosting on a Google Cloud VM

The hosted demo runs on one Compute Engine VM in Singapore (`asia-southeast1`, close to the public Meta Earth testnet nodes):

- **App container:** web app + coordinator, built from the repo's `Dockerfile`. The coordinator database lives on the VM's disk at `/opt/humanloop/data`.
- **Caddy:** serves HTTPS on ports 80/443 and gets its certificate automatically. HTTPS is required: the browser only allows the signing keys' WebCrypto calls on secure pages.

| | |
|---|---|
| Project | `humanloop-harbor-2026` |
| VM | `humanloop`, e2-small, Ubuntu 24.04, zone `asia-southeast1-b` |
| Address | static `35.247.188.241` → `https://35-247-188-241.sslip.io` |
| Firewall | `allow-web` (tcp 80, 443; udp 443) on instances tagged `web`; `allow-ssh-iap`: SSH only through Google IAP (port 22 is closed to the internet) |
| Backups | daily snapshot schedule `humanloop-daily` on the boot disk, kept 14 days |

## One-time setup (already done)

```bash
P=humanloop-harbor-2026; R=asia-southeast1; Z=asia-southeast1-b
gcloud compute addresses create humanloop-ip --region $R --project $P
gcloud compute firewall-rules create allow-web --project $P --network default \
  --allow tcp:80,tcp:443,udp:443 --target-tags web --source-ranges 0.0.0.0/0
gcloud compute instances create humanloop --project $P --zone $Z --machine-type e2-small \
  --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud --boot-disk-size 20GB \
  --address <the reserved IP> --tags web \
  --metadata startup-script='#!/bin/bash
if ! command -v docker >/dev/null; then apt-get update && apt-get install -y docker.io docker-compose-v2 sqlite3 && systemctl enable --now docker; fi'
gcloud services enable iap.googleapis.com --project $P
gcloud compute firewall-rules create allow-ssh-iap --project $P --network default --allow tcp:22 --source-ranges 35.235.240.0/20
gcloud compute firewall-rules delete default-allow-ssh default-allow-rdp --project $P
deploy/gcp/deploy.sh env          # operator key + public address → /opt/humanloop/humanloop.env (mode 600)
```

## Deploy a new version

Commit first; only `HEAD` is shipped.

```bash
deploy/gcp/deploy.sh
```

## Operations

```bash
gcloud compute ssh humanloop --project humanloop-harbor-2026 --zone asia-southeast1-b --tunnel-through-iap
cd /opt/humanloop/src/deploy/gcp
sudo docker compose logs -f app          # coordinator log
sudo docker compose restart app
```

- **Move a database to the VM:** `deploy/gcp/deploy.sh import-db <file>`, then `deploy/gcp/deploy.sh`. The entry script keeps the old database as a timestamped backup.
- **Operator MEC:** the operator (deployer) wallet pays gas for payout rounds and relayed enrollments. Top it up from the faucet when it runs low.
- **Own domain:** point an A record at the static IP, set `HL_SITE_HOST=<domain>`, run `deploy.sh env` and `deploy.sh`. New campaigns then record the new address on chain; old ones keep theirs.
