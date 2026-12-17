# Setup and administration

[Back to README](../README.md) · [Release publishing](releasing.md)

For published images, use `docker compose -f compose.release.yaml` in place of `docker compose` below.

## 1. Start LLDAP-Subscribe locally

You need Docker with the Compose plugin and a running LLDAP server. Stripe and a verified Resend sender are needed when you enable paid signup. Compose starts the website and Discord bot by default. Configure the Discord variables in `.env` using step 5 before starting both. For website-only use, leave them blank and append `lldap-subscribe` to the start command.

Download or clone this repository, open a terminal in the folder containing [compose.yaml](../compose.yaml), and run the following commands.

```sh
cp .env.example .env
# Fill in the Discord settings in .env before starting both containers.
docker compose up -d --build
```

On PowerShell, use `Copy-Item .env.example .env` for the first command. Compose builds the image from this checkout, starts the website and bot services, and creates a persistent volume for its data.

Open **http://localhost:3000** on the Docker host. The initial port binding is loopback-only. For a remote Linux host, run `ssh -L 3000:127.0.0.1:3000 user@your-server` on your computer and open the same address. To inspect startup output, run `docker compose logs --tail=50 lldap-subscribe`.

## 2. Unlock first-time setup

1. Open **Administration** in the footer. For a fresh installation, retrieve the generated password on the Docker host.

   ```sh
   docker compose exec lldap-subscribe cat /app/data/setup-password
   ```

2. Enter the setup password, then supply the LLDAP web URL, native LDAP URL, base DN and administrator group (normally `lldap_admin`). Enter one directory administrator username and password. LLDAP-Subscribe saves these credentials for directory management.
3. Select **Test connection**. Check the results for web sign-in, administrator group membership, and the native LDAP bind and base DN. The test reads the directory without saving settings or changing a password. Select **Confirm administrator** to verify web sign-in and group membership again, save the account and lock setup.
4. Select **Lock Panel** and sign back in with your directory credentials. Other directory administrators can use their own accounts. Fresh installations start with an empty member list and real-payment mode.

To provide your own initial password before first launch, set `LLDAP_SUBSCRIBE_SETUP_PASSWORD` in your private `.env`, or add `-e LLDAP_SUBSCRIBE_SETUP_PASSWORD=admin123` to `docker run`. The direct Docker example uses `admin123`; replace it with your own password before running. A supplied password does not create a `setup-password` file and does not replace an already initialized password. Docker administrators can inspect container environment variables. For file-based provisioning, mount a read-only secret at e.g. `/run/secrets/lldap-subscribe_setup` and set `LLDAP_SUBSCRIBE_SETUP_PASSWORD_FILE` to that path. The file takes precedence. After confirmation you can remove the setting and recreate the container. The lock is stored in the data volume.

When upgrading an existing installation, back up both databases. Use the existing custom setup passcode or supply one via the environment for the first upgraded start. An installation that still has the historical public default receives a generated password. Existing membership records stay in place.

You can also set a custom recovery password in **Administration → Credentials** (8–256 characters). Once set, it replaces the setup default and any previous recovery password; only a hash is stored. Setting one clears outstanding host recovery tokens.

If all administrators lose access, run the following **on the Docker host**, choose **Use a host recovery password** and repeat the directory confirmation within ten minutes. This still works when a custom recovery password is set; re-run the command for a fresh one-use token.

```sh
docker compose exec [your-container-name] node server/recover.mjs
```

## 3. Connect your directory

Open **Administration → Directory**. Enter the addresses as the **LLDAP-Subscribe container** reaches them. For a directory on your LAN, use its LAN hostname or IP and its published ports. A Docker service name such as `lldap` works when both containers share a network.

| Setting | What to enter |
| --- | --- |
| **LDAP Server URL** | LLDAP's web/API address, for example `http://lldap:17170`. |
| **LDAP password setup URL** | The native LDAP endpoint, for example `ldap://lldap:3890`, or your configured LDAPS endpoint. Password setup uses this connection. |
| **Base DN** | Your directory's base DN, for example `dc=example,dc=org`. |
| **Admin Username / Password** | An LLDAP account permitted to create users, set passwords, and manage the membership groups. |
| **Service Login URL** | The public destination that members should open with **Open membership**. |

Select **Save LLDAP Settings**, then **Test Connection**. Use **Scan Groups** to select your subscriber and lifetime groups, and save again. If you're bringing over existing accounts, select **Sync Users & Groups**, check a known member in **Members**, then try that member's normal sign-in in a separate browser session. The preview shows new members, updates and conflicting identities. The import reads directory usernames, UUIDs, email, groups and the legacy `discordid` attribute. Existing members keep their passwords. Lifetime members without a Discord ID can sign in and retain access.

For website-only installations, leave Discord disabled.

## 4. Enable paid signup

1. Point your membership hostname to an HTTPS reverse proxy. If the proxy runs directly on the Docker host, forward **all paths** to `http://127.0.0.1:3000`, including `/api`. A containerized proxy can reach `lldap-subscribe:3000` on a shared Docker network.
2. Edit `.env`. Replace the example origin and sender below with your own. Resend delivers paid-account setup links. Configure password-reset email and the public password-reset URL separately in LLDAP. [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction)

   ```dotenv
   APP_URL=https://members.example.org
   RESEND_API_KEY=your-resend-api-key
   SIGNUP_EMAIL_FROM=members@example.org
   ```

3. Run `docker compose up -d` to apply the environment changes. Open the site through its public HTTPS address.
4. In Stripe's test environment, create a webhook destination for **events from your account** at `https://members.example.org/api/stripe/webhook`. Select the six events below and copy the endpoint signing secret (`whsec_…`). [Stripe webhook setup](https://docs.stripe.com/webhooks)

   ```text
   checkout.session.completed
   checkout.session.expired
   invoice.paid
   invoice.payment_failed
   customer.subscription.updated
   customer.subscription.deleted
   ```

5. In **Administration → Billing**, enter the matching Stripe test keys and webhook signing secret. Set the currency and the prices for monthly, quarterly, and annual membership. Turn off **Enable Direct Pay Mode**, select **Save Stripe Settings**, then **Test Stripe Connection**. Direct Pay simulates access for existing accounts. Public signup requires Stripe.
6. In a separate browser session, make a Stripe test purchase with an email you control. After checkout, choose a username and password. Confirm that you can sign in, see the correct plan, and change your password. For a separate recovery test, close the setup page after a second test payment and before choosing a username. Then choose **Already paid? Finish setup** on the landing page.
7. Cancel test subscriptions while the test credentials are still configured. When ready to accept payments, configure the same webhook events in Stripe's live environment and replace the test keys **and** signing secret in **Billing**.

## 5. Bring over a Discord community (optional)

1. Import the directory in step 3 and check known lifetime, subscriber and manually promoted accounts. Configure the existing LLDAP `discordid` custom user attribute as a string writable only by directory administrators. It must be available to the LLDAP-Subscribe bind account.
2. In the Discord developer portal, add **`https://members.example.org/api/discord/callback`** as an OAuth2 redirect using your own `APP_URL`. In **Administration → Discord**, enter the OAuth client ID and client secret, bot token and guild ID. Copy the exact redirect URL displayed there into your Discord application’s OAuth2 redirects. You can also supply credentials through `.env`. Invite the bot with the **bot** and **applications.commands** scopes and **Manage Roles**. Place its role above the channel-access roles it manages.
3. Set `LEGACY_SUBSCRIBER_ROLE_ID` and/or `LEGACY_LIFETIME_ROLE_ID` to the **existing eligibility roles**. Save the bot settings and select **Test Bot & Roles**. Use the **Subscriber role** and **Lifetime role** dropdowns to choose channel-access roles separate from the eligibility roles. Choose **Use subscriber role** if both ranks should share access. In **Administration → Discord**, enable synchronization and check the stored bot token, guild and channel roles. Values from the environment initialize new installations. Previously saved settings take precedence.
4. Set `LLDAP_SUBSCRIBE_BOT_SECRET` to a random private value shared by the bot and website (at least 32 characters). Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Stop the old subscription bot at cutover. Keep the Upgrade.Chat integration that supplies legacy roles running. Start the replacement.

   ```sh
   docker compose up -d --build
   ```

5. Test **Account settings → Link Discord** on a signed-in member, then test **/register** with an eligible Discord member. The command opens a ten-minute private link. The website checks Discord ownership, checks the guild role again and asks a new member for email, username and password. Existing directory members sign in normally. A website channel role alone cannot qualify someone for registration.
6. When the imported groups and legacy role IDs are correct, set `LEGACY_ROLE_SYNC=true` and recreate the web container. **Sync now** or the periodic job reconciles imported Discord IDs against eligible roles. The first successful match establishes role-based management. An imported manual grant without a matching eligible role stays in place. A failed Discord lookup leaves access in place. Website-managed conversions and members without legacy Discord IDs keep their own access rules.

To run the bot on another Docker host, copy the project and the bot's six environment settings from [compose.yaml](../compose.yaml) to that host and run `docker compose up -d --build discord-bot`. The bot uses outbound Discord connections and generates links to the public website.

### Existing Upgrade.Chat payments

Filter the merchant dashboard to recurring orders. In **Members → Membership adjustments & legacy billing → Import Upgrade.Chat recurring orders**, paste one `Discord ID,order ID` per line. Preview matches and confirm. Preserve Discord IDs as text when exporting. An unmatched record can match a later verified link. To mark a closed order, enter `Discord ID,ended`. Update records when merchant orders change. [Upgrade.Chat order filters and exports](https://docs.upgrade.chat/features/detailed-metrics)

Matched members see **Manage subscription at Upgrade.Chat** on their account. Website adjustments apply to LLDAP-Subscribe/Stripe billing. Handle an external cancellation in Upgrade.Chat, including before deleting a member who still pays there.

### Lifetime conversions, discounts and time credits

Select one or more members in the table, or choose **All lifetime members**. In **Membership adjustments**, choose the change, enter a reason, preview the per-member result and apply it.

- **Offer monthly** preserves lifetime access through the chosen UTC date. The member can accept monthly billing in Stripe Checkout. After the deadline the reconciliation job removes unpaid access and keeps the account available for sign-in. Stripe Checkout displays the actual first billing date. Offers accepted within two days of the deadline receive enough extra time to satisfy Checkout's minimum trial length.
- **Add time credit** extends local access or moves the next eligible Stripe billing date forward from the existing period end. Credits on pending lifetime conversions extend the conversion deadline.
- **Apply Stripe discount** applies a percentage to a supported existing subscription or saves it for the member's next Stripe checkout. Choose the next invoice, a duration in months, or recurring invoices. Stripe credentials are required.

The preview lists excluded accounts. A reviewed batch records each member's outcome. Retrying the same batch skips successful rows. Reasons and results appear in the audit trail.

## Updates and backups

- **Update:** Back up the data. For published images, download the new release's `compose.release.yaml`, then run `docker compose -f compose.release.yaml pull` and `docker compose -f compose.release.yaml up -d`. The Compose file pins both image versions. For source builds, update your checkout and run `docker compose up -d --build` from the same project directory.
- **Back up:** The `lldap-subscribe-data` volume mounted at `/app/data` holds membership records, pending signups, settings, and credentials. Keep a private backup of this volume and `.env`, and back up LLDAP separately. Run one LLDAP-Subscribe instance per data volume.
- **Restart:** `docker compose restart lldap-subscribe` preserves member data. Members and admins will need to sign in again because sessions are held in memory. `docker compose down -v` deletes the data volume.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The admin passcode works, but the next screen asks you to sign in again. | Use the HTTPS site when `APP_URL` starts with `https://`. For local setup, use `APP_URL=http://localhost:3000` and recreate the container with `docker compose up -d`. |
| The directory test succeeds, but setting a password fails. | Check **LDAP password setup URL**, its port, and the bind account's permissions. Test a password change from a non-admin member profile. |
| Checkout is unavailable. | Check Direct Pay is off, Stripe keys and the signing secret belong to the same environment, and all three paid-signup variables in step 4 are set. |
| Stripe keys disappear from the inputs after saving. | Secret fields are intentionally blanked in responses. **Configured · enter to replace** and the Stripe status badge indicate whether a key is saved. Leaving a secret field blank preserves its saved value. |
| Payment succeeded, but the member closed the setup page. | Use **Already paid? Finish setup** with the checkout email. Check the Stripe webhook delivery and Resend delivery logs if the link doesn't arrive. |
| `/register` asks for a new link immediately. | Confirm both containers have the same `LLDAP_SUBSCRIBE_BOT_SECRET`, recreate them after environment changes, and request a fresh ten-minute link. Check host clocks if the secret matches. |
| Discord authorization fails. | Start a fresh verification. Check the reported HTTP error: rejected client credentials require updating saved OAuth settings; rejected codes can be expired, reused, or tied to another callback URL. Register the exact redirect shown in administration. |
| Linking works, but unlinking fails. | OAuth linking does not prove the bot can remove roles. Check the saved bot token and server ID, grant **Manage Roles**, and move the bot above both configured channel-access roles. Use ordinary roles, separate from integration-managed and eligibility roles. Failed role removal keeps the account link in place. |

## Run from source with Node.js

Use Node.js 24, copy [.env.example](../.env.example) to `.env`, and run the following from the project root.

```sh
npm ci
npm run build
NODE_ENV=production npm start
```

In PowerShell, set `$env:NODE_ENV = 'production'` and then run `npm start`. This path stores site data in `./data/`. Complete directory administrator setup before publishing the port. The Node server listens on all interfaces. For development, use `npm run dev`. Run `npm run lint` and `npm test` to check changes.


## Member apps

Open **Administration → Member apps** and enable the services you use. Emby and Jellyfin require a server link; their servers must already accept your membership accounts. Plex uses its own account: enable it and supply a Discord invite or support link in **Administration → Discord** so members can request an invitation. A Plex web link is optional.

The **Discord invite or support link** is configured in **Administration → Discord**. It also adds a **Join our Discord** button beneath the homepage Membership tagline and works without enabling the bot. Existing saved invite links are retained.

Only enabled apps appear in **My account → Your apps**. Each card includes Android and iOS download links. The apps section sits below Membership and Account settings. Emby and Jellyfin show compact server and username rows; each copy button copies only that value. The password reminder appears once beneath the cards. All apps have matching launch buttons in the top-right corner, and Plex has a Discord invitation link in its divided footer. Plex members use their own Plex account after receiving an invitation. App links are available to signed-in members, and launch/invitation buttons require an active membership. Disabling an app hides its card while retaining its saved link. Apps start disabled on upgrades; the existing single-service button remains until apps are enabled.

### Library stats

Each app can report library size and title count. In **Administration → Member apps**, add that app's API key (Emby/Jellyfin) or token (Plex); credentials are write-only — saved values are never shown again. If the container should scan over your LAN instead of the public link, also set the optional **Internal server address**. Use **Test connection** to verify access, then **Refresh stats** to scan. Scans run in the background with progress shown in administration, and can be cancelled without losing the last good stats.

Card order is scan priority: use the left/right arrows to reorder (leftmost first). A scan stops at the first app that succeeds and falls back to the next on failure, so totals are never summed across apps. **Library scan** mode is **Estimate (fast)** by default, which samples the library and shows an approximate size (≈); choose **Exact** to count every item. Auto-refresh can be Never, Daily, Weekly, or Monthly (Monthly by default). Once a scan completes, the homepage and member portal show the winning source's approximate size and title count as **Library**, without naming the app.

Compose uses the short container names `lldap-subscribe` and `lldap-subscribe-bot`. Apply updates from the same deployment folder with the existing environment file and data volume so Compose can recreate the current services under their new names.

## Branding and member photos

Branding is editable in **Administration → Branding**, across three tabs: **Identity & logos**, **Colours**, and **Sharing**. Unsaved edits survive tab switches; a floating save bar appears when there are changes, with **Save** and **Revert changes**.

On **Identity & logos**, the live preview at the top is click-to-edit: site name, banner text, and tagline edit in place, logos click to replace, and **Edit background** sets the landing hero — one combined upload accepting a PNG/JPEG/WebP image (up to 5 MB) or an MP4/WebM video (up to 25 MB, plays muted on a loop); clearing it restores the default video. Specifying a logo image overrides the text; removing it returns to text. Favicon uploads accept ICO directly or convert a PNG, JPEG or WebP to a 64 × 64 PNG. Images are saved in the persistent site database.

On **Colours**, pick one of the presets or edit the current ten-colour palette directly: click a swatch to open the colour picker, or type a hex value. Changing the accent recomputes the rest of the scheme; other colours override individually. Saved colours apply across the homepage, member portal, and administration, and can be reset to the default purple theme.

On **Sharing**, set the Discord/link-preview embed title and description in the click-to-edit preview; blank fields follow the site name. Shared links include the favicon, a contained logo, and a website button, and the embed accent bar follows your branding colour. Discord caches previews; try sharing a new query string after saving, such as `?preview=2`.

Member photos load from LLDAP on account entry and when returning to the page. Profile uploads accept PNG, JPEG and WebP up to 5 MB and convert them to JPEG for LLDAP. Saving a photo requires the member’s current password. Other applications can read the same photo through LLDAP’s `jpegPhoto` attribute. [LLDAP avatar schema](https://github.com/lldap/lldap/blob/main/schema.graphql)

## Upgrade an existing installation

Back up the website database and LLDAP before switching containers. The generic release uses the service name `lldap-subscribe` and volume `lldap-subscribe-data`. If your current installation has another data volume, set `LLDAP_SUBSCRIBE_VOLUME` in `.env` to that exact existing volume name before starting it. Stop the old web instance before attaching the new one to the same database.

Renaming is a soft migration, so existing installations need no manual changes. The earlier `SLOTHFLIX_DATA_DIR`, `SLOTHFLIX_SETUP_PASSWORD`, `SLOTHFLIX_SETUP_PASSWORD_FILE` and `SLOTHFLIX_BOT_SECRET` environment variables remain accepted as fallbacks; prefer the `LLDAP_SUBSCRIBE_*` names for new deployments, and rename them in `.env` whenever convenient (the Discord bot container only receives `LLDAP_SUBSCRIBE_BOT_SECRET` from Compose, so that one must use the new name there). Session and checkout cookies are now written as `lldap_subscribe_*`; cookies under the old name are still read and are cleared on the next sign-in, so nobody is logged out by the upgrade. Stripe prices, billing-portal configurations and subscription adjustment markers created under the old identifiers are recognised and reused, while anything new is created with generic names, so existing memberships keep working. Existing saved branding stays editable in administration.
