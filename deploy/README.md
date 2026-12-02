# Quipu on a server, reachable only from your devices

Quipu runs on a small rented server (until the Raspberry Pi arrives) and is reachable only through Tailscale.

## The locks

| Lock | What it does |
|---|---|
| Provider firewall, no inbound rules | Nothing from the internet reaches the server at all, on IPv4 or IPv6. |
| The server's own firewall (ufw) | Refuses everything coming in, except on the Tailscale interface. A second lock if the first is ever removed. |
| OpenSSH switched off | Logins only through Tailscale SSH, from your own signed-in devices. |
| No container publishes a public port | social-core listens on the server's loopback only; Matrix and the bridges have no published ports. |
| `tailscale serve` (never `funnel`) | Quipu is `https://quipu.<your-tailnet>.ts.net`, with a real certificate, visible only inside your tailnet. |

Tailscale itself needs no open port: it connects outward and finds your devices from there.
Outgoing traffic (WhatsApp, Instagram, image downloads, updates) is allowed.

## Your steps (about 15 minutes)

**1. Tailscale admin console** (login.tailscale.com):
- DNS page: turn on **MagicDNS** and **HTTPS Certificates**.
- Settings > Keys: **Generate auth key**: not reusable, not ephemeral, expires in 1 day. Copy it.

**2. Hetzner Cloud** (console.hetzner.cloud), or another provider with a firewall and ARM servers:
- Firewalls > Create firewall `quipu-closed`: **delete every inbound rule** (leave none). Outbound: allow all.
- Servers > Add server:
  - Location: Falkenstein, Nuremberg or Helsinki.
  - Image: **Ubuntu 24.04**.
  - Type: **CAX11** (Arm64, 2 vCPU, 4 GB, about €4 a month). Same kind of processor as the Raspberry Pi 5, so the later move is a straight copy.
  - Networking: keep public IPv4 and IPv6 (needed to reach WhatsApp; the firewall closes them to the outside).
  - Firewalls: tick `quipu-closed`.
  - SSH keys: none needed.
  - Cloud config: paste [cloud-init.yaml](cloud-init.yaml), with `TSKEY-PASTE-HERE` replaced by your key.
  - Name: `quipu`. Create.

**3. Back in Tailscale admin, Machines:** wait until `quipu` appears (2-5 minutes), then its menu > **Disable key expiry**.
Without this the server drops off your tailnet after 180 days.

Then tell Claude. The rest (copying your data across, starting it, pointing the apps at it) is Claude's part.

## Moving the data (Claude's part)

The PC stack stops for good first: one WhatsApp link must never run in two places.
Copied over Tailscale SSH into `/opt/quipu/deploy/`:
- `server/.env` > `.env` (secrets; never committed).
- Matrix database (`dev_matrix-db` volume) > `data/matrix/`.
- `server/dev/whatsapp/`, `server/dev/instagram/` > `data/whatsapp/`, `data/instagram/` (the bridges' logins, so no new QR scan).
- `quipu-server.sqlite` and `clips/` > `data/core/` (owned by uid 10001).

Then `docker compose up -d --build`, a check that WhatsApp is still connected and a message arrives, and the apps
rebuilt with `VITE_QUIPU_SERVER=https://quipu.<your-tailnet>.ts.net`.

## Day to day

- Logs: `docker compose logs -f core` (or `matrix`, `whatsapp`, `instagram`).
- Update Quipu: copy the new `server/` and run `docker compose up -d --build`.
- Ubuntu installs security updates by itself (unattended-upgrades).
- Locked out: the provider's web console or rescue system still reaches the server.
