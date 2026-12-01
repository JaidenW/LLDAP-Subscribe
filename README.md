# LLDAP-Subscribe

LLDAP-Subscribe is a self-hosted membership portal for an LLDAP-backed service. Existing members sign in with their directory credentials. New members choose a billing cycle, pay through Stripe, and then create their username and password. The account page handles profile changes, password changes, plan changes, and cancellation.

## Run the published container

After the first release is published, download `compose.release.yaml` and `.env.example` from the GitHub release. Save them in a new directory, then run the following.

```sh
cp .env.example .env
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

In PowerShell, use `Copy-Item .env.example .env`. Open **http://localhost:3000** and follow the administrator setup below. When using the downloaded Compose file, add `-f compose.release.yaml` to the Docker Compose commands throughout this guide.

The web image is `watlingj/lldap-subscribe:0.1.0`. The optional bot image is `watlingj/lldap-subscribe-bot:0.1.0`. Published images target Linux AMD64 and ARM64. Configure `APP_URL` with your public HTTPS address before enabling payments or Discord linking.

## 1. Start LLDAP-Subscribe locally

You need Docker with the Compose plugin and a running LLDAP server. Stripe and a verified Resend sender are needed when you enable paid signup. Discord is optional.

Download or clone this repository, open a terminal in the folder containing [compose.yaml](compose.yaml), and run the following commands.

```sh
cp .env.example .env
docker compose up -d --build
```

On PowerShell, use `Copy-Item .env.example .env` for the first command. Compose builds the image from this checkout, starts the web service, and creates a persistent volume for its data.

Open **http://localhost:3000** on the Docker host. The initial port binding is loopback-only. For a remote Linux host, run `ssh -L 3000:127.0.0.1:3000 user@your-server` on your computer and open the same address. To inspect startup output, run `docker compose logs --tail=50 lldap-subscribe`.

## 2. Unlock first-time setup

1. Open **Administration** in the footer. For a fresh installation, retrieve the generated password on the Docker host.

   ```sh
   docker compose exec lldap-subscribe cat /app/data/setup-password
   ```

2. Enter the setup password, then supply the LLDAP web URL, native LDAP URL, base DN and administrator group (normally `lldap_admin`). Enter one directory administrator username and password. LLDAP-Subscribe saves these credentials for directory management.
3. Select **Test connection**. Check the results for web sign-in, administrator group membership, and the native LDAP bind and base DN. The test reads the directory without saving settings or changing a password. Select **Confirm administrator** to verify web sign-in and group membership again, save the account and lock setup.
4. Select **Lock Panel** and sign back in with your directory credentials. Other directory administrators can use their own accounts. Fresh installations start with an empty member list and real-payment mode.

To provide your own initial password before first launch, set `LLDAP_SUBSCRIBE_SETUP_PASSWORD` in your private `.env`. Docker administrators can inspect container environment variables. For file-based provisioning, mount a read-only secret at e.g. `/run/secrets/lldap-subscribe_setup` and set `LLDAP_SUBSCRIBE_SETUP_PASSWORD_FILE` to that path. The file takes precedence. After confirmation you can remove the setting and recreate the container. The lock is stored in the data volume.

When upgrading an existing installation, back up both databases. Use the existing custom setup passcode or supply one via the environment for the first upgraded start. An installation that still has the historical public default receives a generated password. Existing membership records stay in place.

If all administrators lose access, run the following **on the Docker host**, choose **Use a host recovery password** and repeat the directory confirmation within ten minutes.

```sh
docker compose exec lldap-subscribe node server/recover.mjs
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
   docker compose --profile discord up -d --build
   ```

5. Test **Account settings → Link Discord** on a signed-in member, then test **/register** with an eligible Discord member. The command opens a ten-minute private link. The website checks Discord ownership, checks the guild role again and asks a new member for email, username and password. Existing directory members sign in normally. A website channel role alone cannot qualify someone for registration.
6. When the imported groups and legacy role IDs are correct, set `LEGACY_ROLE_SYNC=true` and recreate the web container. **Sync now** or the periodic job reconciles imported Discord IDs against eligible roles. The first successful match establishes role-based management. An imported manual grant without a matching eligible role stays in place. A failed Discord lookup leaves access in place. Website-managed conversions and members without legacy Discord IDs keep their own access rules.

To run the bot on another Docker host, copy the project and the bot's six environment settings from [compose.yaml](compose.yaml) to that host and run `docker compose --profile discord up -d --build discord-bot`. The bot uses outbound Discord connections and generates links to the public website.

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

- **Update:** Back up the data, update your checkout, and run `docker compose up -d --build` from the same project directory.
- **Back up:** The `lldap-subscribe-data` volume mounted at `/app/data` holds membership records, pending signups, settings, and credentials. Keep a private backup of this volume and `.env`, and back up LLDAP separately. Run one LLDAP-Subscribe instance per data volume.
- **Restart:** `docker compose restart lldap-subscribe` preserves member data. Members and admins will need to sign in again because sessions are held in memory. `docker compose down -v` deletes the data volume.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The admin passcode works, but the next screen asks you to sign in again. | Use the HTTPS site when `APP_URL` starts with `https://`. For local setup, use `APP_URL=http://localhost:3000` and recreate the container with `docker compose up -d`. |
| The directory test succeeds, but setting a password fails. | Check **LDAP password setup URL**, its port, and the bind account's permissions. Test a password change from a non-admin member profile. |
| Checkout is unavailable. | Check Direct Pay is off, Stripe keys and the signing secret belong to the same environment, and all three paid-signup variables in step 4 are set. |
| Payment succeeded, but the member closed the setup page. | Use **Already paid? Finish setup** with the checkout email. Check the Stripe webhook delivery and Resend delivery logs if the link doesn't arrive. |

<details>
<summary>Run from source with Node.js</summary>

Use Node.js 24, copy [.env.example](.env.example) to `.env`, and run the following from the project root.

```sh
npm ci
npm run build
NODE_ENV=production npm start
```

In PowerShell, set `$env:NODE_ENV = 'production'` and then run `npm start`. This path stores site data in `./data/`. Complete directory administrator setup before publishing the port. The Node server listens on all interfaces. For development, use `npm run dev`. Run `npm run lint` and `npm test` to check changes.

</details>

## License

Project source is licensed under [GPL-3.0-only](LICENSE), following the original LLDAP-Discord project. Uploaded site branding and member avatars are stored in the private data volume and are excluded from release packages.


Branding is editable in **Administration → Branding**. Choose text and an icon or upload a navigation logo. Set the banner logo and tagline independently. Favicon uploads accept ICO directly or convert a PNG, JPEG or WebP to a 64 × 64 PNG. Images are saved in the persistent site database.

Member photos load from LLDAP on account entry and when returning to the page. Profile uploads accept PNG, JPEG and WebP up to 5 MB and convert them to JPEG for LLDAP. Saving a photo requires the member’s current password. Other applications can read the same photo through LLDAP’s `jpegPhoto` attribute. [LLDAP avatar schema](https://github.com/lldap/lldap/blob/main/schema.graphql)


## Publish a release

The publisher defaults to **JaidenW/LLDAP-Subscribe**, **watlingj/lldap-subscribe**, and **watlingj/lldap-subscribe-bot**. It creates missing public repositories, checks a clean source snapshot, smoke-tests the web container, publishes versioned and `latest` images, then creates the GitHub release with source, checksums and a Compose file that pulls the published images. The first version is **0.1.0**.

Install **Node.js 24**, **Git**, **GitHub CLI**, and **Docker Desktop** (Linux containers) or Docker Engine with Compose and Buildx. Start Docker. Sign in with `gh auth login` using the JaidenW account, then run `npm ci` in this project. The Docker builder needs support for both target architectures.

Prepare a local package without uploading anything.

```sh
npm run release
```

Inspect the generated `.release/lldap-subscribe-0.1.0-*/source` directory, its `SHA256SUMS`, and the source archive. Preparation checks TypeScript, runs integration tests, builds the frontend and scans source and compiled output for known credential formats and values from local settings. Source snapshots contain selected files from this project. Runtime data, saved branding uploads, `.env`, database files, local history, dependencies and build output are excluded. The two public banner assets are included.

For publication, create a Docker Hub personal access token with **Read & Write** access and permission to create repositories. In PowerShell, enter it at a hidden prompt and publish.

```powershell
gh auth login
$releaseCredential = Read-Host 'Docker Hub access token' -AsSecureString
$env:DOCKERHUB_TOKEN = [System.Net.NetworkCredential]::new('', $releaseCredential).Password
$env:DOCKERHUB_USERNAME = 'watlingj'
try {
    node scripts/release.mjs --version 0.1.0 --publish
    if ($LASTEXITCODE -ne 0) { throw 'Publishing did not complete.' }
} finally {
    Remove-Item Env:DOCKERHUB_TOKEN -ErrorAction SilentlyContinue
}
```

The PowerShell wrapper `.\scripts\publish.ps1 -Version 0.1.0 -Publish` runs the same publisher. Authentication comes from GitHub CLI and the terminal environment. Tokens are passed to Docker login through standard input. Supply a new version for subsequent releases. An existing tag stops publication for that version. Failed publication can leave a repository, a source commit or an uploaded image in place. Review the reported stage before retrying.

Repository and image targets can be overridden with `--github owner/repository` and `--docker namespace/image`. `--platforms linux/amd64` selects a single architecture. Existing remote files and history are preserved. For an existing repository, the publisher scans the current checkout. Review any pre-existing history separately before making it public. [GitHub CLI repository creation](https://cli.github.com/manual/gh_repo_create), [Docker Hub repository creation](https://docs.docker.com/reference/api/hub/latest/operations/CreateRepository/), [Docker image publication](https://docs.docker.com/reference/cli/docker/buildx/build/)

### Upgrade an existing installation

Back up the website database and LLDAP before switching containers. The generic release uses the service name `lldap-subscribe` and volume `lldap-subscribe-data`. If your current installation has another data volume, set `LLDAP_SUBSCRIBE_VOLUME` in `.env` to that exact existing volume name before starting it. Stop the old web instance before attaching the new one to the same database.

The earlier `SLOTHFLIX_DATA_DIR`, `SLOTHFLIX_SETUP_PASSWORD`, `SLOTHFLIX_SETUP_PASSWORD_FILE` and `SLOTHFLIX_BOT_SECRET` environment variables remain accepted. Prefer `LLDAP_SUBSCRIBE_*` names for new deployments. Existing saved branding stays editable in administration. Internal session and Stripe metadata identifiers remain compatible with existing memberships.
