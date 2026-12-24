// Whitelist tickets: a panel button opens a private ticket, staff press "Admin" to whitelist the player.
// Staff give the roleplay name and (optionally) the number; the bot saves it, adds the whitelist role and renames the player.
const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  SlashCommandBuilder, PermissionFlagsBits, ChannelType
} = require("discord.js");

const OPEN = "wl_open";
const CLOSE = "wl_close";
const ADMIN = "wl_admin";
const OPEN_MODAL = "wl_open_modal";
const ADMIN_MODAL = "wl_admin_modal:";
const TOPIC_PREFIX = "whitelist-ticket:";
const NUMBER_PATTERN = /^[A-Z0-9]{1,12}$/; // matches the database rule for member numbers
const BLUE = 0x3b8fd9;

const { UserError } = require("./core");

function settings() {
  return {
    whitelistRoleId: process.env.DISCORD_WHITELIST_ROLE_ID || null,
    unwhitelistedRoleId: process.env.DISCORD_UNWHITELISTED_ROLE_ID || null,
    categoryId: process.env.DISCORD_TICKET_CATEGORY_ID || null,
    logChannelId: process.env.DISCORD_TICKET_LOG_CHANNEL_ID || null
  };
}

function must(result) {
  if (result && result.error) throw result.error;
  return result;
}

function input(id, label, { style = TextInputStyle.Short, required = true, max = 50, value, placeholder } = {}) {
  const field = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max);
  if (value) field.setValue(String(value).slice(0, max));
  if (placeholder) field.setPlaceholder(placeholder);
  return new ActionRowBuilder().addComponents(field);
}

module.exports = function createWhitelistTickets({ client, db, core, getMemberRecord, whitelistMember }) {
  const command = new SlashCommandBuilder()
    .setName("whitelistpanel")
    .setDescription("Post the whitelist ticket panel in this channel (whitelist staff only)");

  // Staff = anyone allowed to use the Whitelist function (Owner, Administrators or the configured roles).
  const isStaff = member => core.can(member, "whitelist");

  function ticketOwnerId(channel) {
    const topic = channel?.topic || "";
    return topic.startsWith(TOPIC_PREFIX) ? topic.slice(TOPIC_PREFIX.length) : null;
  }

  function findOpenTicket(guild, userId) {
    return guild.channels.cache.find(c => c.topic === TOPIC_PREFIX + userId) || null;
  }

  async function log(guild, embed) {
    await core.log(embed);
  }

  // ---- panel -------------------------------------------------------------------------------------------------------

  async function postPanel(interaction) {
    if (!(await isStaff(interaction.member))) {
      return interaction.reply({ content: "Only whitelist staff can post the panel.", ephemeral: true });
    }
    const embed = new EmbedBuilder()
      .setColor(BLUE)
      .setTitle("Whitelisting")
      .setDescription("Press the button below to open a whitelist ticket. You will be asked for your roleplay name, age and Roblox username. A member of the team will review it, and once you are whitelisted you will get access to the rest of the server.");
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(OPEN).setLabel("Open whitelist ticket").setEmoji("🎫").setStyle(ButtonStyle.Success)
    );
    await interaction.channel.send({ embeds: [embed], components: [row] });
    return interaction.reply({ content: "Whitelist panel posted.", ephemeral: true });
  }

  // ---- opening a ticket ----------------------------------------------------------------------------------------------

  async function showOpenModal(interaction) {
    const existing = findOpenTicket(interaction.guild, interaction.user.id);
    if (existing) return interaction.reply({ content: `You already have a ticket open: ${existing}`, ephemeral: true });
    const record = await getMemberRecord(interaction.user.id);
    if (record && record.member_number && record.whitelist_status === "approved") {
      return interaction.reply({ content: "You are already whitelisted.", ephemeral: true });
    }
    const modal = new ModalBuilder()
      .setCustomId(OPEN_MODAL)
      .setTitle("Whitelist application")
      .addComponents(
        input("wl_name", "What is your roleplay name?", { max: 40 }),
        input("wl_age", "How old are you?", { max: 3 }),
        input("wl_roblox", "What is your roblox username?", { max: 30 })
      );
    return interaction.showModal(modal);
  }

  async function createTicket(interaction) {
    await interaction.deferReply({ ephemeral: true });
    const name = interaction.fields.getTextInputValue("wl_name").trim();
    const age = interaction.fields.getTextInputValue("wl_age").trim();
    const roblox = interaction.fields.getTextInputValue("wl_roblox").trim();
    if (!/^\d{1,3}$/.test(age)) {
      return interaction.editReply("Please enter your age as a number, then press the button again.");
    }
    const guild = interaction.guild;
    const existing = findOpenTicket(guild, interaction.user.id);
    if (existing) return interaction.editReply(`You already have a ticket open: ${existing}`);

    const cfg = settings();
    const staffRoles = core.rolesFor("whitelist").map(id => guild.roles.cache.get(id)).filter(Boolean);
    const allow = [
      PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks
    ];
    const overwrites = [
      { id: guild.roles.everyone, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.member, allow },
      { id: guild.members.me, allow: [...allow, PermissionFlagsBits.ManageChannels] }
    ];
    for (const staffRole of staffRoles) overwrites.push({ id: staffRole, allow });
    if (!staffRoles.length) console.warn("No whitelist staff role found in the server; only Administrators will see tickets.");

    const channelName = "whitelist-" + (interaction.user.username.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 20) || "player");
    const channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: cfg.categoryId || undefined,
      topic: TOPIC_PREFIX + interaction.user.id,
      permissionOverwrites: overwrites,
      reason: "Whitelist ticket opened by " + interaction.user.tag
    });

    const embed = new EmbedBuilder()
      .setColor(BLUE)
      .setTitle("🎫 Whitelisting Support")
      .setDescription(`**Opened by:** ${interaction.user}\nHello,\n\nThank you for opening a whitelist ticket, a member of the team will be with you as soon as possible.`)
      .addFields(
        { name: "What is your roleplay name?", value: name },
        { name: "How old are you?", value: age },
        { name: "What is your roblox username?", value: roblox }
      );
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(CLOSE).setLabel("Close").setEmoji("🔒").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(ADMIN).setLabel("Admin").setEmoji("⚙️").setStyle(ButtonStyle.Secondary)
    );
    await channel.send({
      content: `${interaction.user}${staffRoles.length ? " " + staffRoles.join(" ") : ""}`,
      embeds: [embed],
      components: [row],
      allowedMentions: { users: [interaction.user.id], roles: staffRoles.map(r => r.id) }
    });
    await interaction.editReply(`Your ticket has been opened: ${channel}`);
    await log(guild, new EmbedBuilder().setColor(BLUE).setTitle("Whitelist ticket opened")
      .setDescription(`${interaction.user} opened ${channel}`).setTimestamp());
  }

  // ---- closing ---------------------------------------------------------------------------------------------------------

  async function closeTicket(interaction) {
    const ownerId = ticketOwnerId(interaction.channel);
    if (!ownerId) return interaction.reply({ content: "This is not a whitelist ticket.", ephemeral: true });
    if (interaction.user.id !== ownerId && !(await isStaff(interaction.member))) {
      return interaction.reply({ content: "Only the person who opened this ticket or whitelist staff can close it.", ephemeral: true });
    }
    await interaction.reply("🔒 Closing this ticket in 5 seconds...");
    const guild = interaction.guild;
    const channel = interaction.channel;
    await log(guild, new EmbedBuilder().setColor(0xd9534f).setTitle("Whitelist ticket closed")
      .setDescription(`**${channel.name}** (opened by <@${ownerId}>) was closed by ${interaction.user}`).setTimestamp());
    setTimeout(() => channel.delete("Whitelist ticket closed by " + interaction.user.tag).catch(error => console.warn("Ticket delete failed:", error.message)), 5000);
  }

  // ---- staff "Admin" button --------------------------------------------------------------------------------------------

  async function showAdminModal(interaction) {
    if (!(await isStaff(interaction.member))) {
      return interaction.reply({ content: "Only whitelist staff can use Admin.", ephemeral: true });
    }
    const ownerId = ticketOwnerId(interaction.channel);
    if (!ownerId) return interaction.reply({ content: "This is not a whitelist ticket.", ephemeral: true });
    const fields = interaction.message?.embeds?.[0]?.fields || [];
    const applied = fields[0]?.value || "";
    const modal = new ModalBuilder()
      .setCustomId(ADMIN_MODAL + ownerId)
      .setTitle("Add as a player")
      .addComponents(
        input("wl_admin_name", "Roleplay name", { max: 30, value: applied }),
        input("wl_admin_number", "Number assigned (blank = next free)", { required: false, max: 12, placeholder: "e.g. 1234" })
      );
    return interaction.showModal(modal);
  }

  async function submitAdminModal(interaction) {
    await interaction.deferReply({ ephemeral: true });
    if (!(await isStaff(interaction.member))) return interaction.editReply("Only whitelist staff can do this.");
    const ownerId = interaction.customId.slice(ADMIN_MODAL.length);
    const name = interaction.fields.getTextInputValue("wl_admin_name").trim();
    const number = (interaction.fields.getTextInputValue("wl_admin_number") || "").trim().toUpperCase();
    if (!name) return interaction.editReply("Enter the roleplay name.");
    if (number && !NUMBER_PATTERN.test(number)) return interaction.editReply("Use 1 to 12 letters or numbers for the number, with no spaces or symbols.");

    const guild = interaction.guild;
    let member;
    try { member = await guild.members.fetch(ownerId); }
    catch { return interaction.editReply("That person is no longer in the server."); }

    const fields = interaction.message?.embeds?.[0]?.fields || [];
    const roblox = (fields.find(f => /roblox/i.test(f.name)) || {}).value;
    let result;
    try {
      result = await whitelistMember({ guild, member, name, number, roblox, force: false });
    } catch (error) {
      if (error instanceof UserError) return interaction.editReply(error.message);
      throw error;
    }

    const embed = new EmbedBuilder()
      .setColor(0x3fb950)
      .setTitle("✅ Whitelisted")
      .setDescription(`${member} has been added as a player. You now have access to the rest of the server.`)
      .addFields(
        { name: "Roleplay name", value: name, inline: true },
        { name: "Number", value: String(result.number), inline: true },
        { name: "Whitelisted by", value: `${interaction.user}`, inline: true }
      );
    await interaction.channel.send({ embeds: [embed] });
    await log(guild, new EmbedBuilder().setColor(0x3fb950).setTitle("Player whitelisted")
      .setDescription(`${member} (${name}) was given number **${result.number}** by ${interaction.user}`).setTimestamp());
    const note = result.warnings.length ? "\n\nHeads up:\n- " + result.warnings.join("\n- ") : "";
    return interaction.editReply(`Done. ${member} is whitelisted with number **${result.number}**${result.nickname ? ` and nickname **${result.nickname}**` : ""}.${note}`);
  }

  // ---- router ----------------------------------------------------------------------------------------------------------

  // Returns true when the interaction belonged to this feature.
  async function handle(interaction) {
    if (!interaction.guild) return false;
    if (interaction.isChatInputCommand() && interaction.commandName === command.name) { await postPanel(interaction); return true; }
    if (interaction.isButton()) {
      if (interaction.customId === OPEN) { await showOpenModal(interaction); return true; }
      if (interaction.customId === CLOSE) { await closeTicket(interaction); return true; }
      if (interaction.customId === ADMIN) { await showAdminModal(interaction); return true; }
    }
    if (interaction.isModalSubmit()) {
      if (interaction.customId === OPEN_MODAL) { await createTicket(interaction); return true; }
      if (interaction.customId.startsWith(ADMIN_MODAL)) { await submitAdminModal(interaction); return true; }
    }
    return false;
  }

  return { command, handle, internals: { isStaff, ticketOwnerId } };
};
