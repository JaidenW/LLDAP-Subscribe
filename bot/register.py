import hashlib
import hmac
import os
import time

import discord
from discord import app_commands

guild = discord.Object(id=int(os.environ["DISCORD_GUILD_ID"]))
eligible = {int(value) for key in ("LEGACY_SUBSCRIBER_ROLE_ID", "LEGACY_LIFETIME_ROLE_ID")
            if (value := os.getenv(key))}
# The pre-rename environment variable is still accepted as a fallback; see
# server/legacyNames.mjs for the migration this mirrors.
secret = (
    os.getenv("LLDAP_SUBSCRIBE_BOT_SECRET")
    or next(
        (value for name, value in sorted(os.environ.items())
         if name.endswith("_BOT_SECRET") and value),
        "",
    )
).encode()
origin = os.environ["APP_URL"].rstrip("/")
if not eligible or len(secret) < 32:
    raise ValueError("Configure legacy roles and a private bot secret of at least 32 characters.")

class RegistrationBot(discord.Client):
    async def setup_hook(self):
        await commands.sync(guild=guild)

client = RegistrationBot(intents=discord.Intents.default())
commands = app_commands.CommandTree(client)

@commands.command(name="register", description="Set up your membership account", guild=guild)
async def register(interaction: discord.Interaction):
    member = interaction.user
    if interaction.guild_id != guild.id or not isinstance(member, discord.Member) or not eligible.intersection(role.id for role in member.roles):
        await interaction.response.send_message("An eligible membership role is required.", ephemeral=True)
        return
    message = f"{member.id}.{int(time.time()) + 600}"
    mac = hmac.new(secret, message.encode(), hashlib.sha256).hexdigest()
    view = discord.ui.View(timeout=600)
    view.add_item(discord.ui.Button(label="Continue on the website", url=f"{origin}/api/discord/register?ticket={message}.{mac}"))
    await interaction.response.send_message("Verify your Discord account to continue. This link expires in ten minutes.", view=view, ephemeral=True)

client.run(os.environ["DISCORD_BOT_TOKEN"])
