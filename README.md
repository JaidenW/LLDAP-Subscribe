# LLDAP-Subscribe

Self-hosted membership management for **LLDAP**, with **Stripe billing** and optional **Discord integration**.

Members can sign in, manage their profile and subscription, and link Discord. Administrators manage access, import existing members, and customize branding.

> **Screenshot spot — Membership page:** show the landing page and plan options.
<!-- Replace the line above with: ![Membership page](docs/screenshots/membership.png) -->

## Quick start

Requires **Docker Compose** and a running **LLDAP** server. Paid signup also needs Stripe and a verified Resend sender.

Download `compose.release.yaml` and `.env.example` from a [published release](https://github.com/JaidenW/LLDAP-Subscribe/releases), then run in that folder:

```sh
cp .env.example .env
docker compose -f compose.release.yaml up -d
```

On PowerShell, use `Copy-Item .env.example .env`. To build from a checkout instead, use `docker compose up -d --build`.

Open **http://localhost:3000** on the Docker host. The port is bound to localhost; for a remote host, use `ssh -L 3000:127.0.0.1:3000 user@your-server`.

## Configure

1. Open **Administration** in the footer. Retrieve the initial setup password:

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

> **Screenshot spot — Administration:** show the member list with sample data.
<!-- Replace the line above with: ![Administration](docs/screenshots/administration.png) -->

## Optional features

- **Discord:** account linking, role sync, and `/register` for eligible legacy members. [Setup →](docs/setup.md#5-bring-over-a-discord-community-optional)
- **Member adjustments:** lifetime conversions, time credits, discounts, and Upgrade.Chat imports. [Details →](docs/setup.md#existing-upgradechat-payments)
- **Branding:** navigation logo, banner, tagline, and favicon in **Administration → Branding**.

> **Screenshot spot — Member account:** show profile settings and subscription controls.
<!-- Replace the line above with: ![Member account](docs/screenshots/account.png) -->

## Maintenance

For published images:

```sh
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

Back up `.env`, the `lldap-subscribe-data` volume, and LLDAP before updating. Run one web instance per volume. **`docker compose down -v` deletes the data volume.**

[Recovery, upgrades & troubleshooting](docs/setup.md#updates-and-backups) · [Development](docs/setup.md#run-from-source-with-nodejs) · [Release publishing](docs/releasing.md)

## License

[GPL-3.0-only](LICENSE), following the original LLDAP-Discord project. Uploaded branding and member photos remain in private storage and are excluded from releases.
