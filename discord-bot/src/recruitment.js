// Recruitment opportunities: create / edit / close / delete from Discord, mirrored to a channel and the website.
const { StringSelectMenuBuilder } = require("discord.js");

const COLS = "id,title,creator_name,opens_at,closes_at,prerequisites,description,questions,discord_message_id,discord_channel_id";

module.exports = function createRecruitment(core) {
  const { db, UserError, embed, button, linkButton, row, modal, textInput, show, say, truncate, PARAGRAPH, GREEN, BLUE, RED, GREY } = core;
  const cache = new Map();
  const isOpen = r => new Date(r.opens_at) <= new Date() && new Date(r.closes_at) >= new Date();
  const unix = iso => Math.floor(new Date(iso).getTime() / 1000);

  async function getOne(id) {
    const { data, error } = await db.from("recruitment_opportunities").select(COLS).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw new UserError("That opportunity no longer exists.");
    return data;
  }

  // ---- public post -----------------------------------------------------------------------------------------------------
  function postEmbed(r) {
    const open = isOpen(r);
    return embed("💼 " + r.title, open ? "Applications are **open**. Press the button below to apply on the LCFMS website." : "Applications for this opportunity are **closed**.")
      .addFields(
        { name: "Status", value: open ? "🟢 Open" : "🔴 Closed", inline: true },
        { name: "Closes", value: `<t:${unix(r.closes_at)}:F>`, inline: true },
        { name: "Posted by", value: r.creator_name || "LCFMS Management", inline: true },
        { name: "Prerequisites", value: truncate(r.prerequisites, 1000) },
        { name: "About the role", value: truncate(r.description, 1000) },
        { name: "Application questions", value: String((r.questions || []).length) }
      );
  }
  const postComponents = r => (isOpen(r) ? [row(linkButton("Apply on LCFMS", core.SITE_URL + "/#recruitment"))] : []);

  async function publish(id) {
    const r = await getOne(id);
    const payload = { embeds: [postEmbed(r)], components: postComponents(r) };
    if (r.discord_message_id && r.discord_channel_id) {
      try {
        const ch = await core.client.channels.fetch(r.discord_channel_id);
        await (await ch.messages.fetch(r.discord_message_id)).edit(payload);
        return;
      } catch (e) { if (e.code !== 10008) throw e; }
    }
    const channel = await core.requireChannel("recruitment");
    const message = await channel.send(payload);
    const { error } = await db.from("recruitment_opportunities").update({ discord_message_id: message.id, discord_channel_id: channel.id }).eq("id", id);
    if (error) throw error;
  }

  // Posts website-created opportunities, and flips posts to "Closed" when their deadline passes.
  async function syncPosts() {
    const { data, error } = await db.from("recruitment_opportunities").select(COLS).order("id", { ascending: false }).limit(50);
    if (error) throw error;
    for (const r of data || []) {
      try {
        if (!r.discord_message_id) {
          if (!isOpen(r) || !core.channelId("recruitment")) continue;
          await publish(r.id); continue;
        }
        const key = JSON.stringify([r.title, r.closes_at, r.prerequisites, r.description, (r.questions || []).length, isOpen(r)]);
        if (cache.get(r.id) === key) continue;
        await publish(r.id);
        cache.set(r.id, key);
      } catch (e) { console.error("Recruitment post sync failed:", r.id, e.message); }
    }
  }
  async function sweepOrphans() {
    const { data } = await db.from("recruitment_opportunities").select("id");
    const alive = new Set((data || []).map(r => String(r.id)));
    for (const [id] of cache) if (!alive.has(String(id))) cache.delete(id);
  }

  // ---- panel -----------------------------------------------------------------------------------------------------------
  const homeView = () => ({
    embeds: [embed("💼 Recruitment", "Create and manage recruitment opportunities. They are posted to the recruitment channel and shown on the website, where members apply.")],
    components: [row(button("lc:rec:new", "Create opportunity", GREEN, "➕"), button("lc:rec:list", "Manage opportunities", BLUE, "📋"), button("lc:menu", "Back", GREY))]
  });
  async function listView() {
    const { data, error } = await db.from("recruitment_opportunities").select("id,title,opens_at,closes_at").order("id", { ascending: false }).limit(25);
    if (error) throw error;
    if (!data?.length) return { embeds: [embed("📋 Manage opportunities", "There are no recruitment opportunities yet.")], components: [row(button("lc:rec:new", "Create opportunity", GREEN, "➕"), button("lc:rec:home", "Back", GREY))] };
    const menu = new StringSelectMenuBuilder().setCustomId("lc:rec:pick").setPlaceholder("Choose an opportunity…").addOptions(
      data.map(r => ({ label: truncate(r.title, 100), value: String(r.id), description: (isOpen(r) ? "Open" : "Closed") + " • closes " + new Date(r.closes_at).toLocaleDateString("en-GB") })));
    return { embeds: [embed("📋 Manage opportunities", "Pick an opportunity to edit, close, delete or view its applications.")], components: [row(menu), row(button("lc:rec:home", "Back", GREY))] };
  }
  async function detailView(id) {
    const r = await getOne(id);
    const { count } = await db.from("recruitment_applications").select("id", { count: "exact", head: true }).eq("opportunity_id", id);
    return {
      embeds: [postEmbed(r).addFields({ name: "Applications received", value: String(count || 0), inline: true })],
      components: [row(
        button("lc:rec:edit:" + id, "Edit", BLUE, "✏️"),
        isOpen(r) ? button("lc:rec:close:" + id, "Close", GREY, "🔒") : button("lc:rec:reopen:" + id, "Reopen (7 days)", GREEN, "🔓"),
        button("lc:rec:apps:" + id, "View applications", BLUE, "📄"),
        button("lc:rec:del:" + id, "Delete", RED, "🗑️"),
        button("lc:rec:list", "Back", GREY)
      )]
    };
  }
  const formatCloses = iso => {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso));
    const g = t => p.find(x => x.type === t).value;
    return `${g("year")}-${g("month")}-${g("day")} ${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}`;
  };
  const formModal = (id, r) => modal(id, r ? "Edit opportunity" : "Create opportunity",
    textInput("title", "Title", { max: 160, value: r?.title }),
    textInput("closes", "Closes (YYYY-MM-DD HH:MM, London time)", { max: 16, value: r ? formatCloses(r.closes_at) : "", placeholder: "2027-01-15 20:00" }),
    textInput("prereq", "Prerequisites (30–1000 characters)", { style: PARAGRAPH, max: 1000, value: r?.prerequisites }),
    textInput("desc", "Description (500–1000 characters)", { style: PARAGRAPH, max: 1000, value: r?.description }),
    textInput("questions", "Application questions (1–8, one per line)", { style: PARAGRAPH, max: 2000, value: r ? (r.questions || []).join("\n") : "" }));

  function parseForm(i) {
    const title = i.fields.getTextInputValue("title").trim();
    const closesText = i.fields.getTextInputValue("closes").trim();
    const prerequisites = i.fields.getTextInputValue("prereq").trim();
    const description = i.fields.getTextInputValue("desc").trim();
    const questions = i.fields.getTextInputValue("questions").split("\n").map(s => s.trim()).filter(Boolean);
    const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/.exec(closesText);
    const closeUnix = m && core.londonUnix(m[1], m[2]);
    if (!title) throw new UserError("Enter a title.");
    if (!closeUnix) throw new UserError("Enter the closing date and time like **2027-01-15 20:00** (London time).");
    if (closeUnix * 1000 <= Date.now()) throw new UserError("The closing date must be in the future.");
    if (prerequisites.length < 30 || prerequisites.length > 1000) throw new UserError(`Prerequisites must be 30–1000 characters (yours is ${prerequisites.length}).`);
    if (description.length < 500 || description.length > 1000) throw new UserError(`The description must be 500–1000 characters (yours is ${description.length}).`);
    if (questions.length < 1 || questions.length > 8) throw new UserError(`Enter between 1 and 8 application questions, one per line (you entered ${questions.length}).`);
    if (questions.some(q => q.length > 300)) throw new UserError("Each question can be at most 300 characters.");
    return { title, closes_at: new Date(closeUnix * 1000).toISOString(), prerequisites, description, questions };
  }

  async function handle(i) {
    const id = i.customId;
    if (!id || !id.startsWith("lc:rec:")) return false;
    if (!(await core.guard(i, "recruitment"))) return true;
    const [, , action, arg] = id.split(":");

    if (i.isButton() || i.isStringSelectMenu()) {
      if (action === "home") return await show(i, homeView()), true;
      if (action === "list") return await show(i, await listView()), true;
      if (action === "pick") return await show(i, await detailView(i.values?.[0] || arg)), true;
      if (action === "new") return await i.showModal(formModal("lc:rec:newm")), true;
      if (action === "edit") return await i.showModal(formModal("lc:rec:editm:" + arg, await getOne(arg))), true;
      if (action === "close") {
        const { error } = await db.from("recruitment_opportunities").update({ closes_at: new Date().toISOString() }).eq("id", arg);
        if (error) throw error;
        core.audit(i.user.id, "recruitment_close", arg);
        await publish(arg).catch(e => console.error("Recruitment post update failed:", e.message));
        return await show(i, await detailView(arg)), true;
      }
      if (action === "reopen") {
        const { error } = await db.from("recruitment_opportunities").update({ closes_at: new Date(Date.now() + 7 * 86400000).toISOString() }).eq("id", arg);
        if (error) throw error;
        core.audit(i.user.id, "recruitment_reopen", arg);
        await publish(arg).catch(e => console.error("Recruitment post update failed:", e.message));
        return await show(i, await detailView(arg)), true;
      }
      if (action === "apps") {
        const { data, error } = await db.from("recruitment_applications").select("applicant_name,status,submitted_at").eq("opportunity_id", arg).order("submitted_at", { ascending: false }).limit(25);
        if (error) throw error;
        const lines = (data || []).map(a => `• **${truncate(a.applicant_name, 40)}** — ${a.status} (${new Date(a.submitted_at).toLocaleDateString("en-GB")})`);
        return await show(i, {
          embeds: [embed("📄 Applications", lines.length ? lines.join("\n") + "\n\nReview answers and change statuses on the website." : "No applications have been submitted yet.")],
          components: [row(button("lc:rec:pick:" + arg, "Back", GREY))]
        }), true;
      }
      if (action === "del") {
        const r = await getOne(arg);
        return await show(i, {
          embeds: [embed("Delete opportunity?", `This permanently deletes **${truncate(r.title, 200)}**, its Discord post and **all of its applications**.`)],
          components: [row(button("lc:rec:delok:" + arg, "Yes, delete", RED, "🗑️"), button("lc:rec:pick:" + arg, "Cancel", GREY))]
        }), true;
      }
      if (action === "delok") {
        const r = await getOne(arg);
        await core.deleteMessage(r.discord_channel_id, r.discord_message_id);
        const { error } = await db.from("recruitment_opportunities").delete().eq("id", arg);
        if (error) throw error;
        cache.delete(Number(arg));
        core.audit(i.user.id, "recruitment_delete", arg, { title: r.title });
        return await show(i, { ...(await listView()), content: "Opportunity deleted." }), true;
      }
    }

    if (i.isModalSubmit()) {
      const f = parseForm(i);
      await i.deferReply({ flags: core.EPH });
      if (action === "newm") {
        const { data, error } = await db.from("recruitment_opportunities").insert({
          ...f, opens_at: new Date().toISOString(), creator_name: i.member?.displayName || i.user.username, creator_discord_id: i.user.id
        }).select("id").single();
        if (error) throw error;
        core.audit(i.user.id, "recruitment_create", data.id, { title: f.title });
        try { await publish(data.id); } catch (e) {
          if (e instanceof UserError) return await i.editReply("Saved and visible on the website, but it could not be posted to Discord.\n" + e.message), true;
          throw e;
        }
        return await i.editReply("✅ Opportunity created, posted to the recruitment channel and published on the website."), true;
      }
      if (action === "editm") {
        const { error } = await db.from("recruitment_opportunities").update(f).eq("id", arg);
        if (error) throw error;
        core.audit(i.user.id, "recruitment_edit", arg, { title: f.title });
        await publish(arg).catch(e => console.error("Recruitment post update failed:", e.message));
        return await i.editReply("✅ Opportunity updated."), true;
      }
    }
    return false;
  }

  return { handle, homeView, syncPosts, sweepOrphans, publish };
};
