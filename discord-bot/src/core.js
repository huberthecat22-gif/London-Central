// Shared foundation for the LCFMS management panels: permissions, settings, channels and UI helpers.
const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  MessageFlags, PermissionFlagsBits
} = require("discord.js");

const NAVY = 0x12296b;
const FOOTER = "London Central • LCFMS";
const SITE_URL = (process.env.LCFMS_SITE_URL || "https://lcfms.vercel.app").replace(/\/$/, "");
const EPH = MessageFlags.Ephemeral;
// Consistent button colours: green = create/approve/confirm, blue = open/manage, red = delete/reject, grey = navigate.
const GREEN = ButtonStyle.Success, BLUE = ButtonStyle.Primary, RED = ButtonStyle.Danger, GREY = ButtonStyle.Secondary;

// Management functions. "admin" is Owner-only and is not configurable.
const FUNCTIONS = {
  announcements: "Announcements",
  training: "Training",
  recruitment: "Recruitment",
  whitelist: "Whitelist",
  members: "Member management"
};

// Role IDs that already existed in the project (website + bot). They apply until the Owner saves a custom list.
const DEFAULT_ROLES = {
  training: ["1562514652297035787", "1562514998146764810", "1562514757259632821"],
  recruitment: ["1562229509791678514", "1562519700028657845", "1568036085601411083", "1568036518709305444", "1568036745994444831", "1562524241935474789", "1562244907119280128", "1562244660863180974", "1562229847806189578", "1568036958779736124", "1568037032721383544", "1568037096789123173", "1568037156851556392", "1562519805968252998", "1562520367094964224", "1562520546984591450", "1568037960304173217", "1568038069800665239", "1568038554406486087", "1568038490451611648", "1568038612115783730", "1568038675181346837", "1568038735730184243", "1568038833000423444", "1568038876495347854", "1568038914722365470", "1568038975204233287"],
  whitelist: [process.env.DISCORD_WHITELIST_REVIEW_ROLE_ID || "1572689837176131696"],
  announcements: [],
  members: []
};

class UserError extends Error {}

function truncate(text, max) {
  const s = String(text ?? "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}
function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
// Member numbers are text. Pure numbers keep the existing 4-digit padding; letters are never padded.
function formatNumber(value) {
  const s = String(value ?? "").trim();
  return /^\d+$/.test(s) ? s.padStart(4, "0") : s;
}

// "2026-12-30" + "19:00" (London time) -> Discord unix timestamp, or null when invalid.
function londonUnix(dateStr, timeStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ""))) return null;
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const [hh, mm] = String(timeStr || "00:00").slice(0, 5).split(":").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  const guess = Date.UTC(y, m - 1, d, hh || 0, mm || 0);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const get = t => Number(parts.find(p => p.type === t).value);
  const asLondon = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
  return Math.floor((guess - (asLondon - guess)) / 1000);
}

// ---- UI helpers ---------------------------------------------------------------------------------------------------
const embed = (title, description) => {
  const e = new EmbedBuilder().setColor(NAVY).setFooter({ text: FOOTER });
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  return e;
};
const button = (id, label, style = BLUE, emoji) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  if (emoji) b.setEmoji(emoji);
  return b;
};
const linkButton = (label, url) => new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(url);
const row = (...components) => new ActionRowBuilder().addComponents(...components);
function textInput(id, label, { style = TextInputStyle.Short, required = true, max = 100, min, value, placeholder } = {}) {
  const field = new TextInputBuilder().setCustomId(id).setLabel(truncate(label, 45)).setStyle(style).setRequired(required).setMaxLength(max);
  if (min) field.setMinLength(min);
  if (value !== undefined && value !== null && String(value) !== "") field.setValue(String(value).slice(0, max));
  if (placeholder) field.setPlaceholder(truncate(placeholder, 100));
  return new ActionRowBuilder().addComponents(field);
}
const modal = (id, title, ...inputs) => new ModalBuilder().setCustomId(id).setTitle(truncate(title, 45)).addComponents(...inputs);
const PARAGRAPH = TextInputStyle.Paragraph;

// Navigation inside an ephemeral panel edits the message; everything else replies privately.
async function show(i, payload) {
  if (i.isMessageComponent() && !i.replied && !i.deferred) return i.update(payload);
  if (i.replied || i.deferred) return i.editReply(payload);
  return i.reply({ ...payload, flags: EPH });
}
async function say(i, content) {
  const payload = { content, embeds: [], components: [] };
  if (i.replied || i.deferred) return i.followUp({ content, flags: EPH });
  return i.reply({ ...payload, flags: EPH });
}

module.exports = function createCore({ client, db }) {
  // ---- settings stored in Supabase (Owner configurable) ------------------------------------------------------------
  let config = new Map();
  let configAt = 0;
  let configWarned = false;
  async function loadConfig(force = false) {
    if (!force && Date.now() - configAt < 15000) return;
    configAt = Date.now();
    const { data, error } = await db.from("lcfms_discord_config").select("key,value");
    if (error) {
      if (!configWarned) { configWarned = true; console.warn("lcfms_discord_config unavailable (run supabase/migrations/20261224_discord_management_panels.sql). Using defaults:", error.message); }
      return;
    }
    configWarned = false;
    config = new Map((data || []).map(r => [r.key, r.value]));
  }
  async function setConfig(key, value, actorId) {
    const { error } = await db.from("lcfms_discord_config").upsert({ key, value, updated_by: actorId, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw new UserError("Could not save the setting. Has the 20261224 migration been run in Supabase? (" + error.message + ")");
    config.set(key, value);
    configAt = Date.now();
  }
  async function clearConfig(key) {
    const { error } = await db.from("lcfms_discord_config").delete().eq("key", key);
    if (error) throw new UserError("Could not reset the setting: " + error.message);
    config.delete(key);
    configAt = Date.now();
  }
  const customRoles = fn => (Array.isArray(config.get("perm:" + fn)) ? config.get("perm:" + fn) : null);
  const rolesFor = fn => customRoles(fn) || DEFAULT_ROLES[fn] || [];

  // ---- Owner detection ---------------------------------------------------------------------------------------------
  let profileOwners = new Set();
  let ownersAt = 0;
  async function loadOwners() {
    if (Date.now() - ownersAt < 60000) return;
    ownersAt = Date.now();
    const { data } = await db.from("profiles").select("discord_user_id").eq("role", "owner").not("discord_user_id", "is", null);
    profileOwners = new Set((data || []).map(r => r.discord_user_id));
  }
  const envOwners = () => (process.env.DISCORD_OWNER_IDS || "960821533922705408").split(",").map(s => s.trim()).filter(Boolean);
  const userIdOf = member => member?.id ?? member?.user?.id;
  const roleIdsOf = member => new Set(member?.roles?.cache ? [...member.roles.cache.keys()] : Array.isArray(member?.roles) ? member.roles : []);

  async function isOwner(member) {
    const id = userIdOf(member);
    if (!id) return false;
    if (envOwners().includes(id) || member.guild?.ownerId === id) return true;
    const ownerRole = process.env.DISCORD_OWNER_ROLE_ID;
    if (ownerRole && roleIdsOf(member).has(ownerRole)) return true;
    await loadOwners();
    return profileOwners.has(id);
  }

  // The single source of truth for "may this person use this function". Used by both the visible menus and every handler.
  async function can(member, fn) {
    if (!member) return false;
    await loadConfig();
    if (await isOwner(member)) return true;
    if (fn === "admin") return false;
    if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
    const have = roleIdsOf(member);
    return rolesFor(fn).some(id => have.has(id));
  }
  async function allowedFunctions(member) {
    const out = [];
    for (const fn of [...Object.keys(FUNCTIONS), "admin"]) if (await can(member, fn)) out.push(fn);
    return out;
  }
  const canAny = async member => (await allowedFunctions(member)).length > 0;
  // Which configured role (or "owner"/"admin") grants a member a function; used for the website's access tables.
  async function grantingRole(member, fn) {
    if (await isOwner(member)) return "owner";
    const have = roleIdsOf(member);
    const hit = rolesFor(fn).find(id => have.has(id));
    if (hit) return hit;
    return member.permissions?.has?.(PermissionFlagsBits.Administrator) ? "administrator" : null;
  }

  async function audit(actorId, action, target, details = {}) {
    const { error } = await db.from("discord_bot_audit").insert({ actor_discord_id: actorId, action, target: target ? String(target) : null, details });
    if (error) console.warn("Audit log write failed:", error.message);
  }

  // Backend permission gate: every button, menu, modal and command handler calls this before doing anything.
  async function guard(i, fn) {
    if (!i.guild || !i.member) { await say(i, "LCFMS management is only available inside the server."); return false; }
    if (await can(i.member, fn)) return true;
    audit(i.user.id, "permission_denied", fn, { customId: i.customId || i.commandName }).catch(() => {});
    await say(i, "You do not have permission to use this LCFMS function.");
    return false;
  }

  // ---- channels ------------------------------------------------------------------------------------------------------
  const CHANNEL_LABELS = {
    announcements: "Announcements",
    training: "Training notices",
    recruitment: "Recruitment",
    log: "Management log"
  };
  function channelId(kind) {
    const env = {
      announcements: process.env.DISCORD_ANNOUNCEMENTS_CHANNEL_ID,
      training: process.env.DISCORD_TRAINING_CHANNEL_ID || "1562246158472978462",
      recruitment: process.env.DISCORD_RECRUITMENT_CHANNEL_ID,
      log: process.env.DISCORD_TICKET_LOG_CHANNEL_ID || process.env.DISCORD_REVIEW_CHANNEL_ID
    };
    return config.get("channel:" + kind) || env[kind] || null;
  }
  async function channelFor(kind) {
    await loadConfig();
    const id = channelId(kind);
    if (!id) return null;
    try {
      const channel = await client.channels.fetch(id);
      return channel && channel.isTextBased() ? channel : null;
    } catch { return null; }
  }
  async function requireChannel(kind) {
    const channel = await channelFor(kind);
    if (!channel) throw new UserError(`The ${CHANNEL_LABELS[kind]} channel is not set up or the bot cannot see it. The Owner can set it in /lcfms → Administration → Channels.`);
    return channel;
  }
  async function log(embedToSend) {
    try { const channel = await channelFor("log"); if (channel) await channel.send({ embeds: [embedToSend] }); } catch (error) { console.warn("Management log failed:", error.message); }
  }
  async function deleteMessage(channelIdValue, messageId) {
    if (!channelIdValue || !messageId) return;
    try {
      const channel = await client.channels.fetch(channelIdValue);
      const message = await channel.messages.fetch(messageId);
      await message.delete();
    } catch (error) { if (error.code !== 10008 && error.code !== 10003) console.warn("Could not delete Discord message:", error.message); }
  }

  // ---- membership helpers ------------------------------------------------------------------------------------------
  async function getMemberRecord(discordUserId) {
    const { data, error } = await db.from("discord_members").select("*").eq("discord_user_id", discordUserId).maybeSingle();
    if (error) throw error;
    return data;
  }
  async function isApprovedMember(discordUserId) {
    const record = await getMemberRecord(discordUserId);
    if (record?.whitelist_status === "approved") return true;
    const { data, error } = await db.from("whitelist_applications").select("id").eq("discord_user_id", discordUserId).eq("status", "approved").limit(1).maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  return {
    client, db, UserError, FUNCTIONS, DEFAULT_ROLES, CHANNEL_LABELS, SITE_URL, NAVY, FOOTER, EPH,
    GREEN, BLUE, RED, GREY, PARAGRAPH,
    embed, button, linkButton, row, textInput, modal, show, say, truncate, chunk, formatNumber, londonUnix,
    loadConfig, setConfig, clearConfig, customRoles, rolesFor, channelId, channelFor, requireChannel, log, deleteMessage,
    isOwner, can, canAny, allowedFunctions, grantingRole, guard, audit, getMemberRecord, isApprovedMember, userIdOf, roleIdsOf
  };
};
module.exports.UserError = UserError;
