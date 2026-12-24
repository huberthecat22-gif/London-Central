// Training sessions: created from Discord or the website, published to the training channel with working
// Sign Up (green) / Withdraw (blue) buttons, live counters, capacity limits and duplicate protection.
const { StringSelectMenuBuilder } = require("discord.js");

const COLS = "id,module_name,training_date,training_time,prerequisites,maximum_trainees,trainers,observers,observers_na,location,discord_message_id,discord_channel_id";

module.exports = function createTraining(core) {
  const { db, UserError, embed, button, linkButton, row, modal, textInput, show, say, truncate, PARAGRAPH, GREEN, BLUE, RED, GREY } = core;
  const drafts = new Map(); // userId -> { editId, data, at } while the two-step create/edit form is open
  const embedCache = new Map();

  function takeDraft(userId) {
    for (const [k, v] of drafts) if (Date.now() - v.at > 15 * 60000) drafts.delete(k);
    return drafts.get(userId);
  }

  // ---- data ------------------------------------------------------------------------------------------------------------
  async function getNotice(id) {
    const { data, error } = await db.from("training_notices").select(COLS).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw new UserError("That training session no longer exists.");
    return data;
  }
  async function getSignups(id) {
    const { data, error } = await db.from("training_notice_signups").select("attendee_name,collar_number,discord_user_id,discord_username,signed_up_at").eq("training_notice_id", id).order("signed_up_at", { ascending: true });
    if (error) throw error;
    return data || [];
  }
  const label = s => (s.attendee_name || s.discord_username || "Unknown") + (s.collar_number ? " (" + s.collar_number + ")" : "");

  // ---- the public post ------------------------------------------------------------------------------------------------
  function signupUrl(id) { return core.SITE_URL + "/#training-signup/" + encodeURIComponent(id); }
  function noticeEmbed(n, signups) {
    const unix = core.londonUnix(n.training_date, n.training_time);
    const max = n.maximum_trainees;
    const full = max && signups.length >= max;
    let who = signups.length ? signups.map(label).join("\n") : "-";
    if (who.length > 1000) who = who.slice(0, 990).replace(/\n[^\n]*$/, "") + "\n…";
    const fields = [
      { name: "When", value: unix ? `<t:${unix}:F>` : "Not set" },
      { name: "Location to Meet", value: n.location || "Waiting Room" },
      { name: "Trainer(s)", value: n.trainers || "—" }
    ];
    if (n.prerequisites && !/^\s*(none|n\/a)?\s*$/i.test(n.prerequisites)) fields.push({ name: "Prerequisites", value: truncate(n.prerequisites, 1000) });
    if (!n.observers_na && n.observers) fields.push({ name: "Observer(s)", value: truncate(n.observers, 1000) });
    fields.push({ name: "Places", value: `${signups.length}/${max ?? "—"}${full ? "  🔒 FULL" : ""}` });
    fields.push({ name: "Signed Up", value: who });
    return embed(n.module_name || "Training", "Press **Sign Up** to reserve a place. Places are limited — once the session is full, sign-ups close. If you can no longer attend, press **Withdraw** so someone else can take your place.\nYou will be asked for your name (written like **M.Fletcher**) and your collar number.")
      .setFooter({ text: "London Central • Learning & Development" }).addFields(fields);
  }
  function noticeComponents(n, signups) {
    const full = n.maximum_trainees && signups.length >= n.maximum_trainees;
    return [row(
      button("lc:tr:su:" + n.id, "Sign Up", GREEN, "✅").setDisabled(Boolean(full)),
      button("lc:tr:wd:" + n.id, "Withdraw", BLUE, "↩️"),
      linkButton("Sign-up page", signupUrl(n.id))
    )];
  }

  async function publishNotice(id) {
    const n = await getNotice(id);
    const signups = await getSignups(id);
    const channel = await core.requireChannel("training");
    const payload = { embeds: [noticeEmbed(n, signups)], components: noticeComponents(n, signups) };
    if (n.discord_message_id && n.discord_channel_id) {
      try {
        const ch = await core.client.channels.fetch(n.discord_channel_id);
        await (await ch.messages.fetch(n.discord_message_id)).edit(payload);
        return;
      } catch (error) { if (error.code !== 10008) throw error; }
    }
    const message = await channel.send(payload);
    const { error } = await db.from("training_notices").update({ discord_message_id: message.id, discord_channel_id: channel.id }).eq("id", id);
    if (error) throw error;
  }
  const refreshNotice = id => publishNotice(id);

  async function publishPending() {
    const { data, error } = await db.from("training_notices").select("id").is("discord_message_id", null).order("created_at", { ascending: true }).limit(10);
    if (error) throw error;
    for (const n of data || []) {
      try { await publishNotice(n.id); console.log("Training notice published to Discord:", n.id); }
      catch (e) { console.error("Training notice publish failed:", n.id, e.message); }
    }
  }
  // Website sign-ups and withdrawals do not touch Discord, so keep each post's counters current.
  async function refreshChanged() {
    const since = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    const { data, error } = await db.from("training_notices").select(COLS).not("discord_message_id", "is", null).gte("training_date", since).limit(50);
    if (error) throw error;
    for (const n of data || []) {
      try {
        const signups = await getSignups(n.id);
        const key = JSON.stringify([n, signups.map(s => [s.attendee_name, s.collar_number, s.discord_username])]);
        if (embedCache.get(n.id) === key) continue;
        const ch = await core.client.channels.fetch(n.discord_channel_id);
        let message;
        try { message = await ch.messages.fetch(n.discord_message_id); }
        catch (e) {
          if (e.code === 10008) { await db.from("training_notices").update({ discord_message_id: null, discord_channel_id: null }).eq("id", n.id); continue; }
          throw e;
        }
        await message.edit({ embeds: [noticeEmbed(n, signups)], components: noticeComponents(n, signups) });
        embedCache.set(n.id, key);
      } catch (e) { console.error("Training notice refresh failed:", n.id, e.message); }
    }
  }
  // Sessions deleted on the website leave their Discord post behind; remove those.
  async function sweepOrphans() {
    const channel = await core.channelFor("training");
    if (!channel?.messages) return;
    const messages = await channel.messages.fetch({ limit: 50 });
    const found = new Map();
    for (const m of messages.values()) {
      if (m.author.id !== core.client.user.id) continue;
      for (const r of m.components || []) for (const c of r.components || []) {
        const match = /^lc:tr:su:([0-9a-f-]{36})$/.exec(c.customId || "");
        if (match) found.set(match[1], m);
      }
    }
    if (!found.size) return;
    const { data, error } = await db.from("training_notices").select("id").in("id", [...found.keys()]);
    if (error) throw error;
    const alive = new Set((data || []).map(r => r.id));
    for (const [id, m] of found) if (!alive.has(id)) { await m.delete().catch(() => {}); console.log("Removed Discord post for deleted training notice:", id); }
  }

  // ---- members: sign up / withdraw ---------------------------------------------------------------------------------
  async function eligible(i) {
    return (await core.canAny(i.member)) || (await core.isApprovedMember(i.user.id));
  }
  async function signUpPressed(i, id) {
    if (!(await eligible(i))) return say(i, "Only approved LCFMS members can register for training.");
    const n = await getNotice(id);
    const signups = await getSignups(id);
    if (signups.some(s => s.discord_user_id === i.user.id)) return say(i, "You are already signed up for this training.");
    if (n.maximum_trainees && signups.length >= n.maximum_trainees) return say(i, "Sorry, this training session has reached its maximum number of trainees.");
    const { data: previous } = await db.from("training_notice_signups").select("attendee_name,collar_number").eq("discord_user_id", i.user.id).not("attendee_name", "is", null).order("signed_up_at", { ascending: false }).limit(1).maybeSingle();
    return i.showModal(modal("lc:tr:sum:" + id, "Sign up: " + truncate(n.module_name, 30),
      textInput("name", "Your name, like M.Fletcher", { max: 40, value: previous?.attendee_name, placeholder: "M.Fletcher" }),
      textInput("collar", "Your collar number, like 322 or 322L", { max: 5, value: previous?.collar_number, placeholder: "322L" })));
  }
  async function signUpSubmitted(i, id) {
    await i.deferReply({ flags: core.EPH });
    if (!(await eligible(i))) return i.editReply("Only approved LCFMS members can register for training.");
    const name = i.fields.getTextInputValue("name").trim();
    const collar = i.fields.getTextInputValue("collar").trim();
    const { data: result, error } = await db.rpc("lcfms_training_bot_signup", {
      p_training_notice_id: id, p_discord_user_id: i.user.id, p_discord_username: i.user.username, p_attendee_name: name, p_collar_number: collar
    });
    if (error) throw error;
    const messages = {
      invalid_name: "Enter your name as a capital initial, a dot, then your surname with no spaces (for example **J.Smith**).",
      invalid_collar: "Enter up to 4 digits with an optional command-rank letter (for example **322L**).",
      full: "Sorry, this training session has reached its maximum number of trainees.",
      already_signed_up: "You are already signed up for this training.",
      not_found: "This training session is no longer available."
    };
    if (result !== "signed_up") return i.editReply(messages[result] || "Your sign-up could not be saved.");
    await refreshNotice(id).catch(e => console.error("Counter refresh failed after sign-up:", e.message));
    const n = await getNotice(id);
    return i.editReply(`✅ You are signed up for **${n.module_name}**. See you there!`);
  }
  async function withdraw(i, id) {
    const n = await getNotice(id);
    const { data, error } = await db.from("training_notice_signups").delete().eq("training_notice_id", id).eq("discord_user_id", i.user.id).select("id");
    if (error) throw error;
    if (!data?.length) return say(i, "You are not signed up for this training.");
    await refreshNotice(id).catch(e => console.error("Counter refresh failed after withdrawal:", e.message));
    return say(i, `You have withdrawn from **${n.module_name}**.`);
  }

  // ---- management panel -------------------------------------------------------------------------------------------
  const homeView = () => ({
    embeds: [embed("🎓 Training", "Create and manage training sessions. Sessions are published to the training channel with Sign Up and Withdraw buttons and appear on the website.")],
    components: [row(button("lc:tr:new", "Create training", GREEN, "➕"), button("lc:tr:list", "Manage sessions", BLUE, "📋"), button("lc:menu", "Back", GREY))]
  });
  async function listView() {
    const since = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const { data, error } = await db.from("training_notices").select("id,module_name,training_date,training_time").gte("training_date", since).order("training_date").order("training_time").limit(25);
    if (error) throw error;
    if (!data?.length) return { embeds: [embed("📋 Manage training", "There are no upcoming training sessions.")], components: [row(button("lc:tr:new", "Create training", GREEN, "➕"), button("lc:tr:home", "Back", GREY))] };
    const menu = new StringSelectMenuBuilder().setCustomId("lc:tr:pick").setPlaceholder("Choose a session…").addOptions(
      data.map(n => ({ label: truncate(n.module_name, 100), value: n.id, description: `${n.training_date} ${String(n.training_time).slice(0, 5)}` })));
    return { embeds: [embed("📋 Manage training", "Upcoming sessions. Pick one to edit, view or remove trainees, or delete it.")], components: [row(menu), row(button("lc:tr:home", "Back", GREY))] };
  }
  async function detailView(id) {
    const n = await getNotice(id);
    const signups = await getSignups(id);
    const rows = [row(
      button("lc:tr:edit:" + id, "Edit", BLUE, "✏️"),
      button("lc:tr:repost:" + id, n.discord_message_id ? "Refresh post" : "Post to Discord", GREY, "🔁"),
      button("lc:tr:del:" + id, "Delete", RED, "🗑️"),
      button("lc:tr:list", "Back", GREY)
    )];
    if (signups.length) {
      rows.push(row(new StringSelectMenuBuilder().setCustomId("lc:tr:rm:" + id).setPlaceholder("Remove a trainee…").addOptions(
        signups.slice(0, 25).map(s => ({ label: truncate(label(s), 100), value: s.discord_user_id, description: "Remove from this session" })))));
    }
    return { embeds: [noticeEmbed(n, signups)], components: rows };
  }

  function modal1(id, n) {
    return modal(id ? "lc:tr:m1e:" + id : "lc:tr:m1", n ? "Edit training (1/2)" : "Create training (1/2)",
      textInput("module", "Module name", { max: 100, value: n?.module_name, placeholder: "MPS | Basic Policing" }),
      textInput("date", "Date (YYYY-MM-DD, London time)", { max: 10, value: n?.training_date, placeholder: "2026-12-30" }),
      textInput("time", "Time (HH:MM, 24-hour)", { max: 5, value: n ? String(n.training_time).slice(0, 5) : "", placeholder: "19:00" }),
      textInput("max", "Maximum trainees", { max: 3, value: n?.maximum_trainees, placeholder: "10" }),
      textInput("location", "Location to meet", { required: false, max: 100, value: n?.location || "Waiting Room" }));
  }
  function modal2(d) {
    return modal("lc:tr:m2s", "Training details (2/2)",
      textInput("trainers", "Trainer(s)", { max: 200, value: d?.trainers, placeholder: "M.Fletcher, J.Smith" }),
      textInput("observers", "Observer(s) — blank or N/A for none", { required: false, max: 200, value: d?.observers_na ? "" : d?.observers }),
      textInput("prereq", "Prerequisites — blank for none", { required: false, style: PARAGRAPH, max: 500, value: d?.prerequisites && !/^none$/i.test(d.prerequisites) ? d.prerequisites : "" }));
  }

  async function handle(i) {
    const id = i.customId;
    if (!id || !id.startsWith("lc:tr:")) return false;
    const [, , action, arg] = id.split(":");

    // Member-facing buttons: no management permission needed, but eligibility is enforced on the backend.
    if (i.isButton() && action === "su") return await signUpPressed(i, arg), true;
    if (i.isButton() && action === "wd") return await withdraw(i, arg), true;
    if (i.isModalSubmit() && action === "sum") return await signUpSubmitted(i, arg), true;

    if (!(await core.guard(i, "training"))) return true;

    if (i.isButton() || i.isStringSelectMenu()) {
      if (action === "home") return await show(i, homeView()), true;
      if (action === "list") return await show(i, await listView()), true;
      if (action === "pick") return await show(i, await detailView(i.values?.[0] || arg)), true;
      if (action === "new") { drafts.delete(i.user.id); return await i.showModal(modal1(null, null)), true; }
      if (action === "edit") { const n = await getNotice(arg); return await i.showModal(modal1(arg, n)), true; }
      if (action === "cont") {
        const d = takeDraft(i.user.id);
        if (!d) throw new UserError("That form expired. Start again from the Training panel.");
        return await i.showModal(modal2(d.data)), true;
      }
      if (action === "repost") { await refreshNotice(arg); return await show(i, await detailView(arg)), true; }
      if (action === "rm") {
        const userId = i.values[0];
        const { error } = await db.from("training_notice_signups").delete().eq("training_notice_id", arg).eq("discord_user_id", userId);
        if (error) throw error;
        core.audit(i.user.id, "training_remove_trainee", arg, { userId });
        await refreshNotice(arg).catch(() => {});
        return await show(i, await detailView(arg)), true;
      }
      if (action === "del") {
        const n = await getNotice(arg);
        return await show(i, {
          embeds: [embed("Delete training session?", `This permanently deletes **${truncate(n.module_name, 200)}**, its Discord post and all sign-ups.`)],
          components: [row(button("lc:tr:delok:" + arg, "Yes, delete", RED, "🗑️"), button("lc:tr:pick:" + arg, "Cancel", GREY))]
        }), true;
      }
      if (action === "delok") {
        const n = await getNotice(arg);
        await core.deleteMessage(n.discord_channel_id, n.discord_message_id);
        const { error } = await db.from("training_notices").delete().eq("id", arg);
        if (error) throw error;
        core.audit(i.user.id, "training_delete", arg, { module: n.module_name });
        return await show(i, { ...(await listView()), content: "Training session deleted." }), true;
      }
    }

    if (i.isModalSubmit() && (action === "m1" || action === "m1e")) {
      const module_name = i.fields.getTextInputValue("module").trim();
      const date = i.fields.getTextInputValue("date").trim();
      const time = i.fields.getTextInputValue("time").trim();
      const max = Number(i.fields.getTextInputValue("max").trim());
      const location = i.fields.getTextInputValue("location").trim() || "Waiting Room";
      if (!module_name) throw new UserError("Enter the module name.");
      if (!core.londonUnix(date, time) || !/^\d{2}:\d{2}$/.test(time)) throw new UserError("Enter the date as YYYY-MM-DD (for example 2026-12-30) and the time as HH:MM in 24-hour time (for example 19:00).");
      if (!Number.isInteger(max) || max < 1 || max > 500) throw new UserError("Maximum trainees must be a whole number from 1 to 500.");
      let existing = null;
      if (action === "m1e") {
        existing = await getNotice(arg);
        const taken = (await getSignups(arg)).length;
        if (max < taken) throw new UserError(`${taken} people are already signed up, so the maximum cannot be lower than ${taken}.`);
      }
      drafts.set(i.user.id, { editId: action === "m1e" ? arg : null, at: Date.now(), data: { module_name, training_date: date, training_time: time, maximum_trainees: max, location, trainers: existing?.trainers, observers: existing?.observers, observers_na: existing?.observers_na, prerequisites: existing?.prerequisites } });
      return await i.reply({ flags: core.EPH, embeds: [embed("Training details saved (1/2)", `**${truncate(module_name, 100)}**\n${date} ${time} • ${max} places • ${location}\n\nPress **Continue** to add the trainers, observers and prerequisites.`)], components: [row(button("lc:tr:cont", "Continue", GREEN, "▶️"))] }), true;
    }
    if (i.isModalSubmit() && action === "m2s") {
      const d = takeDraft(i.user.id);
      if (!d) throw new UserError("That form expired. Start again from the Training panel.");
      await i.deferReply({ flags: core.EPH });
      const trainers = i.fields.getTextInputValue("trainers").trim();
      const observers = (i.fields.getTextInputValue("observers") || "").trim();
      const prereq = (i.fields.getTextInputValue("prereq") || "").trim();
      if (!trainers) return i.editReply("Enter at least one trainer."), true;
      const fields = {
        ...d.data, trainers, observers: /^n\/?a$/i.test(observers) ? "" : observers,
        observers_na: !observers || /^n\/?a$/i.test(observers), prerequisites: prereq || "None"
      };
      let noticeId = d.editId;
      if (noticeId) {
        const { error } = await db.from("training_notices").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", noticeId);
        if (error) throw error;
        core.audit(i.user.id, "training_edit", noticeId, { module: fields.module_name });
      } else {
        const { data, error } = await db.from("training_notices").insert({ ...fields, created_by_discord_id: i.user.id, created_by_name: i.member?.displayName || i.user.username }).select("id").single();
        if (error) throw error;
        noticeId = data.id;
        core.audit(i.user.id, "training_create", noticeId, { module: fields.module_name });
      }
      drafts.delete(i.user.id);
      try { await publishNotice(noticeId); } catch (error) {
        if (error instanceof UserError) return i.editReply("Saved, but it could not be posted to Discord.\n" + error.message), true;
        throw error;
      }
      return await i.editReply(`✅ **${fields.module_name}** ${d.editId ? "updated" : "created and published to the training channel and the website"}.`), true;
    }
    return false;
  }

  return { handle, homeView, publishPending, refreshChanged, sweepOrphans, publishNotice };
};
