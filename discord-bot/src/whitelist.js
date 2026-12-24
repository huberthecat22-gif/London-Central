// Whitelist management: review website applications, approve/reject, list approved members.
// Also owns whitelistMember(), the single routine that turns a person into an approved, numbered member.
const { StringSelectMenuBuilder } = require("discord.js");

const NUMBER_PATTERN = /^[A-Z0-9]{1,12}$/; // matches the database rule for member numbers

module.exports = function createWhitelist(core, { syncNickname }) {
  const { db, UserError, embed, button, row, modal, textInput, show, say, truncate, formatNumber, PARAGRAPH, GREEN, BLUE, RED, GREY } = core;
  const must = r => { if (r && r.error) throw r.error; return r; };
  const settings = () => ({
    whitelistRoleId: process.env.DISCORD_WHITELIST_ROLE_ID || null,
    unwhitelistedRoleId: process.env.DISCORD_UNWHITELISTED_ROLE_ID || null
  });

  // Reserve (or reuse) a member number and attach it to a Discord member. Numbers are reserved permanently.
  async function assignNumber(member, number, existing) {
    if (!number) {
      must(await db.rpc("lcfms_allocate_member_number", { p_discord_user_id: member.id, p_username: member.user.username, p_display_name: member.displayName || member.user.username }));
      return;
    }
    let reservedNow = true;
    const reservation = await db.from("member_number_registry").insert({ member_number: number, discord_user_id: member.id });
    if (reservation.error) {
      if (reservation.error.code !== "23505") throw reservation.error;
      const { data: owner } = await db.from("member_number_registry").select("discord_user_id").eq("member_number", number).maybeSingle();
      if (!owner || owner.discord_user_id !== member.id) throw new UserError(`Number ${number} is already taken.`);
      reservedNow = false;
    }
    try {
      const fields = {
        discord_username: member.user.username, discord_display_name: member.displayName || member.user.username,
        member_number: number, nickname: `[${number}] ${member.displayName || member.user.username}`,
        nickname_sync_pending: true, updated_at: new Date().toISOString()
      };
      if (existing) must(await db.from("discord_members").update(fields).eq("discord_user_id", member.id));
      else must(await db.from("discord_members").insert({ discord_user_id: member.id, ...fields }));
    } catch (error) {
      if (reservedNow) await db.from("member_number_registry").delete().eq("member_number", number).eq("discord_user_id", member.id);
      throw error;
    }
  }

  // name: optional roleplay name used in the nickname. number: optional manual number (otherwise the next free one).
  // force: re-apply role/nickname even if already approved (used by the website-approval scanner).
  async function whitelistMember({ guild, member, name, number, roblox, force = false }) {
    const cfg = settings();
    const existing = await core.getMemberRecord(member.id);
    if (!force && existing && existing.member_number && existing.whitelist_status === "approved") {
      throw new UserError(`${member} is already whitelisted with number ${existing.member_number}.`);
    }
    const hasNumber = Boolean(existing && existing.member_number);
    if (hasNumber && number && existing.member_number !== number) {
      throw new UserError(`${member} already has number ${existing.member_number}. Leave the number blank to keep it, or change it under Member management.`);
    }
    if (!hasNumber) await assignNumber(member, number, existing);

    must(await db.from("discord_members").update({
      whitelist_status: "approved", roblox_username: roblox || existing?.roblox_username || null,
      ...(name ? { custom_nickname: name } : {}), updated_at: new Date().toISOString()
    }).eq("discord_user_id", member.id));

    const record = await core.getMemberRecord(member.id);
    if (!record || !record.member_number) throw new Error("The member number was not saved.");

    const warnings = [];
    if (cfg.whitelistRoleId) {
      try {
        const role = await guild.roles.fetch(cfg.whitelistRoleId);
        if (!role) warnings.push("The whitelist role could not be found. Check DISCORD_WHITELIST_ROLE_ID.");
        else if (!member.roles.cache.has(role.id)) await member.roles.add(role, "LCFMS whitelist approved");
      } catch (error) { warnings.push("Could not add the whitelist role: " + error.message); }
    } else warnings.push("DISCORD_WHITELIST_ROLE_ID is not set, so no access role was added.");
    if (cfg.unwhitelistedRoleId && member.roles.cache.has(cfg.unwhitelistedRoleId)) {
      try { await member.roles.remove(cfg.unwhitelistedRoleId, "LCFMS whitelist approved"); }
      catch (error) { warnings.push("Could not remove the unwhitelisted role: " + error.message); }
    }
    let nickname = null;
    try { await syncNickname(member, record); nickname = member.nickname; }
    catch (error) { warnings.push("Could not change the nickname: " + error.message); }
    return { number: record.member_number, nickname, warnings };
  }

  // ---- screens -----------------------------------------------------------------------------------------------------------
  async function homeView() {
    const pending = await db.from("whitelist_applications").select("id", { count: "exact", head: true }).eq("status", "pending");
    const approved = await db.from("discord_members").select("discord_user_id", { count: "exact", head: true }).eq("whitelist_status", "approved");
    return {
      embeds: [embed("📝 Whitelist", "Review website whitelist applications and manage approved members.")
        .addFields({ name: "Pending applications", value: String(pending.count ?? "?"), inline: true }, { name: "Approved members", value: String(approved.count ?? "?"), inline: true })],
      components: [row(
        button("lc:wl:pend", "Pending applications", BLUE, "📥"),
        button("lc:wl:appr:0", "Approved members", BLUE, "✅"),
        button("lc:mem:home", "Member numbers", GREY, "🔢"),
        button("lc:menu", "Back", GREY)
      )]
    };
  }
  async function pendingView() {
    const { data, error } = await db.from("whitelist_applications").select("id,discord_user_id,roblox_username,submitted_at").eq("status", "pending").order("submitted_at", { ascending: true }).limit(25);
    if (error) throw error;
    if (!data?.length) return { embeds: [embed("📥 Pending applications", "There are no pending applications. 🎉")], components: [row(button("lc:wl:home", "Back", GREY))] };
    const menu = new StringSelectMenuBuilder().setCustomId("lc:wl:pick").setPlaceholder("Choose an application…").addOptions(
      data.map(a => ({ label: truncate(a.roblox_username || "Unknown", 100), value: a.id, description: truncate((a.discord_user_id || "no Discord ID") + " • " + new Date(a.submitted_at).toLocaleDateString("en-GB"), 100) })));
    return { embeds: [embed("📥 Pending applications", `${data.length} waiting (oldest first). Pick one to review.`)], components: [row(menu), row(button("lc:wl:home", "Back", GREY))] };
  }
  async function applicationView(id) {
    const { data: a, error } = await db.from("whitelist_applications").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!a) throw new UserError("That application no longer exists.");
    const e = embed("Application review", a.discord_user_id ? `<@${a.discord_user_id}>` : "No Discord account linked")
      .addFields(
        { name: "Roblox username", value: a.roblox_username || "—", inline: true },
        { name: "Status", value: String(a.status), inline: true },
        { name: "Submitted", value: `<t:${Math.floor(new Date(a.submitted_at).getTime() / 1000)}:F>`, inline: true }
      );
    for (const [q, v] of Object.entries(a.answers || {}).slice(0, 15)) e.addFields({ name: truncate(q, 250), value: truncate(typeof v === "string" ? v : JSON.stringify(v), 1000) || "—" });
    if (a.review_note) e.addFields({ name: "Review note", value: truncate(a.review_note, 1000) });
    const pending = a.status === "pending";
    return {
      embeds: [e],
      components: [row(
        button("lc:wl:ap:" + id, "Approve", GREEN, "✅").setDisabled(!pending || !a.discord_user_id),
        button("lc:wl:rj:" + id, "Reject", RED, "⛔").setDisabled(!pending),
        button("lc:wl:pend", "Back", GREY)
      )]
    };
  }
  async function approvedView(page) {
    const size = 15;
    const { data, count, error } = await db.from("discord_members").select("discord_user_id,member_number,roblox_username", { count: "exact" })
      .eq("whitelist_status", "approved").order("updated_at", { ascending: false }).range(page * size, page * size + size - 1);
    if (error) throw error;
    const lines = (data || []).map(m => `**[${formatNumber(m.member_number)}]** <@${m.discord_user_id}>${m.roblox_username ? " — " + m.roblox_username : ""}`);
    const pages = Math.max(1, Math.ceil((count || 0) / size));
    return {
      embeds: [embed("✅ Approved members", (lines.join("\n") || "No approved members yet.")).setFooter({ text: `Page ${page + 1} of ${pages} • ${count || 0} members` })],
      components: [row(button("lc:wl:appr:" + (page - 1), "Previous", GREY).setDisabled(page <= 0), button("lc:wl:appr:" + (page + 1), "Next", GREY).setDisabled(page + 1 >= pages), button("lc:wl:home", "Back", GREY))]
    };
  }

  async function approve(i, id) {
    await i.deferReply({ flags: core.EPH });
    const name = (i.fields.getTextInputValue("name") || "").trim();
    const number = (i.fields.getTextInputValue("number") || "").trim().toUpperCase();
    const note = (i.fields.getTextInputValue("note") || "").trim();
    if (number && !NUMBER_PATTERN.test(number)) throw new UserError("Use 1 to 12 letters or numbers for the member number, with no spaces or symbols.");
    const { data: a, error } = await db.from("whitelist_applications").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!a || a.status !== "pending") throw new UserError("That application is no longer pending.");
    if (!a.discord_user_id) throw new UserError("This application has no Discord account linked, so it cannot be approved from Discord.");
    const member = await i.guild.members.fetch(a.discord_user_id).catch(() => null);
    if (!member) throw new UserError("The applicant is not in the Discord server.");
    const result = await whitelistMember({ guild: i.guild, member, name: name || null, number, roblox: a.roblox_username, force: true });
    const now = new Date().toISOString();
    must(await db.from("whitelist_applications").update({ status: "approved", reviewed_at: now, processed_at: now, review_note: note || null, reviewed_by_discord_id: i.user.id }).eq("id", id));
    core.audit(i.user.id, "whitelist_approve", a.discord_user_id, { application: id, number: result.number });
    core.log(embed("Whitelist approved", `${member} was approved by ${i.user} with member number **${formatNumber(result.number)}**.`).setTimestamp());
    const warn = result.warnings.length ? "\n\nHeads up:\n- " + result.warnings.join("\n- ") : "";
    return i.editReply(`✅ ${member} is approved with member number **${formatNumber(result.number)}**${result.nickname ? ` and nickname **${result.nickname}**` : ""}.${warn}`);
  }
  async function reject(i, id) {
    await i.deferReply({ flags: core.EPH });
    const reason = i.fields.getTextInputValue("reason").trim();
    if (!reason) throw new UserError("Enter a reason for the rejection.");
    const { data: a, error } = await db.from("whitelist_applications").select("id,discord_user_id,status").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!a || a.status !== "pending") throw new UserError("That application is no longer pending.");
    const now = new Date().toISOString();
    must(await db.from("whitelist_applications").update({ status: "rejected", reviewed_at: now, processed_at: now, review_note: reason, reviewed_by_discord_id: i.user.id }).eq("id", id).eq("status", "pending"));
    if (a.discord_user_id) await db.from("discord_members").update({ whitelist_status: "rejected", updated_at: now }).eq("discord_user_id", a.discord_user_id);
    core.audit(i.user.id, "whitelist_reject", a.discord_user_id, { application: id, reason });
    core.log(embed("Whitelist rejected", `<@${a.discord_user_id}>'s application was rejected by ${i.user}.\n**Reason:** ${truncate(reason, 500)}`).setTimestamp());
    let dm = "";
    if (a.discord_user_id) {
      const user = await core.client.users.fetch(a.discord_user_id).catch(() => null);
      const sent = user && await user.send({ embeds: [embed("London Central whitelist", "Your whitelist application was not approved.\n**Reason:** " + truncate(reason, 1500) + "\n\nYou are welcome to apply again.")] }).then(() => true).catch(() => false);
      dm = sent ? " The applicant was notified by DM." : " The applicant could not be sent a DM.";
    }
    return i.editReply("⛔ Application rejected." + dm);
  }

  async function handle(i) {
    const id = i.customId;
    if (!id || !id.startsWith("lc:wl:")) return false;
    if (!(await core.guard(i, "whitelist"))) return true;
    const [, , action, arg] = id.split(":");
    if (i.isButton() || i.isStringSelectMenu()) {
      if (action === "home") return await show(i, await homeView()), true;
      if (action === "pend") return await show(i, await pendingView()), true;
      if (action === "pick") return await show(i, await applicationView(i.values?.[0] || arg)), true;
      if (action === "appr") return await show(i, await approvedView(Math.max(0, Number(arg) || 0))), true;
      if (action === "ap") {
        const { data: a } = await db.from("whitelist_applications").select("id,status").eq("id", arg).maybeSingle();
        if (!a || a.status !== "pending") throw new UserError("That application is no longer pending.");
        return await i.showModal(modal("lc:wl:apm:" + arg, "Approve application",
          textInput("name", "Roleplay name for the nickname (optional)", { required: false, max: 30 }),
          textInput("number", "Member number (blank = next free)", { required: false, max: 12, placeholder: "e.g. 1234" }),
          textInput("note", "Note (optional)", { required: false, style: PARAGRAPH, max: 500 }))), true;
      }
      if (action === "rj") return await i.showModal(modal("lc:wl:rjm:" + arg, "Reject application", textInput("reason", "Reason (sent to the applicant)", { style: PARAGRAPH, max: 500 }))), true;
    }
    if (i.isModalSubmit()) {
      if (action === "apm") return await approve(i, arg), true;
      if (action === "rjm") return await reject(i, arg), true;
    }
    return false;
  }
  return { handle, homeView, whitelistMember, NUMBER_PATTERN };
};
