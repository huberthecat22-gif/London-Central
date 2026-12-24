// Administration (Owner only): which roles may use each function, which channels the bot posts to, and a health check.
const { StringSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, PermissionFlagsBits } = require("discord.js");

module.exports = function createAdmin(core, { runAccessSync }) {
  const { db, UserError, embed, button, row, show, truncate, FUNCTIONS, CHANNEL_LABELS, GREEN, BLUE, RED, GREY } = core;

  const homeView = () => ({
    embeds: [embed("⚙️ Administration", "Owner-only settings.\n\n**Access control** — choose which roles can use each management function.\n**Channels** — choose where announcements, training, recruitment and logs are posted.\n**Health check** — verify the bot's permissions, channels and database.")],
    components: [row(
      button("lc:adm:acc", "Access control", BLUE, "🔐"),
      button("lc:adm:chan", "Channels", BLUE, "📺"),
      button("lc:adm:health", "Health check", GREEN, "🩺"),
      button("lc:menu", "Back", GREY)
    )]
  });

  const mentionRoles = ids => (ids.length ? ids.map(id => `<@&${id}>`).join(" ") : "*none*");
  async function accessView(fn) {
    await core.loadConfig(true);
    if (!fn) {
      const lines = Object.entries(FUNCTIONS).map(([key, name]) => {
        const custom = core.customRoles(key);
        return `**${name}** — ${custom ? "custom: " : "default: "}${mentionRoles(core.rolesFor(key))}`;
      });
      const menu = new StringSelectMenuBuilder().setCustomId("lc:adm:accfn").setPlaceholder("Choose a function to configure…")
        .addOptions(Object.entries(FUNCTIONS).map(([value, label]) => ({ label, value })));
      return {
        embeds: [embed("🔐 Access control", lines.join("\n\n") + "\n\nThe **Owner** always has full access, and Discord **Administrators** can use every function except Administration.")],
        components: [row(menu), row(button("lc:adm:home", "Back", GREY))]
      };
    }
    const custom = core.customRoles(fn);
    const picker = new RoleSelectMenuBuilder().setCustomId("lc:adm:roles:" + fn).setPlaceholder("Select the roles that may use " + FUNCTIONS[fn] + "…").setMinValues(1).setMaxValues(25);
    return {
      embeds: [embed("🔐 " + FUNCTIONS[fn], `**Current roles** (${custom ? "custom" : "project defaults"}):\n${mentionRoles(core.rolesFor(fn))}\n\nSelecting roles below **replaces** this list. Changes also update who can manage this section on the website.`)],
      components: [row(picker), row(button("lc:adm:reset:" + fn, "Reset to defaults", RED, "↩️").setDisabled(!custom), button("lc:adm:acc", "Back", GREY))]
    };
  }

  async function channelsView(kind) {
    await core.loadConfig(true);
    if (!kind) {
      const lines = Object.entries(CHANNEL_LABELS).map(([key, name]) => {
        const id = core.channelId(key);
        return `**${name}** — ${id ? `<#${id}>` : "*not set*"}`;
      });
      const menu = new StringSelectMenuBuilder().setCustomId("lc:adm:chfn").setPlaceholder("Choose a channel to set…")
        .addOptions(Object.entries(CHANNEL_LABELS).map(([value, label]) => ({ label, value })));
      return { embeds: [embed("📺 Channels", lines.join("\n"))], components: [row(menu), row(button("lc:adm:home", "Back", GREY))] };
    }
    const picker = new ChannelSelectMenuBuilder().setCustomId("lc:adm:ch:" + kind).setPlaceholder("Select the " + CHANNEL_LABELS[kind] + " channel…")
      .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setMinValues(1).setMaxValues(1);
    return { embeds: [embed("📺 " + CHANNEL_LABELS[kind], `Currently: ${core.channelId(kind) ? `<#${core.channelId(kind)}>` : "*not set*"}`)], components: [row(picker), row(button("lc:adm:chan", "Back", GREY))] };
  }

  async function healthView(guild) {
    const me = guild.members.me;
    const ok = v => (v ? "✅" : "❌");
    const lines = [];
    lines.push(`${ok(me.permissions.has(PermissionFlagsBits.ManageNicknames))} Manage Nicknames`);
    lines.push(`${ok(me.permissions.has(PermissionFlagsBits.ManageRoles))} Manage Roles`);
    lines.push(`${ok(me.permissions.has(PermissionFlagsBits.ManageChannels))} Manage Channels (whitelist tickets)`);
    const roleId = process.env.DISCORD_WHITELIST_ROLE_ID;
    if (!roleId) lines.push("⚠️ DISCORD_WHITELIST_ROLE_ID is not set — approved members will not receive an access role");
    else {
      const role = await guild.roles.fetch(roleId).catch(() => null);
      lines.push(role ? `${ok(role.position < me.roles.highest.position)} Whitelist role ${role} is below the bot's highest role` : "❌ Whitelist role not found");
    }
    for (const kind of Object.keys(CHANNEL_LABELS)) {
      const channel = await core.channelFor(kind);
      if (!channel) { lines.push(`${kind === "log" ? "⚠️" : "❌"} ${CHANNEL_LABELS[kind]} channel not set or not visible`); continue; }
      const perms = channel.permissionsFor(me);
      const can = perms?.has(PermissionFlagsBits.ViewChannel) && perms.has(PermissionFlagsBits.SendMessages) && perms.has(PermissionFlagsBits.EmbedLinks);
      lines.push(`${ok(can)} ${CHANNEL_LABELS[kind]}: ${channel} (view, send, embeds)`);
    }
    const checks = [
      ["training_notices", "created_by_discord_id,updated_at"], ["recruitment_opportunities", "creator_discord_id,discord_message_id"],
      ["announcements", "author_name,discord_message_id"], ["lcfms_discord_config", "key"], ["discord_bot_audit", "id"],
      ["whitelist_applications", "reviewed_by_discord_id,processed_at"], ["training_notice_signups", "attendee_name,collar_number"]
    ];
    const missing = [];
    for (const [table, cols] of checks) { const { error } = await db.from(table).select(cols).limit(1); if (error) missing.push(`${table} (${truncate(error.message, 80)})`); }
    lines.push(missing.length ? "❌ Database migration needed — run `supabase/migrations/20261224_discord_management_panels.sql` (and the earlier training sign-up migration). Problems: " + missing.join("; ") : "✅ Database tables and columns are up to date");
    return lines.join("\n");
  }

  async function handle(i) {
    const id = i.customId;
    if (!id || !id.startsWith("lc:adm:")) return false;
    if (!(await core.guard(i, "admin"))) return true;
    const [, , action, arg] = id.split(":");

    if (i.isButton() || i.isStringSelectMenu()) {
      if (action === "home") return await show(i, homeView()), true;
      if (action === "acc") return await show(i, await accessView()), true;
      if (action === "accfn") return await show(i, await accessView(i.values[0])), true;
      if (action === "chan") return await show(i, await channelsView()), true;
      if (action === "chfn") return await show(i, await channelsView(i.values[0])), true;
      if (action === "reset" && FUNCTIONS[arg]) {
        await core.clearConfig("perm:" + arg);
        core.audit(i.user.id, "access_reset", arg);
        runAccessSync().catch(e => console.error("Access sync failed:", e.message));
        return await show(i, await accessView(arg)), true;
      }
      if (action === "health") {
        await i.deferReply({ flags: core.EPH });
        const text = await healthView(i.guild);
        return await i.editReply({ embeds: [embed("🩺 Health check", truncate(text, 4000))] }), true;
      }
    }
    if (i.isRoleSelectMenu() && action === "roles" && FUNCTIONS[arg]) {
      await core.setConfig("perm:" + arg, i.values, i.user.id);
      core.audit(i.user.id, "access_set", arg, { roles: i.values });
      runAccessSync().catch(e => console.error("Access sync failed:", e.message));
      return await show(i, await accessView(arg)), true;
    }
    if (i.isChannelSelectMenu() && action === "ch" && CHANNEL_LABELS[arg]) {
      await core.setConfig("channel:" + arg, i.values[0], i.user.id);
      core.audit(i.user.id, "channel_set", arg, { channel: i.values[0] });
      return await show(i, await channelsView(arg)), true;
    }
    return false;
  }
  return { handle, homeView };
};
