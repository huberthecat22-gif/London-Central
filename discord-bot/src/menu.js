// /lcfms main menu: shows only the sections the person is allowed to use.
const { SlashCommandBuilder } = require("discord.js");

module.exports = function createMenu(core) {
  const { embed, button, row, show, BLUE, RED } = core;
  const command = new SlashCommandBuilder().setName("lcfms").setDescription("Open the London Central management panel");

  const META = {
    announcements: ["lc:ann:home", "Announcements", "📢"],
    training: ["lc:tr:home", "Training", "🎓"],
    recruitment: ["lc:rec:home", "Recruitment", "💼"],
    whitelist: ["lc:wl:home", "Whitelist", "📝"],
    members: ["lc:mem:home", "Members", "👥"],
    admin: ["lc:adm:home", "Administration", "⚙️"]
  };

  async function mainView(member) {
    const allowed = await core.allowedFunctions(member);
    if (!allowed.length) return { embeds: [embed("London Central Management", "You do not have access to any management sections.")], components: [] };
    const buttons = allowed.map(fn => button(META[fn][0], META[fn][1], fn === "admin" ? RED : BLUE, META[fn][2]));
    const rows = [];
    for (let n = 0; n < buttons.length; n += 5) rows.push(row(...buttons.slice(n, n + 5)));
    return {
      embeds: [embed("London Central Management", "Welcome to the LCFMS control panel. Choose a section below. You only see the sections your roles allow.")],
      components: rows
    };
  }

  async function handle(i) {
    if (i.isChatInputCommand() && i.commandName === command.name) {
      if (!i.guild) return await core.say(i, "Use this command inside the server."), true;
      return await i.reply({ ...(await mainView(i.member)), flags: core.EPH }), true;
    }
    if (i.isButton() && i.customId === "lc:menu") return await show(i, await mainView(i.member)), true;
    return false;
  }
  return { command, handle, mainView };
};
