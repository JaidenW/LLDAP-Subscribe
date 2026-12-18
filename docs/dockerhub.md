# LLDAP-Subscribe

Self-hosted membership management for **LLDAP**, with **Stripe billing** and **Discord integration**.

Members manage their profile, password, subscription, and Discord account. Administrators manage access, import existing members, and customize branding.

The standard Docker Compose installation starts **both the website and companion Discord bot**, named `lldap-subscribe` and `lldap-subscribe-bot`. The bot provides `/register` for members with an existing eligibility role.

## Quick start

Requires Docker Compose, a running LLDAP server, and a Discord application. Paid signup also requires Stripe and a verified Resend sender.

1. Save [compose.release.yaml](https://github.com/JaidenW/LLDAP-Subscribe/blob/main/compose.release.yaml) and [.env.example](https://github.com/JaidenW/LLDAP-Subscribe/blob/main/.env.example) in a new folder.
2. Copy `.env.example` to `.env`, then fill in your values:

   ```dotenv
   APP_URL=https://members.example.org
   LLDAP_SUBSCRIBE_SETUP_PASSWORD=admin123
   DISCORD_BOT_TOKEN=your-bot-token
   DISCORD_GUILD_ID=your-server-id
   DISCORD_CLIENT_ID=your-application-id
   DISCORD_CLIENT_SECRET=your-oauth-client-secret
   LEGACY_SUBSCRIBER_ROLE_ID=your-existing-eligibility-role-id
   LEGACY_LIFETIME_ROLE_ID=
   LLDAP_SUBSCRIBE_BOT_SECRET=your-random-shared-secret-at-least-32-characters-long
   ```

3. Start both containers:

   ```sh
   docker compose -f compose.release.yaml up -d
   ```

Route your public HTTPS address through a reverse proxy to port **3000**, including `/api`. Open the website, select **Administration**, and unlock setup with the password you configured (`admin123` in the example). This setting applies only before the data volume has initialized a setup password.

Connect your directory, test the connection, and confirm your administrator. Use your LLDAP administrator credentials for subsequent logins.

For website-only use, leave Discord settings blank and run `docker compose -f compose.release.yaml up -d lldap-subscribe`.

## Discord setup

Install your Discord application with the `bot` and `applications.commands` scopes and **Manage Roles**. Place its role above the channel-access roles it manages.

In **Administration → Discord**, enable integration, save your bot and OAuth credentials, and select **Test Bot & Roles**. Choose channel-access roles separate from the existing eligibility roles used for `/register`.

Register this OAuth2 redirect in your Discord application:

```text
https://members.example.org/api/discord/callback
```

Use your own domain. Set at least one `LEGACY_*_ROLE_ID` and use the same shared secret for both containers. Legacy registration requires an LLDAP `discordid` string attribute writable by directory administrators.

## Branding

**Administration → Branding** has three tabs: **Identity & logos** (click-to-edit live preview, logos, favicon, and a combined hero image/video upload), **Colours** (presets plus an editable ten-colour palette with a built-in picker), and **Sharing** (Discord/link-preview embed title and description, edited in a realistic preview). Shared links use your favicon and a contained site logo, plus a website button, and the embed accent follows your branding colour.

## Member apps

In **Administration → Member apps**, enable Emby, Jellyfin, and Plex independently. Set Emby/Jellyfin server links, then configure the invite/support link under **Administration → Discord** for Plex invitations and the homepage Discord button. An optional Plex web link is also available. App cards below Membership and Account settings include Android/iOS downloads, compact Emby/Jellyfin server and username fields with individual copy buttons, and launch buttons in the top-right corner. Only enabled apps appear on member profiles; configure your media servers to accept the appropriate accounts separately.

Add a per-app API key/token (plus an optional internal server address for LAN scans) to show library stats. Card order sets scan priority with fallback, background scans default to a fast sampled **Estimate** (≈ size) with **Exact** available, and the homepage and member portal show the winning source's approximate size and title count.

## Paid signup

Set `RESEND_API_KEY` and `SIGNUP_EMAIL_FROM` in `.env`. Configure Stripe keys, prices, and webhooks in **Administration → Billing**, and disable **Direct Pay Mode**. Recreate containers after changing `.env`.

New subscribers get a free trial on Monthly, Quarterly, or Annual (not Lifetime), advertised on Monthly only. In Admin → Stripe Settings → Pricing & Subscription Tiers, admins can turn the trial off (on by default), set its length to 1–90 days (2 by default), and choose whether a card is required upfront (the default) or only to renew — with no card upfront, the subscription cancels at trial end unless a card is added. A custom recovery password can be set in **Administration → Credentials**.

[Full setup guide](https://github.com/JaidenW/LLDAP-Subscribe/blob/main/docs/setup.md)

## Storage and updates

Back up `.env`, the `lldap-subscribe-data` volume, and LLDAP before updating. Run one web instance per data volume.

Download the updated `compose.release.yaml` for the release you want before running these commands; the file pins both image versions.

```sh
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

The named volume persists website data at `/app/data`. The bot needs no published ports or persistent volume. **`docker compose down -v` deletes the website data volume.**

## Links

- [Source code](https://github.com/JaidenW/LLDAP-Subscribe)
- [Companion bot image](https://hub.docker.com/r/watlingj/lldap-subscribe-bot)
- [Report an issue](https://github.com/JaidenW/LLDAP-Subscribe/issues)
- [GPL-3.0-only license](https://github.com/JaidenW/LLDAP-Subscribe/blob/main/LICENSE)
