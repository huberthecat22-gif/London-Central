// Announcements: create / edit / publish / unpublish / delete from Discord. Saved to Supabase, shown on the website.
const { StringSelectMenuBuilder } = require("discord.js");

module.exports = function createAnnouncements(core) {
  const { db, UserError, embed, button, row, modal, textInput, show, say, truncate, PARAGRAPH, GREEN, BLUE, RED, GREY } = core;
  const COLS = "id,title,body,published,author_discord_id,author_name,discord_message_id,discord_channel_id,created_at,published_at";

  const announcementEmbed = a => embed(a.title, truncate(a.body, 4000))
    .addFields({ name: "Posted by", value: a.author_name || "LCFMS Management", inline: true })
    .setTimestamp(new Date(a.published_at || a.created_at));

  async function fetchOne(id) {
    const { data, error } = await db.from("announcements").select(COLS).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) throw new UserError("That announcement no longer exists.");
    return data;
  }

  // Post to the announcements channel, or edit the existing post.
  async function publish(a) {
    const channel = await core.requireChannel("announcements");
    let message = null;
    if (a.discord_message_id && a.discord_channel_id === channel.id) {
      try { message = await channel.messages.fetch(a.discord_message_id); await message.edit({ embeds: [announcementEmbed(a)] }); } catch { message = null; }
    }
    if (!message) message = await channel.send({ embeds: [announcementEmbed(a)] });
    const { error } = await db.from("announcements").update({
      published: true, published_at: a.published_at || new Date().toISOString(),
      discord_message_id: message.id, discord_channel_id: channel.id, updated_at: new Date().toISOString()
    }).eq("id", a.id);
    if (error) throw error;
  }
  async function unpublish(a) {
    await core.deleteMessage(a.discord_channel_id, a.discord_message_id);
    const { error } = await db.from("announcements").update({
      published: false, discord_message_id: null, discord_channel_id: null, updated_at: new Date().toISOString()
    }).eq("id", a.id);
    if (error) throw error;
  }

  // ---- screens ---------------------------------------------------------------------------------------------------------
  const homeView = () => ({
    embeds: [embed("📢 Announcements", "Create, edit, publish and delete official London Central announcements. Published announcements appear in the announcements channel and on the LCFMS website.")],
    components: [row(
      button("lc:ann:new", "Create announcement", GREEN, "➕"),
      button("lc:ann:list", "Manage announcements", BLUE, "📋"),
      button("lc:menu", "Back", GREY)
    )]
  });

  async function listView() {
    const { data, error } = await db.from("announcements").select("id,title,published,created_at").order("created_at", { ascending: false }).limit(25);
    if (error) throw error;
    if (!data?.length) return { embeds: [embed("📋 Manage announcements", "There are no announcements yet.")], components: [row(button("lc:ann:new", "Create announcement", GREEN, "➕"), button("lc:ann:home", "Back", GREY))] };
    const menu = new StringSelectMenuBuilder().setCustomId("lc:ann:pick").setPlaceholder("Choose an announcement…").addOptions(
      data.map(a => ({ label: truncate(a.title, 100), value: a.id, description: (a.published ? "Published" : "Draft") + " • " + new Date(a.created_at).toLocaleDateString("en-GB") }))
    );
    return { embeds: [embed("📋 Manage announcements", `Showing the latest ${data.length}. Pick one to edit, publish or delete it.`)], components: [row(menu), row(button("lc:ann:home", "Back", GREY))] };
  }

  async function detailView(id) {
    const a = await fetchOne(id);
    return {
      embeds: [announcementEmbed(a).setAuthor({ name: a.published ? "Published" : "Draft — not visible to members" })],
      components: [row(
        button("lc:ann:edit:" + id, "Edit", BLUE, "✏️"),
        a.published ? button("lc:ann:unpub:" + id, "Unpublish", GREY, "📥") : button("lc:ann:pub:" + id, "Publish", GREEN, "📤"),
        button("lc:ann:del:" + id, "Delete", RED, "🗑️"),
        button("lc:ann:list", "Back", GREY)
      )]
    };
  }

  const formModal = (id, a) => modal(id, a ? "Edit announcement" : "Create announcement",
    textInput("title", "Title", { max: 100, value: a?.title }),
    textInput("body", "Announcement text", { style: PARAGRAPH, max: 3800, value: a?.body }),
    ...(a ? [] : [textInput("publish", "Publish now? (yes / no)", { required: false, max: 3, value: "yes" })])
  );

  // ---- router ----------------------------------------------------------------------------------------------------------
  async function handle(i) {
    const id = i.customId;
    if (!id || !id.startsWith("lc:ann:")) return false;
    if (!(await core.guard(i, "announcements"))) return true;
    const [, , action, arg] = id.split(":");

    if (i.isButton() || i.isStringSelectMenu()) {
      if (action === "home") return await show(i, homeView()), true;
      if (action === "list") return await show(i, await listView()), true;
      if (action === "pick") return await show(i, await detailView(i.values?.[0] || arg)), true;
      if (action === "new") return await i.showModal(formModal("lc:ann:newm")), true;
      if (action === "edit") return await i.showModal(formModal("lc:ann:editm:" + arg, await fetchOne(arg))), true;
      if (action === "pub") {
        const a = await fetchOne(arg);
        await publish(a);
        core.audit(i.user.id, "announcement_publish", arg);
        return await show(i, await detailView(arg)), true;
      }
      if (action === "unpub") {
        await unpublish(await fetchOne(arg));
        core.audit(i.user.id, "announcement_unpublish", arg);
        return await show(i, await detailView(arg)), true;
      }
      if (action === "del") {
        const a = await fetchOne(arg);
        return await show(i, {
          embeds: [embed("Delete announcement?", `This permanently deletes **${truncate(a.title, 200)}**${a.published ? " and removes its Discord post and website entry" : ""}.`)],
          components: [row(button("lc:ann:delok:" + arg, "Yes, delete", RED, "🗑️"), button("lc:ann:pick:" + arg, "Cancel", GREY))]
        }), true;
      }
      if (action === "delok") {
        const a = await fetchOne(arg);
        await core.deleteMessage(a.discord_channel_id, a.discord_message_id);
        const { error } = await db.from("announcements").delete().eq("id", arg);
        if (error) throw error;
        core.audit(i.user.id, "announcement_delete", arg, { title: a.title });
        return await show(i, { ...(await listView()), content: "Announcement deleted." }), true;
      }
    }

    if (i.isModalSubmit()) {
      const title = i.fields.getTextInputValue("title").trim();
      const body = i.fields.getTextInputValue("body").trim();
      if (!title || !body) throw new UserError("Both a title and the announcement text are required.");
      if (action === "newm") {
        await i.deferReply({ flags: core.EPH });
        const wantsPublish = !/^\s*(n|no|false|draft)\s*$/i.test(i.fields.getTextInputValue("publish") || "yes");
        const { data, error } = await db.from("announcements").insert({
          title, body, published: false, author_discord_id: i.user.id, author_name: i.member?.displayName || i.user.username
        }).select(COLS).single();
        if (error) throw error;
        core.audit(i.user.id, "announcement_create", data.id, { title });
        if (!wantsPublish) return await i.editReply("Saved as a draft. Publish it from **Manage announcements** when it is ready."), true;
        try { await publish(data); } catch (error) {
          if (error instanceof UserError) return await i.editReply("Saved as a draft, but it could not be published.\n" + error.message), true;
          throw error;
        }
        return await i.editReply("✅ Announcement published to the announcements channel and the website."), true;
      }
      if (action === "editm") {
        await i.deferReply({ flags: core.EPH });
        const current = await fetchOne(arg);
        const { data, error } = await db.from("announcements").update({ title, body, updated_at: new Date().toISOString() }).eq("id", arg).select(COLS).single();
        if (error) throw error;
        core.audit(i.user.id, "announcement_edit", arg, { title });
        if (current.published) await publish(data);
        return await i.editReply("✅ Announcement updated" + (current.published ? " everywhere it is published." : ".")), true;
      }
    }
    return false;
  }

  return { handle, homeView, publish };
};
