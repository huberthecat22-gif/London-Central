require("dotenv").config();
const { Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const { createClient } = require("@supabase/supabase-js");

const required=["DISCORD_BOT_TOKEN","DISCORD_CLIENT_ID","DISCORD_GUILD_ID","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY"];
for(const key of required) if(!process.env[key]) throw new Error("Missing environment variable: "+key);

const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers]});
const commands=[
 new SlashCommandBuilder().setName("member").setDescription("Check your LCFMS member number")
].map(c=>c.toJSON());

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
 const nickname=(`[${String(record.member_number).padStart(4,"0")}] ${record.custom_prefix?record.custom_prefix+" ":""}${displayName}${record.custom_suffix?" "+record.custom_suffix:""}`).slice(0,32);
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

// Keep Supabase's reviewer roster in sync with the configured Discord role.
async function syncTrainingNoticeCreatorRoles(){
 const roleIds=["1562514652297035787","1562514998146764810","1562514757259632821"];
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 await guild.members.fetch();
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
 const roleIds=["1562229509791678514","1562519700028657845","1568036085601411083","1568036518709305444","1568036745994444831","1562524241935474789","1562244907119280128","1562244660863180974","1562229847806189578","1568036958779736124","1568037032721383544","1568037096789123173","1568037156851556392","1562519805968252998","1562520367094964224","1562520546984591450","1568037960304173217","1568038069800665239","1568038554406486087","1568038490451611648","1568038612115783730","1568038675181346837","1568038735730184243","1568038833000423444","1568038876495347854","1568038914722365470","1568038975204233287","1562502975199518823"];
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);await guild.members.fetch();const creators=[];
 for(const member of guild.members.cache.values()){if(member.user.bot)continue;for(const roleId of roleIds)if(member.roles.cache.has(roleId))creators.push({discord_user_id:member.id,role_id:roleId,synced_at:new Date().toISOString()});}
 const {error:delError}=await db.from("discord_recruitment_creators").delete().not("discord_user_id","is",null);if(delError)throw delError;
 if(creators.length){const {error}=await db.from("discord_recruitment_creators").upsert(creators,{onConflict:"discord_user_id,role_id"});if(error)throw error;}
 console.log("Recruitment creator roles synced:",creators.length);
}

async function syncWhitelistReviewerRole(){
 const roleId=process.env.DISCORD_WHITELIST_REVIEW_ROLE_ID || "1572689837176131696";
 const guildId=process.env.DISCORD_GUILD_ID;
 if(!roleId) return;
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
 const {error:deleteError}=await db.from("discord_whitelist_reviewers").delete().eq("role_id",roleId);
 if(deleteError) throw deleteError;
 if(reviewers.length){
  const {error:insertError}=await db.from("discord_whitelist_reviewers").upsert(reviewers,{onConflict:"discord_user_id"});
  if(insertError) throw insertError;
 }
 console.log("Whitelist reviewer role synced:",reviewers.length,"members");
}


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
function trainingSignupUrl(id){return "https://lcfms.vercel.app/#training-signup/"+encodeURIComponent(id);}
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

const RECRUITMENT_CHANNEL_ID="1563251030567682068";
function recruitmentDiscordEmbed(opportunity){
 const now=Date.now();
 const opensAt=opportunity.opens_at?new Date(opportunity.opens_at).getTime():NaN;
 const closesAt=opportunity.closes_at?new Date(opportunity.closes_at).getTime():NaN;
 const opens=Number.isFinite(opensAt)?Math.floor(opensAt/1000):null;
 const closes=Number.isFinite(closesAt)?Math.floor(closesAt/1000):null;
 const clip=(value,max=1024)=>{const s=String(value??"").trim()||"Not provided";return s.length>max?s.slice(0,max-1)+"…":s;};
 const questions=Array.isArray(opportunity.questions)?opportunity.questions:[];
 const description=clip(opportunity.description||"A new London Central career opportunity is available.",3800);
 const fields=[
  {name:"Application window",value:(opens?"Opens <t:"+opens+":F>":"Opening date not set")+"\n"+(closes?"Closes <t:"+closes+":F>":"Closing date not set"),inline:false},
  {name:"Prerequisites",value:clip(opportunity.prerequisites),inline:false},
  {name:"Application questions",value:clip(questions.length?questions.map((q,i)=>"**"+(i+1)+".** "+q).join("\n"):"See the FMS application form",1024),inline:false}
 ];
 return new EmbedBuilder()
  .setColor(0x3288c8)
  .setTitle(clip(opportunity.title||"Career Opportunity",256))
  .setDescription(description+"\n\n**[VIEW OPPORTUNITY & APPLY IN LCFMS](https://lcfms.vercel.app/#recruitment)**")
  .addFields(fields)
  .setFooter({text:"LONDON CENTRAL • RECRUITMENT OPPORTUNITIES"})
  .setTimestamp(Number.isFinite(opensAt)?new Date(opensAt):new Date(now));
}
function isRecruitmentOpportunityOpen(opportunity,now=Date.now()){
 const opens=new Date(opportunity.opens_at).getTime();
 const closes=new Date(opportunity.closes_at).getTime();
 return Number.isFinite(opens)&&Number.isFinite(closes)&&opens<=now&&closes>=now;
}
async function publishPendingRecruitmentOpportunities(){
 const {data:opportunities,error}=await db.from("recruitment_opportunities")
  .select("id,title,creator_name,opens_at,closes_at,prerequisites,description,questions,discord_message_id,discord_channel_id")
  .order("id",{ascending:true}).limit(100);
 if(error)throw error;
 if(!opportunities?.length)return;
 const channel=await client.channels.fetch(RECRUITMENT_CHANNEL_ID);
 if(!channel||!channel.isTextBased()||!channel.messages)throw new Error("Recruitment channel is unavailable or not a text channel.");
 const now=Date.now();
 for(const opportunity of opportunities){
  const open=isRecruitmentOpportunityOpen(opportunity,now);
  const hasMessage=!!opportunity.discord_message_id&&!!opportunity.discord_channel_id;
  try{
   // Keep closed and not-yet-open opportunities out of the Discord channel.
   if(!open){
    if(hasMessage){
     try{
      const oldChannel=await client.channels.fetch(opportunity.discord_channel_id);
      const oldMessage=oldChannel?.isTextBased()?await oldChannel.messages.fetch(opportunity.discord_message_id):null;
      if(oldMessage)await oldMessage.delete();
     }catch(deleteError){
      if(deleteError.code!==10008&&deleteError.code!==10003)throw deleteError;
     }
     const {error:clearError}=await db.from("recruitment_opportunities").update({
      discord_message_id:null,discord_channel_id:null
     }).eq("id",opportunity.id);
     if(clearError)throw clearError;
     console.log("Closed recruitment opportunity removed from Discord:",opportunity.id);
    }
    continue;
   }
   const payload={embeds:[recruitmentDiscordEmbed(opportunity)]};
   if(hasMessage){
    try{
     const oldChannel=await client.channels.fetch(opportunity.discord_channel_id);
     const oldMessage=oldChannel?.isTextBased()?await oldChannel.messages.fetch(opportunity.discord_message_id):null;
     if(oldMessage){await oldMessage.edit(payload);continue;}
    }catch(fetchError){
     if(fetchError.code!==10008&&fetchError.code!==10003)throw fetchError;
    }
   }
   const message=await channel.send(payload);
   const {error:updateError}=await db.from("recruitment_opportunities").update({
    discord_message_id:message.id,discord_channel_id:channel.id
   }).eq("id",opportunity.id);
   if(updateError)throw updateError;
   console.log("Open recruitment opportunity published to Discord:",opportunity.id,message.id);
  }catch(error){console.error("Recruitment opportunity visibility sync failed:",opportunity.id,error.message);}
 }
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
   await syncNickname(member,record);
   if(process.env.DISCORD_WHITELIST_ROLE_ID){
    const role=await guild.roles.fetch(process.env.DISCORD_WHITELIST_ROLE_ID);
    if(role&&!member.roles.cache.has(role.id)) await member.roles.add(role,"LCFMS website whitelist approved");
   }
   const {error:processedError}=await db.from("whitelist_applications")
    .update({processed_at:new Date().toISOString()}).eq("id",application.id).eq("status","approved");
   if(processedError) throw processedError;
   console.log("Whitelist application synced:",application.id,application.discord_user_id);
  }catch(error){console.error("Approved whitelist sync failed",application.id,application.discord_user_id,error.message);}
 }
}

client.once(Events.ClientReady,async ready=>{
 console.log("LCFMS bot online as "+ready.user.tag);
 const rest=new REST({version:"10"}).setToken(process.env.DISCORD_BOT_TOKEN);
 await rest.put(Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID,process.env.DISCORD_GUILD_ID),{body:commands});
 const guild=await client.guilds.fetch(process.env.DISCORD_GUILD_ID);
 // Existing records are only synced; no number is created just because someone joined.
 for(const member of guild.members.cache.values()){
  if(member.user.bot) continue;
  try{
   const record=await getMemberRecord(member.id);
   if(record&&record.member_number) await syncNickname(member,record);
  }catch(error){console.error("Existing member sync failed",member.id,error.message);}
 }
 await processApprovedApplications();
 await syncWhitelistReviewerRole().catch(error=>console.error("Whitelist reviewer role sync failed:",error.message));
 await syncTrainingNoticeCreatorRoles().catch(error=>console.error("Training notice role sync failed:",error.message));
 await syncRecruitmentCreatorRoles().catch(error=>console.error("Recruitment creator role sync failed:",error.message));
 setInterval(()=>processApprovedApplications().catch(error=>console.error("Whitelist approval scan failed",error.message)),15000);
 setInterval(()=>processPendingNicknameUpdates().catch(error=>console.error("Pending nickname sync failed",error.message)),10000);
 // Publish website-created training notices to the configured Discord channel.
 await publishPendingTrainingNotices().catch(error=>console.error("Initial training notice publish failed:",error.message));
 await publishPendingRecruitmentOpportunities().catch(error=>console.error("Initial recruitment publish failed:",error.message));
 setInterval(()=>refreshChangedTrainingNotices().catch(error=>console.error("Training notice refresh scan failed:",error.message)),30000);
 setInterval(()=>publishPendingTrainingNotices().catch(error=>console.error("Training notice publish failed:",error.message)),10000);
 setInterval(()=>publishPendingRecruitmentOpportunities().catch(error=>console.error("Recruitment opportunity publish failed:",error.message)),10000);
 setInterval(()=>syncWhitelistReviewerRole().catch(error=>console.error("Whitelist reviewer role sync failed:",error.message)),60000);
 setInterval(()=>syncTrainingNoticeCreatorRoles().catch(error=>console.error("Training notice role sync failed:",error.message)),60000);
 setInterval(()=>syncRecruitmentCreatorRoles().catch(error=>console.error("Recruitment creator role sync failed:",error.message)),60000);
});

client.on(Events.GuildMemberAdd,member=>{
 if(member.guild.id!==process.env.DISCORD_GUILD_ID||member.user.bot)return;
 console.log("New member joined; no number assigned until website whitelist approval:",member.id);
});

client.on(Events.InteractionCreate,async interaction=>{
 if(interaction.isButton()){
  try{if(await handleTrainingButton(interaction))return;}catch(error){console.error("Training button failed:",error);if(!interaction.replied)await interaction.reply({content:"Something went wrong. Please contact LCFMS management.",ephemeral:true}).catch(()=>{});}
  return;
 }
 if(!interaction.isChatInputCommand())return;
 try{
  if(interaction.commandName!=="member")return;
  const record=await getMemberRecord(interaction.user.id);
  if(!record||!record.member_number){
   return interaction.reply({content:"You don't have an LCFMS member number yet. Submit your whitelist application on the LCFMS website. A number is assigned only after an authorised manager approves it.",ephemeral:true});
  }
  return interaction.reply({content:`Your LCFMS member number is **[${String(record.member_number).padStart(4,"0")}]**.`,ephemeral:true});
 }catch(error){
  console.error(error);
  const reply={content:"Something went wrong. Please contact LCFMS management.",ephemeral:true};
  if(interaction.replied||interaction.deferred)return interaction.followUp(reply);
  return interaction.reply(reply);
 }
});

client.login(process.env.DISCORD_BOT_TOKEN);
