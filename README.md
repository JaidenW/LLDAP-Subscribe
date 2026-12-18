# LLDAP-Subscribe

Self-hosted membership management for **LLDAP**, with **Stripe billing** and optional **Discord integration**.

Members can sign in, manage their profile and subscription, and link Discord. Administrators manage access, import existing members, and customize branding.

<img width="1026" height="1063" alt="image" src="https://github.com/user-attachments/assets/e97e6444-6442-413a-8fbb-caa3fbee60ed" />


## Quick start

Install the website and companion Discord bot from [Docker Hub](https://hub.docker.com/r/watlingj/lldap-subscribe) — no clone or build required. You need Docker Compose, a running **LLDAP** server, and a Discord application. Paid signup also needs Stripe and a verified Resend sender.

Save [compose.release.yaml](compose.release.yaml) and [.env.example](.env.example) in a new folder. Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell).

Before starting, fill in `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, at least one `LEGACY_*_ROLE_ID`, and a random `LLDAP_SUBSCRIBE_BOT_SECRET` of at least 32 characters. Set `APP_URL` to your public website address. [Discord setup →](docs/setup.md#5-bring-over-a-discord-community-optional)

Start **both containers** (named `lldap-subscribe` and `lldap-subscribe-bot`):

```sh
docker compose -f compose.release.yaml up -d
```

For website only, append `lldap-subscribe` to that command; Discord settings can stay blank. To build both containers from a checkout, use `docker compose up -d --build`.

<details>
<summary>Run directly with Docker instead</summary>

Save [.env.example](.env.example) as `.env`, fill in the Discord settings above, then run both commands in that folder (works in Bash and PowerShell):

```sh
docker run -d --name lldap-subscribe --restart unless-stopped --env-file .env -e LLDAP_SUBSCRIBE_SETUP_PASSWORD=admin123 -p 127.0.0.1:3000:3000 -v lldap-subscribe-data:/app/data watlingj/lldap-subscribe:latest
docker run -d --name lldap-subscribe-bot --restart unless-stopped --env-file .env watlingj/lldap-subscribe-bot:latest
```

This command sets the initial setup password to **`admin123`**; replace it with your own before running. Open **Administration** and use that password, then follow **Configure** below. To apply `.env` changes, stop and remove the container, then rerun the command above. The named data volume is preserved.

</details>

Open the address configured in `APP_URL` (**http://localhost:3000** for local setup). The port is bound to localhost; route your public HTTPS address through a reverse proxy to port 3000. For a remote host without a proxy, use `ssh -L 3000:127.0.0.1:3000 user@your-server` for local setup.

## Configure

1. Open **Administration** in the footer. For Compose installs, retrieve the initial setup password:

   ```sh
   docker compose -f compose.release.yaml exec lldap-subscribe cat /app/data/setup-password
   ```

2. Enter the LLDAP web/API URL, native LDAP URL, base DN, admin group, and directory administrator credentials. **Test connection**, then **Confirm administrator**. Lock the panel and sign in with your directory account.
3. In **Directory**, select the subscriber and lifetime groups. Use **Sync Users & Groups** to import existing members.
4. For paid signup, set `APP_URL` to your public HTTPS origin and fill in `RESEND_API_KEY` and `SIGNUP_EMAIL_FROM` in `.env`. Recreate the container with the start command above and proxy all paths, including `/api`, to port 3000.
5. In **Billing**, enter Stripe keys, prices, and the webhook signing secret. Disable **Direct Pay Mode**. Point the webhook to `https://your-domain/api/stripe/webhook` with these events:

   ```text
   checkout.session.completed
   checkout.session.expired
   invoice.paid
   invoice.payment_failed
   customer.subscription.updated
   customer.subscription.deleted
   ```

Test a full signup with Stripe test keys before switching to matching live keys and a live webhook secret. [Full setup guide →](docs/setup.md)

<img width="1026" height="1063" alt="image" src="https://github.com/user-attachments/assets/f9dfe14d-9187-4c74-8879-b3a517a67402" />


## Integrations and features

- **Discord:** in **Administration → Discord**, enable integration, save the bot and OAuth credentials, then **Test Bot & Roles** and choose channel-access roles separate from the eligibility roles. Register `/api/discord/callback` under your public origin as the OAuth2 redirect. [Full setup →](docs/setup.md#5-bring-over-a-discord-community-optional)
- **Free trial:** people who have never subscribed get a free trial on Monthly, Quarterly, or Annual (not Lifetime); it is advertised on Monthly only, and the other tiers include it quietly at checkout. Access starts immediately. Admins configure it in Admin → Stripe Settings → Pricing & Subscription Tiers: on/off (on by default), trial length in days (1–90, default 2), and whether a card is required upfront (default) or only to renew — with no card upfront, the subscription cancels at trial end unless a card is added. With a card upfront, the first charge lands when the trial ends unless cancelled first. One trial per account; returning subscribers are charged normally. When off, the trial note is hidden and everyone is charged normally.
- **Member adjustments:** lifetime conversions, time credits, discounts, and Upgrade.Chat imports. [Details →](docs/setup.md#existing-upgradechat-payments)
- **Member apps:** enable Emby, Jellyfin, and Plex individually in **Administration → Member apps**. Set server links and use **Administration → Discord** for the invite/support link; enabled apps show mobile downloads and copyable setup details. Add a per-app API key/token (plus an optional internal server address for LAN scans) to show library stats: card order sets scan priority with fallback to the next app, scans run in the background, and **Estimate (fast)** sampled scanning is the default with **Exact** available. The homepage and member portal show the winning source's approximate size (≈) and title count, without naming the app.
- **Branding:** navigation logo, banner, tagline, favicon, Discord link previews, and a full colour scheme in **Administration → Branding**. Presets and a single accent colour picker (with hex input) compute the rest of the scheme — background, surfaces, text, muted text and borders — from that accent, and the current palette below is directly editable: click any of its ten swatches or type a hex value to override that colour (changing the accent recomputes the whole scheme). It has a live preview and a reset to the default purple theme; saved colours apply across the homepage, member portal and administration. The landing hero is one combined upload there: a PNG/JPEG/WebP image (up to 5 MB) or an MP4/WebM video (up to 25 MB, plays muted on a loop); clearing it restores the default video.

<img width="1026" height="1063" alt="image" src="https://github.com/user-attachments/assets/601b8356-3a0e-4940-9c25-30bbda649436" />


## Maintenance

Back up `.env`, the `lldap-subscribe-data` volume, and LLDAP before updating. Run one web instance per volume. **`docker compose down -v` deletes the data volume.**

For Compose installs, replace `compose.release.yaml` with the file from the new release before pulling (image tags are pinned):

```sh
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

For direct Docker installs, pull both `watlingj/lldap-subscribe:latest` and `watlingj/lldap-subscribe-bot:latest`, stop and remove their containers, then rerun both install commands. Keep the existing website data volume.

[Recovery, upgrades & troubleshooting](docs/setup.md#updates-and-backups) · [Development](docs/setup.md#run-from-source-with-nodejs) · [Release publishing](docs/releasing.md)

## License

[GPL-3.0-only](LICENSE), following the original LLDAP-Discord project. Uploaded branding and member photos remain in private storage and are excluded from releases.
