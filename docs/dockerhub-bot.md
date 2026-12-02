# LLDAP-Subscribe Discord Bot

Companion registration bot for [LLDAP-Subscribe](https://hub.docker.com/r/watlingj/lldap-subscribe).

Adds `/register` to your Discord server. Members with an existing eligibility role receive a private website registration link that expires after ten minutes.

## Recommended installation

The [main installation guide](https://github.com/JaidenW/LLDAP-Subscribe#quick-start) starts both the website and this bot with Docker Compose. Both images are available for Linux AMD64 and ARM64.

## Standalone container

Requires a running LLDAP-Subscribe website with a public HTTPS address, a Discord application installed with the `bot` and `applications.commands` scopes, and at least one existing eligibility role.

Create `discord.env` with your values:

```dotenv
APP_URL=https://members.example.org
DISCORD_BOT_TOKEN=your-bot-token
DISCORD_GUILD_ID=your-server-id
LEGACY_SUBSCRIBER_ROLE_ID=your-existing-subscriber-role-id
LEGACY_LIFETIME_ROLE_ID=
LLDAP_SUBSCRIBE_BOT_SECRET=your-random-shared-secret-at-least-32-characters-long
```

Set at least one `LEGACY_*_ROLE_ID`. Configure the **same shared secret, eligibility role IDs, and APP_URL** in the website container's environment. Recreate containers after changing environment variables.

```sh
docker run -d \
  --name lldap-subscribe-bot \
  --restart unless-stopped \
  --env-file discord.env \
  watlingj/lldap-subscribe-bot:0.1.5
```

No published ports or persistent volume are required.

## Website configuration

In **Administration → Discord**, enable integration and save the bot token, server ID, OAuth client ID, and OAuth client secret. Select **Test Bot & Roles** and choose channel-access roles separate from registration eligibility roles.

Register this OAuth2 redirect in your Discord application, using your own domain:

```text
https://members.example.org/api/discord/callback
```

For website-managed roles, grant the bot **Manage Roles** and place its role above every configured channel-access role. Legacy registration requires an LLDAP `discordid` string attribute writable by directory administrators.

## Verify and update

```sh
docker logs --tail 50 lldap-subscribe-bot
```

Test `/register` using an account with an eligibility role. If a new link is rejected immediately, check that both containers received the same shared secret.

With Compose, download the updated `compose.release.yaml` first so both pinned image versions advance, then run:

```sh
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

For standalone installations, pull the desired image tag and recreate the bot container using the same environment file. `latest` tracks the newest published build; use matching version tags for the website and bot.

## Links

- [Setup guide](https://github.com/JaidenW/LLDAP-Subscribe/blob/main/docs/setup.md)
- [Source code](https://github.com/JaidenW/LLDAP-Subscribe)
- [Report an issue](https://github.com/JaidenW/LLDAP-Subscribe/issues)
- [GPL-3.0-only license](https://github.com/JaidenW/LLDAP-Subscribe/blob/main/bot/LICENSE)
