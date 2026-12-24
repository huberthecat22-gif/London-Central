// Member management: look up a member, change their member number, re-sync their nickname, suspend / restore access.
const { UserSelectMenuBuilder } = require("discord.js");

module.exports = function createMembers(core, { syncNickname }) {
  const { db, UserError, embed, button, row, modal, textInput, show, say, truncate, formatNumber, GREEN, BLUE, RED, GREY } = core;
  const NUMBER_PATTERN = /^[A-Z0-9]{1,12}$/;
  const must = r => { if (r && r.error) throw r.error; return r; };

  const homeView = () => ({
    embeds: [embed("👥 Member management", "Select a member below to see their LCFMS record, change their member number, re-sync their nickname, or suspend / restore their access.")],
    components: [
      row(new UserSelectMenuBuilder().setCustomId("lc:mem:user").setPlaceholder("Select a member…").setMinValues(1).setMaxValues(1)),
      row(button("lc:wl:appr:0", "Approved members", BLUE, "✅"), button("lc:menu", "Back", GREY))
    ]
  });

  async function cardView(userId) {
    const rec = await core.getMemberRecord(userId);
    if (!rec) return {
      embeds: [embed("Member record", `<@${userId}> has no LCFMS record yet. A record is created when they sign in to the website or are whitelisted.`)],
      components: [row(button("lc:mem:home", "Back", GREY))]
    };
    const status = rec.whitelist_status || "not_submitted";
    const e = embed("Member record", `<@${userId}>`).addFields(
      { name: "Member number", value: rec.member_number ? "**" + formatNumber(rec.member_number) + "**" : "Not assigned", inline: true },
      { name: "Whitelist status", value: status, inline: true },
      { name: "Roblox", value: rec.roblox_username || "—", inline: true },
      { name: "Nickname", value: rec.nickname || "—", inline: false }
    );
    const suspended = status === "suspended";
    return {
      embeds: [e],
      components: [row(
        button("lc:mem:num:" + userId, "Change number", BLUE, "🔢"),
        button("lc:mem:sync:" + userId, "Re-sync nickname", GREY, "🔄").setDisabled(!rec.member_number),
        suspended ? button("lc:mem:res:" + userId, "Restore access", GREEN, "✅") : button("lc:mem:sus:" + userId, "Suspend access", RED, "⛔").setDisabled(status !== "approved"),
        button("lc:mem:home", "Back", GREY)
      )]
    };
  }

  async function fetchMember(i, userId) {
    const member = await i.guild.members.fetch(userId).catch(() => null);
    if (!member) throw new UserError("That person is not in the Discord server.");
    return member;
  }

  async function changeNumber(i, userId) {
    await i.deferReply({ flags: core.EPH });
    const next = i.fields.getTextInputValue("number").trim().toUpperCase();
    if (!NUMBER_PATTERN.test(next)) throw new UserError("Use 1 to 12 letters or numbers, with no spaces or symbols.");
    const rec = await core.getMemberRecord(userId);
    if (!rec) throw new UserError("That person has no LCFMS record.");
    if (rec.member_number === next) throw new UserError("They already have that number.");
    // Numbers are reserved permanently: claim the new one; the old one stays reserved.
    const reservation = await db.from("member_number_registry").insert({ member_number: next, discord_user_id: userId });
    if (reservation.error) {
      if (reservation.error.code === "23505") {
        const { data: owner } = await db.from("member_number_registry").select("discord_user_id").eq("member_number", next).maybeSingle();
        if (!owner || owner.discord_user_id !== userId) throw new UserError(`Number ${next} is already reserved.`);
      } else throw reservation.error;
    }
    must(await db.from("discord_members").update({ member_number: next, custom_nickname: null, nickname_sync_pending: true, updated_at: new Date().toISOString() }).eq("discord_user_id", userId));
    core.audit(i.user.id, "member_number_change", userId, { from: rec.member_number, to: next });
    core.log(embed("Member number changed", `<@${userId}> **${formatNumber(rec.member_number)}** → **${formatNumber(next)}** by ${i.user}.`).setTimestamp());
    let note = "";
    try { const member = await fetchMember(i, userId); await syncNickname(member, await core.getMemberRecord(userId)); note = " Their nickname was updated."; }
    catch (error) { note = " Their nickname will update automatically once Discord allows it (" + truncate(error.message, 200) + ")."; }
    return i.editReply(`✅ Member number changed to **${formatNumber(next)}**.${note}`);
  }

  async function setAccess(i, userId, suspend) {
    await i.deferReply({ flags: core.EPH });
    const rec = await core.getMemberRecord(userId);
    if (!rec) throw new UserError("That person has no LCFMS record.");
    const member = await i.guild.members.fetch(userId).catch(() => null);
    const roleId = process.env.DISCORD_WHITELIST_ROLE_ID;
    const warnings = [];
    must(await db.from("discord_members").update({ whitelist_status: suspend ? "suspended" : "approved", updated_at: new Date().toISOString() }).eq("discord_user_id", userId));
    if (member && roleId) {
      try {
        if (suspend && member.roles.cache.has(roleId)) await member.roles.remove(roleId, "LCFMS access suspended by " + i.user.tag);
        if (!suspend && !member.roles.cache.has(roleId)) await member.roles.add(roleId, "LCFMS access restored by " + i.user.tag);
      } catch (error) { warnings.push("Could not change the access role: " + error.message); }
    } else if (!roleId) warnings.push("DISCORD_WHITELIST_ROLE_ID is not set, so no role was changed.");
    core.audit(i.user.id, suspend ? "member_suspend" : "member_restore", userId);
    core.log(embed(suspend ? "Access suspended" : "Access restored", `<@${userId}> by ${i.user}.`).setTimestamp());
    return i.editReply((suspend ? "⛔ Access suspended." : "✅ Access restored.") + (warnings.length ? "\n- " + warnings.join("\n- ") : ""));
  }

  async function handle(i) {
    const id = i.customId;
    if (!id || !id.startsWith("lc:mem:")) return false;
    if (!(await core.guard(i, "members"))) return true;
    const [, , action, arg] = id.split(":");
    if (i.isUserSelectMenu() && action === "user") return await show(i, await cardView(i.values[0])), true;
    if (i.isButton()) {
      if (action === "home") return await show(i, homeView()), true;
      if (action === "num") {
        const rec = await core.getMemberRecord(arg);
        return await i.showModal(modal("lc:mem:numm:" + arg, "Change member number", textInput("number", "New member number", { max: 12, value: rec?.member_number, placeholder: "1–12 letters or numbers" }))), true;
      }
      if (action === "sync") {
        await i.deferReply({ flags: core.EPH });
        const member = await fetchMember(i, arg);
        await syncNickname(member, await core.getMemberRecord(arg));
        core.audit(i.user.id, "member_nickname_sync", arg);
        return await i.editReply("🔄 Nickname updated to **" + member.nickname + "**."), true;
      }
      if (action === "sus") return await setAccess(i, arg, true), true;
      if (action === "res") return await setAccess(i, arg, false), true;
    }
    if (i.isModalSubmit() && action === "numm") return await changeNumber(i, arg), true;
    return false;
  }
  return { handle, homeView };
};
