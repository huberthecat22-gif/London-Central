require("dotenv").config();
const { Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder } = require("discord.js");
const { createClient } = require("@supabase/supabase-js");

const required=["DISCORD_BOT_TOKEN","DISCORD_CLIENT_ID","DISCORD_GUILD_ID","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"];
for(const key of required) if(!process.env[key]) throw new Error("Missing environment variable: "+key);

const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers]});
const createCore=require("./core");
const {UserError}=createCore;
const core=createCore({client,db});
const memberCommand=new SlashCommandBuilder().setName("member").setDescription("Check your LCFMS member number");

async function getMemberRecord(discordUserId){
 const {data,error}=await db.from("discord_members").select("*").eq("discord_user_id",discordUserId).maybeSingle();
 if(error) throw error;
 return data;
}
async function syncNickname(member,record){
 if(!record||record.member_number===null||record.member_number===undefined||String(record.member_number).trim()===""){
  throw new Error("Member record has no member number; nothing can be synced.");
 }
 // Discord only allows the bot to edit members below its highest role.
 // Never silently skip an update: keep it pending and report the exact permission issue.
 if(!member.manageable){
  const botMember=member.guild.members.me;
  const botRole=botMember?.roles?.highest?.name||"unknown";
  const targetRole=member.roles?.highest?.name||"unknown";
  throw new Error("Cannot change this member's nickname: the bot is not allowed to manage this member. Give the bot Manage Nicknames permission and move its highest role above the member's highest role. Bot highest role: "+botRole+"; member highest role: "+targetRole+".");
 }
 // Always put the allocated member number first; a stale saved nickname must not hide it.
 const displayName=(record.custom_nickname||record.discord_display_name||record.discord_username||member.user.username)
 .replace(/^\[[^\]]+\]\s*/,"");
 const nickname=(`[${core.formatNumber(record.member_number)}] ${record.custom_prefix?record.custom_prefix+" ":""}${displayName}${record.custom_suffix?" "+record.custom_suffix:""}`).slice(0,32);
 if(member.nickname!==nickname) await member.setNickname(nickname,"LCFMS member number updated");
 const {error}=await db.from("discord_members").update({nickname_sync_pending:false}).eq("discord_user_id",member.id);
 if(error) throw error;
}

async function processPendingNicknameUpdates(){
 const {data,error}=await db.from("discord_members")
  .select("discord_user_id,member_number,nickname,custom_nickname,custom_prefix,custom_suffix,discord_display_name,discord_username")
  .eq("nickname_sync_pending",true).limit(50);
 if(error) throw error;
 if(!data?.length)return;
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 for(const record of data){
  try{
   const member=await guild.members.fetch(record.discord_user_id);
   if(!member)continue;
   await syncNickname(member,record);
   console.log("Discord nickname synced:",record.discord_user_id,record.member_number);
  }catch(error){console.error("Discord nickname sync failed:",record.discord_user_id,error.message);}
 }
}

// Keep the website's access tables in step with Discord. Who may manage training, recruitment and whitelist on the
// website is decided by exactly the same rules the bot uses (Owner, Administrators, or the configured roles).
async function syncAccessTables(){
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 await guild.members.fetch();
 if(guild.members.cache.size<1)return;
 await core.loadConfig(true);
 const targets=[
  {fn:"training",table:"discord_training_notice_creators",conflict:"discord_user_id,role_id",stamp:false},
  {fn:"recruitment",table:"discord_recruitment_creators",conflict:"discord_user_id,role_id",stamp:true},
  {fn:"whitelist",table:"discord_whitelist_reviewers",conflict:"discord_user_id",stamp:true}
 ];
 for(const t of targets){
  const rows=[];
  for(const member of guild.members.cache.values()){
   if(member.user.bot||!(await core.can(member,t.fn)))continue;
   const row={discord_user_id:member.id,role_id:(await core.grantingRole(member,t.fn))||"owner"};
   if(t.stamp)row.synced_at=new Date().toISOString();
   rows.push(row);
  }
  const {data:existing,error:readError}=await db.from(t.table).select("discord_user_id,role_id");
  if(readError)throw readError;
  for(const part of core.chunk(rows,500)){
   const {error}=await db.from(t.table).upsert(part,{onConflict:t.conflict});
   if(error)throw error;
  }
  const keep=new Set(rows.map(r=>r.discord_user_id+"|"+r.role_id));
  for(const old of existing||[]){
   if(keep.has(old.discord_user_id+"|"+old.role_id))continue;
   const {error}=await db.from(t.table).delete().eq("discord_user_id",old.discord_user_id).eq("role_id",old.role_id);
   if(error)throw error;
  }
  console.log("Website access synced:",t.fn,rows.length,"people");
 }
}

// Approved website applications are the only trigger for allocating a new number.
async function processApprovedApplications(){
 const {data:applications,error}=await db.from("whitelist_applications")
  .select("id,discord_user_id,roblox_username,status")
  .eq("status","approved").is("processed_at",null).not("discord_user_id","is",null).limit(100);
 if(error) throw error;
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 for(const application of applications||[]){
  try{
   const member=await guild.members.fetch(application.discord_user_id).catch(()=>null);
   if(!member||member.user.bot) continue;
   // One shared routine: member number, approved status, access role, [NUMBER] nickname. Safe to repeat.
   const result=await whitelist.whitelistMember({guild,member,roblox:application.roblox_username,force:true});
   const {error:processedError}=await db.from("whitelist_applications")
    .update({processed_at:new Date().toISOString()}).eq("id",application.id).eq("status","approved");
   if(processedError) throw processedError;
   if(result.warnings.length)console.warn("Whitelist application synced with warnings:",application.id,result.warnings.join("; "));
   else console.log("Whitelist application synced:",application.id,application.discord_user_id);
  }catch(error){console.error("Approved whitelist sync failed",application.id,application.discord_user_id,error.message);}
 }
}

// ---- management panels -------------------------------------------------------------------------------------------
const whitelist=require("./whitelist")(core,{syncNickname});
const announcements=require("./announcements")(core);
const training=require("./training")(core);
const recruitment=require("./recruitment")(core);
const members=require("./members")(core,{syncNickname});
const admin=require("./admin")(core,{runAccessSync:syncAccessTables});
const menu=require("./menu")(core);
const tickets=require("./whitelist-tickets")({client,db,core,getMemberRecord,whitelistMember:whitelist.whitelistMember});

// /member stays available to everyone.
const memberSlash={async handle(interaction){
 if(!interaction.isChatInputCommand()||interaction.commandName!=="member")return false;
 const record=await getMemberRecord(interaction.user.id);
 if(!record||!record.member_number){
  await interaction.reply({content:"You don't have an LCFMS member number yet. Submit your whitelist application on the LCFMS website. A number is assigned only after an authorised manager approves it.",flags:core.EPH});
  return true;
 }
 await interaction.reply({content:`Your LCFMS member number is **[${core.formatNumber(record.member_number)}]**.`,flags:core.EPH});
 return true;
}};
const handlers=[menu,announcements,training,recruitment,whitelist,members,admin,tickets,memberSlash];
const commands=[memberCommand,menu.command,tickets.command].map(c=>c.toJSON());

async function reportInteractionError(interaction,error){
 const known=error instanceof UserError;
 if(!known)console.error("Interaction failed:",interaction.customId||interaction.commandName,error);
 const content=known?error.message:"Something went wrong. Please contact LCFMS management.";
 try{
  if(interaction.deferred&&!interaction.replied)await interaction.editReply({content,embeds:[],components:[]});
  else if(interaction.replied||interaction.deferred)await interaction.followUp({content,flags:core.EPH});
  else await interaction.reply({content,flags:core.EPH});
 }catch(replyError){console.error("Could not report interaction error:",replyError.message);}
}

client.on(Events.InteractionCreate,async interaction=>{
 try{
  for(const handler of handlers)if(await handler.handle(interaction))return;
 }catch(error){await reportInteractionError(interaction,error);}
});

async function checkSchema(){
 const checks=[["training_notices","created_by_discord_id"],["recruitment_opportunities","creator_discord_id"],["announcements","author_name"],["lcfms_discord_config","key"],["discord_bot_audit","id"],["training_notice_signups","attendee_name,collar_number"]];
 const missing=[];
 for(const [table,cols] of checks){const {error}=await db.from(table).select(cols).limit(1);if(error)missing.push(table+": "+error.message);}
 if(missing.length)console.error("DATABASE MIGRATION NEEDED. Run supabase/migrations/20261221_training_web_signup_page.sql and 20261224_discord_management_panels.sql in the Supabase SQL editor.\n - "+missing.join("\n - "));
 else console.log("Database schema check passed.");
}
const every=(ms,label,fn)=>setInterval(()=>fn().catch(error=>console.error(label+" failed:",error.message)),ms);

client.once(Events.ClientReady,async ready=>{
 console.log("LCFMS bot online as "+ready.user.tag);
 const rest=new REST({version:"10"}).setToken(process.env.DISCORD_BOT_TOKEN);
 await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID,process.env.DISCORD_GUILD_ID),{body:commands});
 console.log("Registered commands:",commands.map(c=>"/"+c.name).join(", "));
 await checkSchema().catch(error=>console.error("Schema check failed:",error.message));
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 await guild.members.fetch().catch(error=>console.error("Could not load guild members (enable the Server Members intent):",error.message));
 // Existing records are only synced; no number is created just because someone joined.
 for(const member of guild.members.cache.values()){
  if(member.user.bot) continue;
  try{
   const record=await getMemberRecord(member.id);
   if(record&&record.member_number) await syncNickname(member,record);
  }catch(error){console.error("Existing member sync failed",member.id,error.message);}
 }
 await processApprovedApplications().catch(error=>console.error("Initial whitelist scan failed:",error.message));
 await syncAccessTables().catch(error=>console.error("Website access sync failed:",error.message));
 await training.publishPending().catch(error=>console.error("Initial training notice publish failed:",error.message));
 await recruitment.syncPosts().catch(error=>console.error("Initial recruitment sync failed:",error.message));
 every(15000,"Whitelist approval scan",processApprovedApplications);
 every(10000,"Pending nickname sync",processPendingNicknameUpdates);
 every(10000,"Training notice publish",training.publishPending);
 every(30000,"Training notice refresh",training.refreshChanged);
 every(60000,"Training orphan sweep",training.sweepOrphans);
 every(60000,"Recruitment post sync",recruitment.syncPosts);
 every(60000,"Website access sync",syncAccessTables);
});

client.on(Events.GuildMemberAdd,member=>{
 if(member.guild.id!==process.env.DISCORD_GUILD_ID||member.user.bot)return;
 console.log("New member joined; no number assigned until whitelist approval:",member.id);
});

process.on("unhandledRejection",error=>console.error("Unhandled rejection:",error));
client.login(process.env.DISCORD_BOT_TOKEN);
