require("dotenv").config();
const { Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require("discord.js");
const { createClient } = require("@supabase/supabase-js");

const required=["DISCORD_BOT_TOKEN","DISCORD_CLIENT_ID","DISCORD_GUILD_ID","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"];
for(const key of required) if(!process.env[key]) throw new Error("Missing environment variable: "+key);

const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers]});
const commands=[
 new SlashCommandBuilder().setName("member").setDescription("Check your LCFMS member number"),
 new SlashCommandBuilder().setName("whitelist-setup").setDescription("Owner: whitelist channels and roles")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption(o=>o.setName("action").setDescription("What to do").setRequired(true)
   .addChoices({name:"add: give one person their number and roles now",value:"add"},{name:"check",value:"check"},{name:"sync: give approved people their number and roles",value:"sync"},{name:"lock",value:"lock"},{name:"unlock",value:"unlock"},{name:"cleanup: remove roles from people not whitelisted",value:"cleanup"},{name:"restore-roles: undo cleanup",value:"restore-roles"}))
  .addBooleanOption(o=>o.setName("confirm").setDescription("cleanup only: True removes the roles, otherwise you just get the list"))
  .addUserOption(o=>o.setName("member").setDescription("add only: the person to whitelist"))
].map(c=>c.toJSON());

async function getMemberRecord(discordUserId){
 const {data,error}=await db.from("discord_members").select("*").eq("discord_user_id",discordUserId).maybeSingle();
 if(error) throw error;
 return data;
}
// Plain numbers keep 4 digits; numbers containing letters (e.g. MR1) are left as they are.
function formatMemberNumber(value){const s=String(value).trim();return /^\d+$/.test(s)?s.padStart(4,"0"):s;}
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
 const nickname=(`[${formatMemberNumber(record.member_number)}] ${record.custom_prefix?record.custom_prefix+" ":""}${displayName}${record.custom_suffix?" "+record.custom_suffix:""}`).slice(0,32);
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

// The only Discord role that reviews whitelist applications.
const WHITELISTER_ROLE_ID="1582116189793161256";
// Keep Supabase's reviewer roster in sync with the configured Discord role.
// Discord only allows the full member list to be requested about once every 30 seconds, so it is
// downloaded once and then kept current by member events. Everything shares that one download.
let lcfmsMemberLoad=null;
function ensureLcfmsGuildMembersLoaded(guild){
 lcfmsMemberLoad||=guild.members.fetch()
  .then(()=>console.log("LCFMS Discord member cache loaded:",guild.members.cache.size))
  .catch(error=>{lcfmsMemberLoad=null;throw error;});
 return lcfmsMemberLoad;
}

async function syncTrainingNoticeCreatorRoles(){
 const roleIds=["1562514652297035787","1562514998146764810","1562514757259632821"];
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 await ensureLcfmsGuildMembersLoaded(guild);
 const creators=[];
 for(const member of guild.members.cache.values()){
  if(member.user.bot)continue;
  for(const roleId of roleIds){
   if(member.roles.cache.has(roleId))creators.push({discord_user_id:member.id,role_id:roleId});
  }
 }
 const {error:deleteError}=await db.from("discord_training_notice_creators").delete().not("discord_user_id","is",null);
 if(deleteError)throw deleteError;
 if(creators.length){
  const {error}=await db.from("discord_training_notice_creators").upsert(creators,{onConflict:"discord_user_id,role_id"});
  if(error)throw error;
 }
 console.log("Training notice creator roles synced:",creators.length,"role memberships");
}


async function syncRecruitmentCreatorRoles(){
 const roleIds=["1584267199839993866","1562229509791678514","1562519700028657845","1568036085601411083","1568036518709305444","1568036745994444831","1562524241935474789","1562244907119280128","1562244660863180974","1562229847806189578","1568036958779736124","1568037032721383544","1568037096789123173","1568037156851556392","1562519805968252998","1562520367094964224","1562520546984591450","1568037960304173217","1568038069800665239","1568038554406486087","1568038490451611648","1568038612115783730","1568038675181346837","1568038735730184243","1568038833000423444","1568038876495347854","1568038914722365470","1568038975204233287","1562502975199518823","1568038441512607814","1568038368003235901","1568038315251212419","1568038233336455299"];
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);await ensureLcfmsGuildMembersLoaded(guild);const creators=[];
 for(const member of guild.members.cache.values()){if(member.user.bot)continue;for(const roleId of roleIds)if(member.roles.cache.has(roleId))creators.push({discord_user_id:member.id,role_id:roleId,synced_at:new Date().toISOString()});}
 const {error:delError}=await db.from("discord_recruitment_creators").delete().not("discord_user_id","is",null);if(delError)throw delError;
 if(creators.length){const {error}=await db.from("discord_recruitment_creators").upsert(creators,{onConflict:"discord_user_id,role_id"});if(error)throw error;}
 console.log("Recruitment creator roles synced:",creators.length);
}

async function syncWhitelistReviewerRole(){
 const roleId=WHITELISTER_ROLE_ID;
 const guildId=process.env.DISCORD_GUILD_ID;
 const reviewers=[];
 let after="0";
 while(true){
  const response=await fetch(`https://discord.com/api/v10/guilds/${guildId}/members?limit=1000&after=${after}`,{headers:{Authorization:`Bot ${process.env.DISCORD_BOT_TOKEN}`}});
  if(!response.ok) throw new Error(`Discord member-list HTTP ${response.status}: ${await response.text()}`);
  const page=await response.json();
  if(!Array.isArray(page)||page.length===0) break;
  for(const member of page){
   if(member.user&&!member.user.bot&&Array.isArray(member.roles)&&member.roles.includes(roleId)){
    reviewers.push({discord_user_id:member.user.id,role_id:roleId,synced_at:new Date().toISOString()});
   }
  }
  after=page[page.length-1].user.id;
  if(page.length<1000) break;
 }
 const {error:deleteError}=await db.from("discord_whitelist_reviewers").delete().not("discord_user_id","is",null);
 if(deleteError) throw deleteError;
 if(reviewers.length){
  const {error:insertError}=await db.from("discord_whitelist_reviewers").upsert(reviewers,{onConflict:"discord_user_id"});
  if(insertError) throw insertError;
 }
 console.log("Whitelist reviewer role synced:",reviewers.length,"members");
}


// Every link the bot posts uses this address. Change it here.
const SITE_URL="https://lcfms-git-main-lc-22a5.vercel.app";

// Training notices are always posted to this channel (https://discord.com/channels/1562199577036193844/1562246158472978462).
const TRAINING_CHANNEL_ID="1562246158472978462";
function londonUnix(dateStr,timeStr){
 if(!dateStr)return null;
 const [y,m,d]=String(dateStr).split("-").map(Number);
 const [hh,mm]=String(timeStr||"00:00").slice(0,5).split(":").map(Number);
 const guess=Date.UTC(y,m-1,d,hh||0,mm||0);
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hour12:false,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}).formatToParts(new Date(guess));
 const get=t=>Number(parts.find(p=>p.type===t).value);
 const asLondon=Date.UTC(get("year"),get("month")-1,get("day"),get("hour")%24,get("minute"));
 return Math.floor((guess-(asLondon-guess))/1000);
}
function trainingSignedUpText(signups){
 if(!signups.length)return "-";
 let text=signups.map(s=>(s.attendee_name||s.discord_username||"Unknown")+(s.collar_number?" ["+s.collar_number+"]":"")).join("\n");
 if(text.length>1000)text=text.slice(0,990).replace(/\n[^\n]*$/,"")+"\n…";
 return text;
}
function trainingEmbed(notice,signups=[]){
 const unix=londonUnix(notice.training_date,notice.training_time);
 const fields=[
  {name:"When",value:unix?"<t:"+unix+":F>":"Not set",inline:false},
  {name:"Location to Meet",value:notice.location||"Waiting Room",inline:false},
  {name:"Trainer(s)",value:notice.trainers||"—",inline:true},
  {name:"Observer(s)",value:notice.observers_na?"N/A":(notice.observers||"—"),inline:true}
 ];
 if(notice.prerequisites&&!/^\s*(none|n\/a)?\s*$/i.test(notice.prerequisites))fields.push({name:"Prerequisites",value:notice.prerequisites,inline:false});
 fields.push({name:"Places",value:signups.length+"/"+(notice.maximum_trainees??"—"),inline:false});
 fields.push({name:"Signed Up",value:trainingSignedUpText(signups),inline:false});
 return new EmbedBuilder()
  .setColor(0x3b8fd9)
  .setTitle(notice.module_name||"Training")
  .setDescription("Click **Sign Up** to reserve a place. Places are limited - once the session is full, sign-ups will be closed. You can still join the waiting list and be queued if someone decides to withdraw. If you are unable to attend, please withdraw to allow others to attend.\n\n**[Click here to Sign Up / Withdraw]("+trainingSignupUrl(notice.id)+")**\nYou will be asked for your name (written like **M.Fletcher**) and your collar number.")
  .addFields(fields)
  .setFooter({text:"London Central • Learning & Development"});
}
function trainingSignupUrl(id){return SITE_URL+"/#training-signup/"+encodeURIComponent(id);}
function trainingButtons(id){
 return new ActionRowBuilder().addComponents(
  new ButtonBuilder().setLabel("Click here to Sign Up / Withdraw").setStyle(ButtonStyle.Link).setURL(trainingSignupUrl(id))
 );
}
async function getTrainingPlayerCount(noticeId){
 const {count,error}=await db.from("training_notice_signups").select("id",{count:"exact",head:true}).eq("training_notice_id",noticeId);
 if(error)throw error;
 return count||0;
}
async function getTrainingSignups(noticeId){
 const {data,error}=await db.from("training_notice_signups").select("attendee_name,collar_number,discord_username,signed_up_at").eq("training_notice_id",noticeId).order("signed_up_at",{ascending:true});
 if(error)throw error;
 return data||[];
}
async function refreshTrainingNoticeMessage(noticeId){
 const {data:notice,error}=await db.from("training_notices")
  .select("id,module_name,training_date,training_time,prerequisites,maximum_trainees,trainers,observers,observers_na,location,discord_message_id,discord_channel_id")
  .eq("id",noticeId).maybeSingle();
 if(error)throw error;
 if(!notice?.discord_message_id||!notice.discord_channel_id)return;
 const signups=await getTrainingSignups(noticeId);
 const channel=await client.channels.fetch(notice.discord_channel_id);
 if(!channel||!channel.isTextBased())throw new Error("Training notice channel is unavailable.");
 const message=await channel.messages.fetch(notice.discord_message_id);
 await message.edit({embeds:[trainingEmbed(notice,signups)],components:[trainingButtons(noticeId)]});
 console.log("Training player counter updated:",noticeId,signups.length);
}

const RECRUITMENT_ROUTING_BUILD="grouped-directory-v6";
console.log("LCFMS recruitment routing build:",RECRUITMENT_ROUTING_BUILD);
const RECRUITMENT_CHANNEL_ID="1563251030567682068";
const RECRUITMENT_MESSAGE_KEY="recruitment_directory";
const RECRUITMENT_LINK=SITE_URL+"/careers";
// logo: optional image address for each service's thumbnail (set on the host). Left blank = no picture.
const RECRUITMENT_SERVICES=[
 {key:"MPS",name:"Metropolitan Police Service",colour:0x3288c8,logo:process.env.MPS_LOGO_URL,match:/\b(MPS|MET|METROPOLITAN)\b/i,
  divisions:["Met Operations","Specialist Operations","Frontline Policing"]},
 {key:"LFB",name:"London Fire Brigade",colour:0xc83232,logo:process.env.LFB_LOGO_URL,match:/\b(LFB|FIRE BRIGADE)\b/i,divisions:[null]},
 {key:"LAS",name:"London Ambulance Service",colour:0x29994b,logo:process.env.LAS_LOGO_URL,match:/\b(LAS|AMBULANCE SERVICE)\b/i,divisions:[null]}
];
const COMMAND_TITLE=/\b(sergeant|inspector|superintendent|commander|commissioner|chief|sub[- ]officer|station officer|divisional officer|watch manager|crew manager|station manager|group manager|operations manager|team leader)\b/i;
// The service named first in the title wins. Null when the title names none of them.
function recruitmentServiceFromTitle(title){
 const clean=String(title||"").replace(/[\u200B-\u200D\uFEFF]/g,"");
 let best=null;
 for(const service of RECRUITMENT_SERVICES){
  const found=service.match.exec(clean);
  if(found&&(!best||found.index<best.index))best={key:service.key,index:found.index};
 }
 return best?best.key:null;
}
function policeDivision(title){
 if(/\bMO19\b|\bSO\d+\b|firearm|armed|protection command|specialist operations/i.test(title))return "Specialist Operations";
 if(/\bMO\d+\b|met operations/i.test(title))return "Met Operations";
 return "Frontline Policing";
}
// Ambulance careers are separated into tiers by a dashed line.
function ambulanceTier(title){
 if(/\bHART\b/i.test(title))return 3;
 if(/\bEOC\b|operations centre|dispatch|call handler/i.test(title))return 4;
 if(/responder|technician|\bEMT\b/i.test(title)&&!/singular|\bFRU\b|\bMRU\b|\bCRU\b/i.test(title))return 1;
 return 2;
}
function recruitmentLine(item){
 let title=String(item.title||"Career Opportunity").trim().replace(/^(MPS|MET|LFB|LAS)\s*[|:\-–—]\s*/i,"");
 const starred=/\*$/.test(title);
 title=title.replace(/\*+$/,"").trim().slice(0,100).replace(/[\[\]]/g,"").replace(/([\\*_`~|])/g,"\\$1");
 return "**["+title+"]("+RECRUITMENT_LINK+")**"+(starred?"\\*":"");
}
function recruitmentServiceText(service,items){
 const sorted=[...items].sort((x,y)=>String(x.title).localeCompare(String(y.title),"en",{numeric:true}));
 return service.divisions.map(division=>{
  const mine=division?sorted.filter(x=>(x.division||policeDivision(x.title))===division):sorted;
  const isCommand=x=>x.category?x.category==="command":COMMAND_TITLE.test(x.title);
  const command=mine.filter(isCommand).map(recruitmentLine);
  const specialists=mine.filter(x=>!isCommand(x));
  let specialist;
  if(service.key==="LAS"){
   specialist=[1,2,3,4].map(tier=>specialists.filter(x=>ambulanceTier(x.title)===tier).map(recruitmentLine).join("\n"))
    .filter(Boolean).join("\n----------------------------------------\n").split("\n").filter(Boolean);
  }else specialist=specialists.map(recruitmentLine);
  return (division?"## "+division+"\n":"")
   +["__Command Positions__",...command].join("\n")+"\n\n"
   +["__Specialist Careers/Qualifications__",...specialist].join("\n");
 }).join("\n\n");
}
function recruitmentDirectoryEmbeds(opportunities){
 const texts=RECRUITMENT_SERVICES.map(service=>recruitmentServiceText(service,
  opportunities.filter(x=>((x.category?x.service:recruitmentServiceFromTitle(x.title)||x.service)||"MPS")===service.key)));
 // Discord allows 6000 characters per message: shorten the longest section, a whole line at a time.
 const hidden=[0,0,0];
 const lines=texts.map(t=>t.split("\n"));
 const length=i=>lines[i].join("\n").length;
 while(length(0)+length(1)+length(2)>5600||Math.max(length(0),length(1),length(2))>3900){
  const i=[0,1,2].reduce((a,b)=>length(b)>length(a)?b:a);
  const last=lines[i].map(l=>l.startsWith("**[")).lastIndexOf(true);
  if(last<0)break;
  lines[i].splice(last,1);hidden[i]++;
 }
 return RECRUITMENT_SERVICES.map((service,i)=>{
  const more=hidden[i]?"\n\n[+"+hidden[i]+" more on LCFMS]("+RECRUITMENT_LINK+")":"";
  const embed=new EmbedBuilder().setColor(service.colour).setAuthor({name:service.name}).setDescription(lines[i].join("\n")+more);
  if(/^https:\/\//i.test(service.logo||""))embed.setThumbnail(service.logo);
  return embed;
 });
}
let recruitmentLastMessage=null,recruitmentLastPayload=null;
async function publishPendingRecruitmentOpportunities(){
 const {data:opportunities,error}=await db.from("recruitment_opportunities")
  .select("id,title,service,division,category,opens_at,closes_at,discord_message_id,discord_channel_id")
  .order("id",{ascending:true}).limit(100);
 if(error)throw error;
 // Repair the saved department as well as the Discord display. This corrects
 // opportunities that were previously stored under the wrong service.
 for(const item of opportunities||[]){
  const service=item.category?null:recruitmentServiceFromTitle(item.title); // a chosen section wins over the title
  if(service && item.service!==service){
   const {error:updateError}=await db.from("recruitment_opportunities").update({service}).eq("id",item.id);
   if(updateError)console.error("Recruitment department correction failed:",item.id,updateError.message);
   else item.service=service;
  }
 }
 const now=Date.now();
 const open=(opportunities||[]).filter(x=>{
  const starts=new Date(x.opens_at).getTime(),ends=new Date(x.closes_at).getTime();
  return Number.isFinite(starts)&&Number.isFinite(ends)&&starts<=now&&ends>=now;
 });
 const channel=await client.channels.fetch(RECRUITMENT_CHANNEL_ID);
 if(!channel||!channel.isTextBased()||!channel.messages)throw new Error("Recruitment channel is unavailable or not a text channel.");
 const {data:registry,error:registryError}=await db.from("lcfms_bot_messages").select("message_id,channel_id").eq("message_key",RECRUITMENT_MESSAGE_KEY).maybeSingle();
 if(registryError)throw registryError;
 let directoryMessage=null;
 if(registry?.message_id&&registry?.channel_id){
  try{const oldChannel=await client.channels.fetch(registry.channel_id);directoryMessage=oldChannel?.isTextBased()?await oldChannel.messages.fetch(registry.message_id):null;}
  catch(e){if(e.code!==10008&&e.code!==10003)throw e;}
 }
 const payload={embeds:recruitmentDirectoryEmbeds(open)};
 const payloadKey=JSON.stringify(payload.embeds.map(e=>e.toJSON()));
 if(directoryMessage&&directoryMessage.id===recruitmentLastMessage&&payloadKey===recruitmentLastPayload){
  // Nothing changed since the last update.
 }else if(directoryMessage){
  try{
   await directoryMessage.edit(payload);
  }catch(editError){
   if(editError.code!==10008&&!/unknown message/i.test(editError.message||""))throw editError;
   console.warn("Recruitment directory message was deleted; creating a replacement.");
   directoryMessage=await channel.send(payload);
   const {error:saveError}=await db.from("lcfms_bot_messages").upsert({message_key:RECRUITMENT_MESSAGE_KEY,message_id:directoryMessage.id,channel_id:channel.id,updated_at:new Date().toISOString()},{onConflict:"message_key"});
   if(saveError)throw saveError;
  }
 }else{
  directoryMessage=await channel.send(payload);
  const {error:saveError}=await db.from("lcfms_bot_messages").upsert({message_key:RECRUITMENT_MESSAGE_KEY,message_id:directoryMessage.id,channel_id:channel.id,updated_at:new Date().toISOString()},{onConflict:"message_key"});
  if(saveError)throw saveError;
 }
 recruitmentLastMessage=directoryMessage.id;recruitmentLastPayload=payloadKey;
 // Remove messages created by the older one-message-per-opportunity publisher.
 for(const item of opportunities||[]){
  if(!item.discord_message_id)continue;
  try{
   const oldChannel=await client.channels.fetch(item.discord_channel_id||RECRUITMENT_CHANNEL_ID);
   if(oldChannel?.isTextBased()){
    const oldMessage=await oldChannel.messages.fetch(item.discord_message_id).catch(e=>e.code===10008?null:Promise.reject(e));
    if(oldMessage&&oldMessage.id!==directoryMessage.id)await oldMessage.delete();
   }
  }catch(e){if(e.code!==10008&&e.code!==10003)console.error("Old recruitment post cleanup failed:",item.id,e.message);}
  const {error:clearError}=await db.from("recruitment_opportunities").update({discord_message_id:null,discord_channel_id:null}).eq("id",item.id);
  if(clearError)console.error("Could not clear legacy recruitment message reference:",item.id,clearError.message);
 }
 console.log("Recruitment directory message refreshed:",directoryMessage.id,"open opportunities:",open.length);
}
async function publishPendingTrainingNotices(){
 const {data:notices,error}=await db.from("training_notices")
  .select("id,module_name,training_date,training_time,prerequisites,maximum_trainees,trainers,observers,observers_na,location")
  .is("discord_message_id",null).order("created_at",{ascending:true}).limit(10);
 if(error)throw error;
 if(!notices?.length)return;
 const channel=await client.channels.fetch(TRAINING_CHANNEL_ID);
 if(!channel||!channel.isTextBased())throw new Error("Training notices channel is unavailable or not a text channel.");
 for(const notice of notices){
  try{
   const signups=await getTrainingSignups(notice.id);
   const message=await channel.send({embeds:[trainingEmbed(notice,signups)],components:[trainingButtons(notice.id)]});
   const {error:updateError}=await db.from("training_notices").update({
    discord_message_id:message.id,discord_channel_id:channel.id
   }).eq("id",notice.id).is("discord_message_id",null);
   if(updateError)throw updateError;
   console.log("Training notice published to Discord:",notice.id,message.id);
  }catch(error){console.error("Training notice publish failed:",notice.id,error.message);}
 }
}
const trainingEmbedCache=new Map();
// Website sign-ups do not go through Discord buttons, so keep the Places and Signed Up fields current.
async function refreshChangedTrainingNotices(){
 const since=new Date(Date.now()-2*86400000).toISOString().slice(0,10);
 const {data:notices,error}=await db.from("training_notices")
  .select("id,module_name,training_date,training_time,prerequisites,maximum_trainees,trainers,observers,observers_na,location,discord_message_id,discord_channel_id")
  .not("discord_message_id","is",null).gte("training_date",since).limit(50);
 if(error)throw error;
 for(const notice of notices||[]){
  try{
   const signups=await getTrainingSignups(notice.id);
   const key=JSON.stringify(signups.map(x=>[x.attendee_name,x.collar_number,x.discord_username]));
   if(trainingEmbedCache.get(notice.id)===key)continue;
   const channel=await client.channels.fetch(notice.discord_channel_id);
   const message=await channel.messages.fetch(notice.discord_message_id);
   await message.edit({embeds:[trainingEmbed(notice,signups)],components:[trainingButtons(notice.id)]});
   trainingEmbedCache.set(notice.id,key);
  }catch(err){console.error("Training notice refresh failed:",notice.id,err.message);}
 }
}
async function handleTrainingButton(interaction){
 const [action,noticeId]=interaction.customId.split(":");
 if(!["training_signup","training_withdraw"].includes(action)||!noticeId)return false;
 const {data:notice,error:noticeError}=await db.from("training_notices")
  .select("id,module_name,maximum_trainees").eq("id",noticeId).maybeSingle();
 if(noticeError||!notice)return interaction.reply({content:"This training notice is no longer available.",ephemeral:true}),true;
 // Check the synced member record first, then the authoritative approved whitelist application.
 const {data:member,error:memberError}=await db.from("discord_members")
  .select("whitelist_status").eq("discord_user_id",interaction.user.id).maybeSingle();
 if(memberError) throw memberError;
 let isApproved=interaction.user.id==="960821533922705408"||member?.whitelist_status==="approved";
 if(!isApproved){
  const {data:application,error:applicationError}=await db.from("whitelist_applications")
   .select("id").eq("discord_user_id",interaction.user.id).eq("status","approved").limit(1).maybeSingle();
  if(applicationError) throw applicationError;
  isApproved=!!application;
 }
 if(!isApproved)
  return interaction.reply({content:"Only approved LCFMS members can register for training.",ephemeral:true}),true;
 if(action==="training_withdraw"){
  const {error}=await db.from("training_notice_signups").delete()
   .eq("training_notice_id",noticeId).eq("discord_user_id",interaction.user.id);
  if(error)return interaction.reply({content:"Your withdrawal could not be processed. Please try again.",ephemeral:true}),true;
  await refreshTrainingNoticeMessage(noticeId).catch(error=>console.error("Training counter refresh failed after withdrawal:",error.message));
  return interaction.reply({content:"You have withdrawn from **"+notice.module_name+"**.",ephemeral:true}),true;
 }
 const {data:signupResult,error:signupError}=await db.rpc("lcfms_training_signup",{
  p_training_notice_id:noticeId,
  p_discord_user_id:interaction.user.id,
  p_discord_username:interaction.user.username
 });
 if(signupError)return interaction.reply({content:"Your sign-up could not be saved. Please try again.",ephemeral:true}),true;
 if(signupResult==="full")return interaction.reply({content:"Sorry, this training session has reached its maximum number of trainees.",ephemeral:true}),true;
 if(signupResult==="already_signed_up")return interaction.reply({content:"You are already signed up for this training.",ephemeral:true}),true;
 if(signupResult!=="signed_up")return interaction.reply({content:"This training notice is no longer available.",ephemeral:true}),true;
 await refreshTrainingNoticeMessage(noticeId).catch(error=>console.error("Training counter refresh failed after sign-up:",error.message));
 return interaction.reply({content:"You are signed up for **"+notice.module_name+"**. See you there!",ephemeral:true}),true;
}

// ===== Automatic whitelist: roles, rejoin restore, welcome message and channel lock =====
const WHITELIST_CHANNEL_ID=process.env.DISCORD_WHITELIST_CHANNEL_ID||"1587438551534936087";
const WHITELIST_URL=SITE_URL;
const WHITELIST_OWNER_ID="960821533922705408";
const WHITELIST_WELCOME_KEY="whitelist_welcome";
// Every approved member gets these, plus the "Member" and "Whitelisted" roles.
const APPROVED_ROLE_IDS=["1562227804198797445","1564385892364324915","1562231068860620862","1562232811790794752","1562233304285974628","1562230169375215766","1563237443191316650","1563237334516760728","1562475895103553636","1562475778342523021","1562915339107311737"];
// Never handed out automatically, whatever the list says.
const BLOCKED_PERMISSIONS=["Administrator","ManageGuild","ManageRoles","ManageChannels","BanMembers","KickMembers","ManageWebhooks"];

function findRole(guild,envId,name){
 return (envId&&guild.roles.cache.get(envId))||guild.roles.cache.find(r=>r.name.trim().toLowerCase()===name)||null;
}
const memberRole=guild=>findRole(guild,process.env.DISCORD_MEMBER_ROLE_ID,"member");
const whitelistedRole=guild=>findRole(guild,"1564385892364324915","whitelisted");
const unverifiedRole=guild=>findRole(guild,process.env.DISCORD_UNVERIFIED_ROLE_ID,"unverified");
const dangerous=role=>BLOCKED_PERMISSIONS.filter(p=>role.permissions.has(PermissionFlagsBits[p]));

// Sorts the roles into those the bot can give and the reasons it cannot give the others.
function approvedRoles(guild){
 const give=[],problems=[],blocked=[];
 const named=[["Member",memberRole(guild)],["Whitelisted",whitelistedRole(guild)]];
 for(const [name,role] of named)if(!role)problems.push('No role called "'+name+'" was found');
 const all=[...named.map(x=>x[1]),...APPROVED_ROLE_IDS.map(id=>guild.roles.cache.get(id)||(problems.push("Role "+id+" does not exist"),null))];
 for(const role of new Set(all.filter(Boolean))){
  if(dangerous(role).length)blocked.push(role.name+" (has "+dangerous(role).join(", ")+")");
  else if(!role.editable)problems.push('Cannot give "'+role.name+'": move the bot\'s role above it and give the bot Manage Roles');
  else give.push(role);
 }
 return {give,problems,blocked};
}

async function saveGrant(discordUserId,fields){
 const {error}=await db.from("lcfms_role_grants").upsert({discord_user_id:discordUserId,...fields,updated_at:new Date().toISOString()},{onConflict:"discord_user_id"});
 if(error)console.error("Could not record role grant (run 20261229_auto_whitelist.sql):",error.message);
}

// Gives every approved role. A failure is recorded and retried by the next scan.
const grantsRunning=new Set();
async function grantApprovedAccess(member){
 if(grantsRunning.has(member.id))return false;
 grantsRunning.add(member.id);
 try{
  const {give,problems,blocked}=approvedRoles(member.guild);
  if(blocked.length)console.warn("Roles never given automatically:",blocked.join("; "));
  const missing=give.filter(role=>!member.roles.cache.has(role.id));
  if(missing.length){
   try{await member.roles.add(missing,"LCFMS whitelist approved");}
   catch(error){problems.push("Adding roles failed: "+error.message);}
  }
  const unverified=unverifiedRole(member.guild);
  if(!problems.length&&unverified&&member.roles.cache.has(unverified.id)){
   try{await member.roles.remove(unverified,"LCFMS whitelist approved");}
   catch(error){problems.push("Removing the unverified role failed: "+error.message);}
  }
  if(problems.length){
   console.error("Role assignment incomplete, will retry:",member.id,problems.join("; "));
   await saveGrant(member.id,{granted_at:null,last_error:problems.join("; ").slice(0,1000)});
   return false;
  }
  await saveGrant(member.id,{granted_at:new Date().toISOString(),last_error:null});
  return true;
 }finally{grantsRunning.delete(member.id);}
}

async function setNicknameOrQueue(member,record){
 if(member.id===member.guild.ownerId)return; // Discord never lets a bot rename the server owner.
 try{await syncNickname(member,record);}
 catch(error){
  console.error("Nickname not set yet:",member.id,error.message);
  await db.from("discord_members").update({nickname_sync_pending:true}).eq("discord_user_id",member.id);
 }
}

// Approved members get their roles once, and again if they leave and rejoin.
// Roles that staff remove later are not forced back on.
async function restoreApprovedMembers(){
 const approved=[];
 for(let from=0;;from+=1000){
  const {data,error}=await db.from("discord_members").select("*").eq("whitelist_status","approved").order("discord_user_id").range(from,from+999);
  if(error)throw error;
  approved.push(...(data||[]));
  if((data||[]).length<1000)break;
 }
 if(!approved.length)return;
 const granted=new Map();
 for(let from=0;;from+=1000){
  const {data,error}=await db.from("lcfms_role_grants").select("discord_user_id,granted_at").order("discord_user_id").range(from,from+999);
  if(error)throw new Error(error.message+" (run 20261229_auto_whitelist.sql)");
  for(const row of data||[])granted.set(row.discord_user_id,row.granted_at);
  if((data||[]).length<1000)break;
 }
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 await ensureLcfmsGuildMembersLoaded(guild);
 for(const record of approved){
  const member=guild.members.cache.get(record.discord_user_id);
  if(!member||member.user.bot)continue;
  const at=granted.get(member.id);
  if(at&&new Date(at).getTime()>=(member.joinedTimestamp||0))continue;
  if(record.member_number)await setNicknameOrQueue(member,record);
  await grantApprovedAccess(member);
 }
}

async function welcomeBackMember(member){
 const record=await getMemberRecord(member.id);
 if(record?.whitelist_status!=="approved")return false; // unapproved members get nothing
 if(record.member_number)await setNicknameOrQueue(member,record);
 await grantApprovedAccess(member);
 return true;
}

function welcomePayload(){
 return {
  embeds:[new EmbedBuilder().setColor(0x183c5c).setTitle("Welcome to London Central")
   .setDescription("Before you can see the rest of the server, you need to be whitelisted.\n\n**1.** Press **Apply for whitelist** below to open the LCFMS website.\n**2.** Submit your application with your Roblox username and your Discord User ID.\n**3.** Wait for staff to review it.\n\nOnce you are approved, your member number, nickname and roles are added automatically. There is nothing else you need to do here.")
   .setFooter({text:"London Central • LCFMS"})],
  components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel("Apply for whitelist").setStyle(ButtonStyle.Link).setURL(WHITELIST_URL))]
 };
}
async function postWhitelistWelcome(){
 const channel=await client.channels.fetch(WHITELIST_CHANNEL_ID);
 if(!channel?.isTextBased())throw new Error("Whitelist channel "+WHITELIST_CHANNEL_ID+" is not a text channel the bot can see.");
 const {data:saved,error}=await db.from("lcfms_bot_messages").select("message_id,channel_id").eq("message_key",WHITELIST_WELCOME_KEY).maybeSingle();
 if(error)throw error;
 if(saved?.channel_id===channel.id){
  try{const old=await channel.messages.fetch(saved.message_id);await old.edit(welcomePayload());return;}
  catch(e){if(e.code!==10008)throw e;}
 }
 const message=await channel.send(welcomePayload());
 const {error:saveError}=await db.from("lcfms_bot_messages").upsert({message_key:WHITELIST_WELCOME_KEY,message_id:message.id,channel_id:channel.id,updated_at:new Date().toISOString()},{onConflict:"message_key"});
 if(saveError)throw saveError;
}

// ----- Who can see the whitelist channel -----
// Runs by itself: whitelisted people lose the channel; newcomers, Whitelisters and the Owner keep it.
// Administrators always see every channel, which Discord does not let a bot change.
async function enforceWhitelistChannel(guild){
 const gate=await client.channels.fetch(WHITELIST_CHANNEL_ID);
 if(!gate?.permissionOverwrites)throw new Error("Whitelist channel "+WHITELIST_CHANNEL_ID+" was not found.");
 const everyone=guild.roles.everyone.id,me=guild.members.me.id;
 const owner=await guild.members.fetch(WHITELIST_OWNER_ID).catch(()=>null);
 const failed=[];
 const set=async(targetId,values)=>{
  const o=gate.permissionOverwrites.cache.get(targetId);
  const already=Object.entries(values).every(([flag,value])=>(value===null?!o?.allow.has(PermissionFlagsBits[flag])&&!o?.deny.has(PermissionFlagsBits[flag]):(value?o?.allow:o?.deny)?.has(PermissionFlagsBits[flag])));
  if(already)return;
  try{await gate.permissionOverwrites.edit(targetId,values,{reason:"LCFMS whitelist channel visibility"});}
  catch(error){failed.push((guild.roles.cache.get(targetId)?.name||targetId)+": "+error.message);}
 };
 // The bot and the Owner are let in first, so neither can be shut out half way.
 await set(me,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});
 if(failed.length)return failed;
 if(owner)await set(owner.id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true});
 await set(everyone,{ViewChannel:true,SendMessages:false,ReadMessageHistory:true});
 const hide=new Set([memberRole(guild)?.id,whitelistedRole(guild)?.id,...APPROVED_ROLE_IDS].filter(id=>id&&guild.roles.cache.has(id)));
 // Anything else that was specifically let in: other roles, or single people.
 const people=[];
 for(const [id,o] of gate.permissionOverwrites.cache){
  if(id===everyone||id===me||id===owner?.id||!o.allow.has(PermissionFlagsBits.ViewChannel))continue;
  const role=guild.roles.cache.get(id);
  if(!role)people.push(id);
  else if(!role.managed)hide.add(id);
 }
 hide.delete(WHITELISTER_ROLE_ID);
 for(const id of hide)await set(id,{ViewChannel:false});
 for(const id of people)await set(id,{ViewChannel:null});
 if(guild.roles.cache.has(WHITELISTER_ROLE_ID))await set(WHITELISTER_ROLE_ID,{ViewChannel:true,ReadMessageHistory:true});
 return failed;
}
async function keepWhitelistChannelHidden(){
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 const failed=await enforceWhitelistChannel(guild);
 if(failed.length)throw new Error("Give the bot Manage Channels and Manage Roles, and move its role higher. "+failed.join("; "));
}

// ----- /whitelist-setup check | lock | unlock -----
const LOCK_FLAGS=["ViewChannel","SendMessages","ReadMessageHistory"];
function overwriteState(channel,targetId){
 const o=channel.permissionOverwrites.cache.get(targetId),state={};
 for(const flag of LOCK_FLAGS)state[flag]=o?.allow.has(PermissionFlagsBits[flag])?true:o?.deny.has(PermissionFlagsBits[flag])?false:null;
 return state;
}
async function lockableChannels(guild){
 const channels=[...(await guild.channels.fetch()).values()].filter(c=>c&&c.permissionOverwrites);
 // Work out what a brand new member can see BEFORE anything is changed.
 const open=channels.filter(c=>c.id!==WHITELIST_CHANNEL_ID&&c.permissionsFor(guild.roles.everyone).has(PermissionFlagsBits.ViewChannel));
 return {channels,open};
}
async function membersWithoutAccess(guild){
 await ensureLcfmsGuildMembersLoaded(guild);
 const roles=[memberRole(guild),whitelistedRole(guild)].filter(Boolean);
 return [...guild.members.cache.values()].filter(m=>!m.user.bot&&m.id!==guild.ownerId&&!m.permissions.has(PermissionFlagsBits.Administrator)&&!roles.some(r=>m.roles.cache.has(r.id)));
}
async function whitelistCheck(guild){
 const {give,problems,blocked}=approvedRoles(guild);
 const {channels,open}=await lockableChannels(guild);
 const me=guild.members.me;
 const lines=["**Whitelist check** (nothing was changed)"];
 lines.push("Roles that will be given ("+give.length+"): "+(give.map(r=>r.name).join(", ")||"none"));
 if(blocked.length)lines.push("⚠️ Not given automatically, because they are staff-level: "+blocked.join("; "));
 if(problems.length)lines.push("❌ "+problems.join("\n❌ "));
 if(!guild.roles.cache.has(WHITELISTER_ROLE_ID))lines.push("❌ Whitelister role "+WHITELISTER_ROLE_ID+" does not exist");
 for(const p of ["ManageRoles","ManageNicknames","ManageChannels"])if(!me.permissions.has(PermissionFlagsBits[p]))lines.push("❌ The bot is missing the "+p+" permission");
 if(!channels.some(c=>c.id===WHITELIST_CHANNEL_ID))lines.push("❌ Whitelist channel "+WHITELIST_CHANNEL_ID+" was not found");
 lines.push("Channels a new member can still see, besides the whitelist channel ("+open.length+"): "+(open.map(c=>c.name).join(", ")||"none"));
 await ensureLcfmsGuildMembersLoaded(guild);
 const admins=[...guild.members.cache.values()].filter(m=>!m.user.bot&&m.id!==guild.ownerId&&m.permissions.has(PermissionFlagsBits.Administrator));
 if(admins.length)lines.push("ℹ️ "+admins.length+" member(s) have Administrator, so Discord always shows them #whitelist: "+admins.slice(0,10).map(m=>m.displayName).join(", "));
 lines.push("Current members with neither Member nor Whitelisted (they would be locked out): **"+(await membersWithoutAccess(guild)).length+"**");
 return lines.join("\n").slice(0,1950);
}
async function setOverwrite(channel,targetId,values){
 const {data,error}=await db.from("lcfms_channel_backup").select("channel_id").eq("channel_id",channel.id).eq("target_id",targetId).maybeSingle();
 if(error)throw new Error(error.message+" (run 20261229_auto_whitelist.sql first)");
 if(!data){ // keep the first, original state only
  const {error:saveError}=await db.from("lcfms_channel_backup").insert({channel_id:channel.id,target_id:targetId,previous:overwriteState(channel,targetId)});
  if(saveError)throw saveError;
 }
 await channel.permissionOverwrites.edit(targetId,values,{reason:"LCFMS whitelist lock"});
}
async function whitelistLock(guild){
 const role=memberRole(guild),whitelisted=whitelistedRole(guild);
 if(!role||!whitelisted)return "Nothing was changed: the server needs roles called **Member** and **Whitelisted**.";
 const {channels,open}=await lockableChannels(guild);
 const gate=channels.find(c=>c.id===WHITELIST_CHANNEL_ID);
 if(!gate)return "Nothing was changed: the whitelist channel was not found.";
 const {problems}=approvedRoles(guild);
 if(problems.length)return ("Nothing was changed. Fix these first:\n"+problems.join("\n")).slice(0,1950);
 const me=guild.members.me,failed=[];
 const step=async(channel,target,values)=>{try{await setOverwrite(channel,target,values);return true;}catch(error){failed.push(channel.name+": "+error.message);return false;}};
 const gateFailed=await enforceWhitelistChannel(guild);
 if(gateFailed.length)return ("Could not set up the whitelist channel, so nothing else was changed. "+gateFailed.join("; ")).slice(0,1950);
 let done=0;
 for(const channel of open){
  // The bot and approved members are allowed in first, so nobody is cut off half way.
  if(!me.permissions.has(PermissionFlagsBits.Administrator)&&!await step(channel,me.id,{ViewChannel:true}))continue;
  if(!await step(channel,role.id,{ViewChannel:true}))continue;
  if(!await step(channel,whitelisted.id,{ViewChannel:true}))continue;
  if(await step(channel,guild.roles.everyone.id,{ViewChannel:false}))done++;
 }
 return ("Locked "+done+" of "+open.length+" channels. New members now see only <#"+WHITELIST_CHANNEL_ID+">, and whitelisted members no longer see it. Private staff channels were not touched. To reverse this, use `/whitelist-setup action:unlock`."+(failed.length?"\n❌ "+failed.join("\n❌ "):"")).slice(0,1950);
}
async function whitelistUnlock(guild){
 const {data,error}=await db.from("lcfms_channel_backup").select("channel_id,target_id,previous").limit(5000);
 if(error)throw new Error(error.message+" (run 20261229_auto_whitelist.sql first)");
 if(!data?.length)return "There is nothing to undo.";
 const channels=await guild.channels.fetch(),failed=[];let done=0;
 // Re-open @everyone first, and take the bot's own access away last.
 const order=row=>row.target_id===guild.roles.everyone.id?0:row.target_id===guild.members.me.id?2:1;
 for(const row of [...data].sort((a,b)=>order(a)-order(b))){
  const channel=channels.get(row.channel_id);
  try{
   if(channel)await channel.permissionOverwrites.edit(row.target_id,row.previous,{reason:"LCFMS whitelist unlock"});
   const {error:deleteError}=await db.from("lcfms_channel_backup").delete().eq("channel_id",row.channel_id).eq("target_id",row.target_id);
   if(deleteError)throw deleteError;
   done++;
  }catch(e){failed.push((channel?.name||row.channel_id)+": "+e.message);}
 }
 return ("Restored "+done+" of "+data.length+" permission settings."+(failed.length?"\n❌ "+failed.join("\n❌ "):"")).slice(0,1950);
}
// The lock also runs by itself, so new channels are covered. "unlock" pauses it until "lock" is used again.
const LOCK_PAUSED_KEY="channel_lock_paused";
async function setLockPaused(paused){
 const {error}=paused
  ?await db.from("lcfms_bot_messages").upsert({message_key:LOCK_PAUSED_KEY,message_id:"paused",channel_id:"paused",updated_at:new Date().toISOString()},{onConflict:"message_key"})
  :await db.from("lcfms_bot_messages").delete().eq("message_key",LOCK_PAUSED_KEY);
 if(error)throw error;
}
async function keepChannelsLocked(){
 const {data:paused,error}=await db.from("lcfms_bot_messages").select("message_key").eq("message_key",LOCK_PAUSED_KEY).maybeSingle();
 if(error)throw error;
 if(paused)return;
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 if(!(await lockableChannels(guild)).open.length)return;
 // Never lock while nobody holds Member or Whitelisted: the whole community would be shut out.
 await ensureLcfmsGuildMembersLoaded(guild);
 const roles=[memberRole(guild),whitelistedRole(guild)].filter(Boolean);
 if(![...guild.members.cache.values()].some(m=>!m.user.bot&&roles.some(r=>m.roles.cache.has(r.id))))return;
 console.log("Channel lock:",await whitelistLock(guild));
}
// ----- cleanup: take roles from everyone who is not whitelisted -----
// Kept: bots, the server owner, the LCFMS Owner, Administrators, holders of the Whitelisted role and
// anyone approved on the website. Nobody is kicked. Removed roles are saved first so they can be put back.
const canTake=(guild,role)=>role.id!==guild.roles.everyone.id&&!role.managed&&role.position<guild.members.me.roles.highest.position;
async function approvedDiscordIds(){
 const ids=new Set();
 for(const [table,column] of [["discord_members","whitelist_status"],["whitelist_applications","status"]]){
  for(let from=0;;from+=1000){
   const {data,error}=await db.from(table).select("discord_user_id").eq(column,"approved").range(from,from+999);
   if(error)throw error;
   for(const row of data||[])ids.add(row.discord_user_id);
   if((data||[]).length<1000)break;
  }
 }
 return ids;
}
async function roleCleanup(guild,confirmed){
 const whitelisted=whitelistedRole(guild);
 if(!whitelisted)return "Nothing was changed: there is no role called **Whitelisted**.";
 await ensureLcfmsGuildMembersLoaded(guild);
 const approved=await approvedDiscordIds();
 const people=[...guild.members.cache.values()].filter(m=>!m.user.bot);
 // If nobody holds the role yet, carrying on would strip the whole server.
 if(!people.some(m=>m.roles.cache.has(whitelisted.id)))return "Nothing was changed: nobody has the **Whitelisted** role yet.";
 const targets=people.filter(m=>m.id!==guild.ownerId&&m.id!==WHITELIST_OWNER_ID&&!m.permissions.has(PermissionFlagsBits.Administrator)
   &&!m.roles.cache.has(whitelisted.id)&&!approved.has(m.id))
  .map(m=>({member:m,take:[...m.roles.cache.values()].filter(r=>canTake(guild,r)).map(r=>r.id)}))
  .filter(t=>t.take.length);
 if(!targets.length)return "Everyone without **Whitelisted** already has no roles the bot can remove.";
 const {error:tableError}=await db.from("lcfms_role_backup").select("discord_user_id").limit(1);
 if(tableError)return "Nothing was changed: run 20261230_role_cleanup.sql in Supabase first, so removed roles can be saved.";
 if(!confirmed){
  const numbered=targets.filter(t=>/\[[A-Za-z]{0,5}[- ]?\d{1,6}\]/.test(t.member.displayName)).length;
  return ("**Nothing has been changed yet.** "+targets.length+" people are not whitelisted and would lose their roles."
   +(numbered?"\n⚠️ "+numbered+" of them have a number in brackets in their name. Check these first.":"")
   +"\nTo go ahead: `/whitelist-setup action:cleanup confirm:True`\n\n"+targets.map(t=>t.member.displayName).join(", ")).slice(0,1900);
 }
 let done=0;const failed=[];
 for(const {member,take} of targets){
  try{
   const {data:saved,error}=await db.from("lcfms_role_backup").select("role_ids").eq("discord_user_id",member.id).maybeSingle();
   if(error)throw error;
   const {error:saveError}=await db.from("lcfms_role_backup").upsert({discord_user_id:member.id,role_ids:[...new Set([...(saved?.role_ids||[]),...take])],removed_at:new Date().toISOString()},{onConflict:"discord_user_id"});
   if(saveError)throw saveError;
   await member.roles.remove(take,"LCFMS cleanup: not whitelisted");
   done++;
  }catch(e){failed.push(member.displayName+": "+e.message);console.error("Role cleanup failed:",member.id,e.message);}
 }
 return ("Removed roles from "+done+" of "+targets.length+" people. Undo with `/whitelist-setup action:restore-roles`."+(failed.length?"\n❌ "+failed.join("\n❌ "):"")).slice(0,1900);
}
async function restoreRemovedRoles(guild){
 const {data,error}=await db.from("lcfms_role_backup").select("discord_user_id,role_ids").limit(5000);
 if(error)throw new Error(error.message+" (run 20261230_role_cleanup.sql first)");
 if(!data?.length)return "There are no removed roles to put back.";
 await ensureLcfmsGuildMembersLoaded(guild);
 let done=0,gone=0;const failed=[];
 for(const row of data){
  const member=guild.members.cache.get(row.discord_user_id);
  if(!member){gone++;continue;} // kept, in case they rejoin and you run this again
  try{
   const give=(row.role_ids||[]).filter(id=>{const role=guild.roles.cache.get(id);return role&&canTake(guild,role);});
   if(give.length)await member.roles.add(give,"LCFMS cleanup undone");
   const {error:deleteError}=await db.from("lcfms_role_backup").delete().eq("discord_user_id",member.id);
   if(deleteError)throw deleteError;
   done++;
  }catch(e){failed.push(member.displayName+": "+e.message);}
 }
 return ("Gave roles back to "+done+" people."+(gone?" "+gone+" have left the server.":"")+(failed.length?"\n❌ "+failed.join("\n❌ "):"")).slice(0,1900);
}
// Does everything approval should have done, for everyone approved, and says what stopped it.
async function syncApprovedNow(guild){
 const report=[];
 await ensureLcfmsGuildMembersLoaded(guild);
 await processApprovedApplications(report);
 const {give,problems,blocked}=approvedRoles(guild);
 report.push(...problems,...blocked.map(x=>"Never given automatically: "+x));
 const approved=[];
 for(let from=0;;from+=1000){
  const {data,error}=await db.from("discord_members").select("*").eq("whitelist_status","approved").order("discord_user_id").range(from,from+999);
  if(error)throw new Error(error.message);
  approved.push(...(data||[]));
  if((data||[]).length<1000)break;
 }
 let here=0,fixed=0;
 for(const record of approved){
  const member=guild.members.cache.get(record.discord_user_id);
  if(!member||member.user.bot)continue;
  here++;
  const failed=[];let changed=false;
  if(member.id!==guild.ownerId){
   const before=member.nickname;
   try{await syncNickname(member,record);if(member.nickname!==before)changed=true;}
   catch(e){failed.push("number/nickname: "+e.message);}
  }
  // One at a time, so a single refused role cannot block the rest.
  for(const role of give){
   if(member.roles.cache.has(role.id))continue;
   try{await member.roles.add(role,"LCFMS whitelist sync");changed=true;}
   catch(e){failed.push(role.name+": "+e.message);}
  }
  if(failed.length)report.push(member.displayName+" — "+failed.join("; "));
  else await saveGrant(member.id,{granted_at:new Date().toISOString(),last_error:null});
  if(changed)fixed++;
 }
 const {data:waiting}=await db.from("whitelist_applications").select("id").eq("status","pending").limit(1000);
 return ("**Sync finished.** "+here+" approved people are in the server; "+fixed+" were updated."
  +(waiting?.length?"\n"+waiting.length+" application(s) are still waiting to be accepted on the website.":"")
  +(report.length?"\n❌ "+[...new Set(report)].join("\n❌ "):"\nNo problems found.")).slice(0,1900);
}
// Whitelists one chosen person straight away: number, nickname and every approved role.
async function addMemberNow(guild,userId){
 if(!userId)return "Choose who to add: press **+1 more**, pick **member**, then choose the person.";
 const member=await guild.members.fetch(userId).catch(()=>null);
 if(!member)return "That person is not in this server.";
 if(member.user.bot)return "Bots cannot be whitelisted.";
 let record=await getMemberRecord(member.id);
 if(!record?.member_number){
  const {error}=await db.rpc("lcfms_allocate_member_number",{p_discord_user_id:member.id,p_username:member.user.username,p_display_name:member.displayName||member.user.username});
  if(error)throw new Error("Could not give a number: "+error.message);
  record=await getMemberRecord(member.id);
  if(!record?.member_number)throw new Error("Supabase did not return a number.");
 }
 const {error:updateError}=await db.from("discord_members").update({whitelist_status:"approved",updated_at:new Date().toISOString()}).eq("discord_user_id",member.id);
 if(updateError)throw new Error(updateError.message);
 const lines=["**"+member.user.username+"** is whitelisted with number **["+formatMemberNumber(record.member_number)+"]**."];
 if(member.id!==guild.ownerId){
  try{await syncNickname(member,record);}
  catch(e){lines.push("❌ Nickname not changed: "+e.message);await db.from("discord_members").update({nickname_sync_pending:true}).eq("discord_user_id",member.id);}
 }
 const {give,problems}=approvedRoles(guild);
 let added=0;
 for(const role of give){
  if(member.roles.cache.has(role.id))continue;
  try{await member.roles.add(role,"LCFMS added by the Owner");added++;}
  catch(e){problems.push(role.name+": "+e.message);}
 }
 lines.push("Roles added: "+added+".",...problems.map(x=>"❌ "+x));
 if(!problems.length)await saveGrant(member.id,{granted_at:new Date().toISOString(),last_error:null});
 return lines.join("\n").slice(0,1900);
}
async function handleWhitelistSetup(interaction){
 if(interaction.user.id!==WHITELIST_OWNER_ID&&interaction.user.id!==interaction.guild?.ownerId)
  return interaction.reply({content:"Only the LCFMS Owner can use this command.",ephemeral:true});
 await interaction.deferReply({ephemeral:true});
 const action=interaction.options.getString("action",true);
 if(action==="lock"||action==="unlock")await setLockPaused(action==="unlock");
 if(action!=="check")await interaction.editReply({content:"Working on the channels. With lots of channels this can take a few minutes…"});
 let text;
 try{
  text=action==="lock"?await whitelistLock(interaction.guild)
   :action==="unlock"?await whitelistUnlock(interaction.guild)
   :action==="cleanup"?await roleCleanup(interaction.guild,interaction.options.getBoolean("confirm")===true)
   :action==="restore-roles"?await restoreRemovedRoles(interaction.guild)
   :action==="sync"?await syncApprovedNow(interaction.guild)
   :action==="add"?await addMemberNow(interaction.guild,interaction.options.getUser("member")?.id):await whitelistCheck(interaction.guild);
 }catch(error){console.error("Whitelist setup failed:",error);text=("❌ It stopped: "+error.message).slice(0,1900);}
 return interaction.editReply({content:text});
}

// Approved website applications are the only trigger for allocating a new number.
async function processApprovedApplications(report=[]){
 const {data:applications,error}=await db.from("whitelist_applications")
  .select("id,discord_user_id,discord_contact,roblox_username,status")
  .eq("status","approved").is("processed_at",null).not("discord_user_id","is",null).limit(100);
 if(error) throw error;
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 for(const application of applications||[]){
  try{
   let member=await guild.members.fetch(application.discord_user_id).catch(()=>null);
   // A mistyped ID: fall back to the @ username, which is unique on Discord.
   const handle=String(application.discord_contact||"").trim().replace(/^@/,"").toLowerCase();
   if(!member&&handle){
    await ensureLcfmsGuildMembersLoaded(guild);
    member=[...guild.members.cache.values()].find(m=>!m.user.bot&&String(m.user.username).toLowerCase()===handle)||null;
    if(member){
     const {error:fixError}=await db.from("whitelist_applications").update({discord_user_id:member.id}).eq("id",application.id);
     if(fixError)throw fixError;
     console.log("Application Discord ID corrected from the username:",application.id,member.id);
    }
   }
   if(!member) report.push("Approved application for "+application.roblox_username+": Discord ID "+application.discord_user_id+" is not in this server");
   if(!member||member.user.bot) continue;
   let record=await getMemberRecord(member.id);
   // Discord OAuth may already have created discord_members with a NULL member_number.
   // Allocate whenever the number is missing, not only when the whole row is missing.
   if(!record||record.member_number===null||record.member_number===undefined||String(record.member_number).trim()===""){
    const {error:allocationError}=await db.rpc("lcfms_allocate_member_number",{
     p_discord_user_id:member.id,
     p_username:member.user.username,
     p_display_name:member.displayName||member.user.username
    });
    if(allocationError) throw allocationError;
    record=await getMemberRecord(member.id);
   }
   if(!record||record.member_number===null||record.member_number===undefined||String(record.member_number).trim()===""){
    throw new Error("Member number allocation did not return a number; application left unprocessed for retry.");
   }
   const {error:updateError}=await db.from("discord_members").update({
    whitelist_status:"approved",
    roblox_username:application.roblox_username,
    updated_at:new Date().toISOString()
   }).eq("discord_user_id",member.id);
   if(updateError) throw updateError;
   // A refused nickname must not stop the roles. Failed roles are retried by the restore scan.
   await db.from("lcfms_role_grants").delete().eq("discord_user_id",member.id); // fresh approval: grant again
   await setNicknameOrQueue(member,record);
   await grantApprovedAccess(member);
   const {error:processedError}=await db.from("whitelist_applications")
    .update({processed_at:new Date().toISOString()}).eq("id",application.id).eq("status","approved");
   if(processedError) throw processedError;
   console.log("Whitelist application synced:",application.id,application.discord_user_id);
  }catch(error){report.push((application.roblox_username||application.discord_user_id)+": "+error.message);console.error("Approved whitelist sync failed",application.id,application.discord_user_id,error.message);}
 }
}

// Run a job on a timer, skipping a turn while the last run is still going (stops double posts).
function every(ms,label,task){
 let running=false;
 setInterval(async()=>{
  if(running)return;
  running=true;
  try{await task();}
  catch(error){console.error(label+" failed:",error.message);}
  finally{running=false;}
 },ms);
}

client.once(Events.ClientReady,async ready=>{
 console.log("LCFMS bot online as "+ready.user.tag);
 const rest=new REST({version:"10"}).setToken(process.env.DISCORD_BOT_TOKEN);
 await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID,process.env.DISCORD_GUILD_ID),{body:commands})
  .catch(error=>console.error("Slash command registration failed:",error.message));
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 // Existing records are only synced; no number is created just because someone joined.
 for(const member of guild.members.cache.values()){
  if(member.user.bot) continue;
  try{
   const record=await getMemberRecord(member.id);
   if(record&&record.member_number) await syncNickname(member,record);
  }catch(error){console.error("Existing member sync failed",member.id,error.message);}
 }
 await processApprovedApplications().catch(error=>console.error("Initial whitelist approval scan failed:",error.message));
 await syncWhitelistReviewerRole().catch(error=>console.error("Whitelist reviewer role sync failed:",error.message));
 await syncTrainingNoticeCreatorRoles().catch(error=>console.error("Training notice role sync failed:",error.message));
 await syncRecruitmentCreatorRoles().catch(error=>console.error("Recruitment creator role sync failed:",error.message));
 await postWhitelistWelcome().catch(error=>console.error("Whitelist welcome message failed:",error.message));
 await keepWhitelistChannelHidden().catch(error=>console.error("Whitelist channel visibility failed:",error.message));
 await restoreApprovedMembers().catch(error=>console.error("Approved member restore failed:",error.message));
 every(30000,"Approved member restore",restoreApprovedMembers);
 every(30000,"Whitelist channel visibility",keepWhitelistChannelHidden);
 every(30000,"Channel lock",keepChannelsLocked);
 // Publish website-created training notices and careers straight away.
 await publishPendingTrainingNotices().catch(error=>console.error("Initial training notice publish failed:",error.message));
 await publishPendingRecruitmentOpportunities().catch(error=>console.error("Initial recruitment publish failed:",error.message));
 await keepChannelsLocked().catch(error=>console.error("Channel lock failed:",error.message));
 every(15000,"Whitelist approval scan",processApprovedApplications);
 every(10000,"Pending nickname sync",processPendingNicknameUpdates);
 every(10000,"Training notice publish",publishPendingTrainingNotices);
 every(30000,"Training notice refresh scan",refreshChangedTrainingNotices);
 every(10000,"Recruitment opportunity publish",publishPendingRecruitmentOpportunities);
 every(60000,"Whitelist reviewer role sync",syncWhitelistReviewerRole);
 every(60000,"Training notice role sync",syncTrainingNoticeCreatorRoles);
 every(60000,"Recruitment creator role sync",syncRecruitmentCreatorRoles);
});

client.on(Events.GuildMemberAdd,member=>{
 if(member.guild.id!==process.env.DISCORD_GUILD_ID||member.user.bot)return;
 welcomeBackMember(member).then(approved=>{
  if(!approved)console.log("New member joined; no number assigned until website whitelist approval:",member.id);
 }).catch(error=>console.error("Rejoin restore failed, the scan will retry:",member.id,error.message));
});

client.on(Events.InteractionCreate,async interaction=>{
 if(interaction.isButton()){
  try{if(await handleTrainingButton(interaction))return;}catch(error){console.error("Training button failed:",error);if(!interaction.replied)await interaction.reply({content:"Something went wrong. Please contact LCFMS management.",ephemeral:true}).catch(()=>{});}
  return;
 }
 if(!interaction.isChatInputCommand())return;
 try{
  if(interaction.commandName==="whitelist-setup")return await handleWhitelistSetup(interaction);
  if(interaction.commandName!=="member")return;
  const record=await getMemberRecord(interaction.user.id);
  if(!record||!record.member_number){
   return interaction.reply({content:"You don't have an LCFMS member number yet. Submit your whitelist application on the LCFMS website. A number is assigned only after an authorised manager approves it.",ephemeral:true});
  }
  return interaction.reply({content:`Your LCFMS member number is **[${formatMemberNumber(record.member_number)}]**.`,ephemeral:true});
 }catch(error){
  console.error(error);
  const reply={content:"Something went wrong. Please contact LCFMS management.",ephemeral:true};
  if(interaction.deferred&&!interaction.replied)return interaction.editReply({content:"Something went wrong: "+String(error.message).slice(0,1500)});
  if(interaction.replied||interaction.deferred)return interaction.followUp(reply);
  return interaction.reply(reply);
 }
});

client.login(process.env.DISCORD_BOT_TOKEN);
