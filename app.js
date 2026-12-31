const $ = (s) => document.querySelector(s);
const cfg = window.LCFMS_CONFIG || {};
const configured = typeof cfg.SUPABASE_URL === "string" && cfg.SUPABASE_URL.startsWith("https://") &&
  typeof cfg.SUPABASE_ANON_KEY === "string" && cfg.SUPABASE_ANON_KEY.length > 10;
let supabaseClient = null;
let currentUser = null;
let currentProfileRole = null;
let currentCanReviewWhitelist = false;
let currentAccessState = "unknown";
let staffLoginMode = false;
if (configured && window.supabase) supabaseClient = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

// Each tab has its own address, e.g. /careers or /training. Home is /.
const PAGE_SLUGS={dashboard:"",recruitment:"careers",announcements:"notices"};
function pageFromAddress(){
  let slug=location.pathname.replace(/^\/+|\/+$/g,"").toLowerCase();
  if(!slug&&/^#(recruitment|careers|training)$/.test(location.hash))slug=location.hash.slice(1);
  if(slug==="careers"||slug==="carrers")slug="recruitment";
  if(slug==="notices")slug="announcements";
  return slug&&document.getElementById("page-"+slug)?slug:null;
}
// Remember the tab someone asked for, so they still land on it after signing in.
function rememberPage(page){try{page?sessionStorage.setItem("lcfms_page",page):sessionStorage.removeItem("lcfms_page");}catch(_){}}
function wantedPage(){try{return pageFromAddress()||sessionStorage.getItem("lcfms_page");}catch(_){return pageFromAddress();}}
if(pageFromAddress())rememberPage(pageFromAddress());
function updateAddress(page,mode){
  if(mode==="none"||location.hash.startsWith("#training-signup/"))return;
  const path="/"+(PAGE_SLUGS[page]??page);
  if(location.pathname===path&&!location.hash)return;
  history[mode==="replace"?"replaceState":"pushState"]({},"",path+location.search);
}

function message(text) { $("#login-message").textContent = text || ""; }
function showPublicView(view) {
  ["public-home","public-whitelist","login"].forEach(id => $("#"+id).classList.toggle("hidden", id !== view));
}
$("#open-whitelist").addEventListener("click",()=>showPublicView("public-whitelist"));
function renderAccessOptions(state){
  currentAccessState=state;
  $("#verify-discord").classList.toggle("hidden",state!=="unknown");
  $("#open-whitelist").classList.toggle("hidden",state!=="whitelist");
  $("#open-signin").classList.toggle("hidden",!["member","staff","owner"].includes(state));
  $("#open-signup").classList.remove("hidden");
  $("#access-message").textContent=state==="whitelist"?"Your Discord account is not yet fully whitelisted. Submit your application here.":state==="member"?"Your whitelist is approved. Sign in to access the FMS.":state==="staff"||state==="owner"?"Your whitelist is approved and your Discord ID is authorised for staff access.":"Verify with the Discord account you use in the London Central server.";
}
async function beginDiscordVerification(){
  const button=$("#verify-discord"), status=$("#access-message");
  try {
    if(!supabaseClient){status.textContent="Connection unavailable: Supabase configuration or library is missing. Please contact LCFMS management.";return;}
    button.disabled=true;button.textContent="Connecting to Discord…";
    status.textContent="Opening Discord authorisation…";
    const {data,error}=await supabaseClient.auth.signInWithOAuth({
      provider:"discord",
      options:{redirectTo:window.location.origin+"/",skipBrowserRedirect:false}
    });
    if(error) throw error;
    if(data?.url) window.location.assign(data.url);
    else {status.textContent="Discord sign-in could not start. Check the Discord provider settings in Supabase.";button.disabled=false;button.textContent="Verify with Discord";}
  } catch(error) {
    console.error("LCFMS Discord verification error:",error);
    status.textContent="Discord verification could not start: "+(error?.message||"Unknown error")+". Please try again or contact management.";
    button.disabled=false;button.textContent="Verify with Discord";
  }
}
window.beginDiscordVerification=beginDiscordVerification;
const verifyButton=$("#verify-discord");
if(verifyButton){
 verifyButton.addEventListener("click",beginDiscordVerification);
 verifyButton.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();beginDiscordVerification();}});
}
$("#open-signup").addEventListener("click",()=>{staffLoginMode=true;showPublicView("login");$("#discord-login").classList.add("hidden");$("#staff-email-login").open=true;message("");});
$("#open-signin").addEventListener("click",async()=>{
  staffLoginMode=false;
  $("#staff-email-login").open=false;
  message("");
  if(!supabaseClient){showPublicView("login");return;}
  const {data:{session}}=await supabaseClient.auth.getSession();
  const signedInUser=session?.user||currentUser;
  if(signedInUser?.app_metadata?.provider==="discord"){
    await loadProfile(signedInUser,true,false);
    return;
  }
  showPublicView("login");
  $("#discord-login").classList.remove("hidden");
});
$("#back-login-home").addEventListener("click",()=>{staffLoginMode=false;$("#discord-login").classList.remove("hidden");showPublicView("public-home");});
$("#back-public-home").addEventListener("click",()=>showPublicView("public-home"));
$("#public-whitelist-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const status=$("#public-whitelist-message");
  status.textContent="";
  if(!supabaseClient){status.textContent="Whitelist submissions are temporarily unavailable. Please try again later.";return;}
  const roblox=$("#public-roblox").value.trim();
  const discord=$("#public-discord").value.trim();
  if(!roblox||!discord){status.textContent="Please enter both usernames.";return;}
  if(!/^[a-zA-Z0-9_]{3,20}$/.test(roblox)){status.textContent="Please enter a valid Roblox username.";return;}
  const submit=$("#public-whitelist-form button[type=submit]");
  submit.disabled=true;submit.textContent="Checking…";
  const {data,error}=await supabaseClient.rpc("lcfms_submit_public_whitelist",{
    p_roblox_username:roblox,
    p_discord_contact:discord,
    p_discord_user_id:$("#public-discord-id").value.trim()
  });
  submit.disabled=false;submit.textContent="Submit Whitelist";
  if(error){status.textContent="We couldn't submit your request: "+error.message;return;}
  if(data==="already_whitelisted"){
    status.textContent="You are already whitelisted! You do not need to apply again. Please sign in using your Discord account.";
    return;
  }
  if(data==="already_submitted"){
    status.textContent="An application for this Roblox username or Discord account is already pending. Please wait for staff to review it.";
    return;
  }
  $("#public-whitelist-form").reset();
  status.textContent="Your whitelist request has been submitted. Staff will review it manually.";
});
function showPortal(profile, canReviewWhitelist) {
  const isPlayer = profile.role === "player";
  document.querySelectorAll(".player-hidden").forEach(el => el.classList.toggle("hidden", isPlayer));
  document.querySelectorAll(".owner-only").forEach(el => el.classList.toggle("hidden", profile.role !== "owner"));
  document.querySelectorAll(".reviewer-only").forEach(el => el.classList.toggle("hidden", !canReviewWhitelist));
  $("#page-member-numbers").classList.toggle("hidden", profile.role !== "owner");
  $("#page-staff").classList.toggle("hidden", isPlayer);
  $("#page-whitelist").classList.toggle("hidden", !canReviewWhitelist);
  $("#public-home").classList.add("hidden");
  $("#public-whitelist").classList.add("hidden");
  $("#login").classList.add("hidden");
  $("#portal").classList.remove("hidden");
  if (profile.role === "owner" && (!profile.display_name || profile.display_name === "LCFMS Owner")) profile = { ...profile, display_name: "[MR1] D. Cross" };
  $("#hello").textContent = `Welcome, ${profile.display_name || (isPlayer ? "LCFMS member" : "LCFMS staff")}`;
  $("#user-name").textContent = profile.display_name || (isPlayer ? "Whitelisted member" : "Staff member");
  $("#rank-pill").textContent = profile.rank_name || (isPlayer ? "Whitelisted Member" : "Approved staff");
  renderFmsNotifications([{title:"Welcome to London Central",body:"You are signed in to the London Central Force Management System."}]);
  if ($("#today")) $("#today").textContent = new Intl.DateTimeFormat("en-GB", { dateStyle: "full" }).format(new Date());
  setupTrainingNoticeAccess();
  loadTrainingNotices();
  document.querySelectorAll(".fms-add").forEach(el=>el.classList.toggle("hidden",!fmsCanManage()));
  const startPage = wantedPage() || "dashboard";
  rememberPage(null);
  showPage(startPage, "replace");
  if (canReviewWhitelist) loadWhitelistApplications();
  if (["owner","senior_management","management","staff"].includes(profile.role)) loadStaffPlayers();
}
async function showPage(page, addressMode = "push") {
  if (page === "whitelist" && !currentCanReviewWhitelist) page = "dashboard";
  if (page === "member-numbers" && currentProfileRole !== "owner") page = "dashboard";
  if (page === "staff" && !["owner","senior_management","management","staff"].includes(currentProfileRole)) page = "dashboard";
  if (page === "staff" && currentProfileRole === "player") page = "dashboard";
  updateAddress(page, addressMode);
  document.querySelectorAll(".page").forEach(el => el.classList.toggle("active", el.id === `page-${page}`));
  document.querySelectorAll("[data-page]").forEach(el => el.classList.toggle("active", el.dataset.page === page && el.classList.contains("nav-link")));
  const active = document.querySelector(`.nav-link[data-page="${page}"]`);
  $("#crumb").textContent = active ? active.textContent.trim() : page;
  $("#sidebar").classList.remove("open");
  if(page==="training"){await setupTrainingNoticeAccess();loadTrainingNotices();}
  if(page==="recruitment"){await setupRecruitmentAccess();loadRecruitmentOpportunities();loadMyRecruitmentApplications();}
  if(page==="member-numbers"){await loadMemberNumbers();}
}
async function loadProfile(user, openPortal = false, staffOnly = false) {
  currentUser = user;
  // For Discord OAuth members, securely provision/refresh their profile from the
  // Discord identity in their verified Supabase session. The RPC checks whitelist status.
  if (user.app_metadata?.provider === "discord") {
    const { error: syncError } = await supabaseClient.rpc("lcfms_sync_discord_member_profile");
    if (syncError) {
      const {data: accessState, error: stateError} = await supabaseClient.rpc("lcfms_get_public_access_state");
      if (!stateError && accessState === "whitelist") {
        currentUser=user; renderAccessOptions("whitelist"); showPublicView("public-home"); return;
      }
      message(stateError ? "We could not verify your Discord access. Please try again." : "Your Discord access could not be confirmed. Contact LCFMS management.");
      return;
    }
  }
  const { data, error } = await supabaseClient.from("profiles")
    .select("display_name,rank_name,role,access_status").eq("id", user.id).single();
  if (error || !data || data.access_status !== "approved") {
    await supabaseClient.auth.signOut();
    message("Your account is awaiting approval or is not authorised. Contact LCFMS management.");
    return;
  }
  const staffRoles = ["owner","senior_management","management","staff"];
  if (staffOnly && !staffRoles.includes(data.role)) {
    await supabaseClient.auth.signOut();
    currentUser = null;
    message("Staff access denied. Your account does not have an authorised LCFMS staff role.");
    return;
  }
  currentProfileRole = data.role;
  const { data: reviewPermission } = await supabaseClient.rpc("lcfms_can_review_whitelist");
  currentCanReviewWhitelist = reviewPermission === true;
  if (!openPortal && user.app_metadata?.provider === "discord") {
    const {data: accessState,error:stateError}=await supabaseClient.rpc("lcfms_get_public_access_state");
    if(stateError){message("Could not verify your access options: "+stateError.message);return;}
    currentUser=user; renderAccessOptions(accessState); showPublicView("public-home"); return;
  }
  showPortal(data, currentCanReviewWhitelist);
}
const discordLoginButton = $("#discord-login");
if (discordLoginButton) discordLoginButton.addEventListener("click", async () => {
  if (!supabaseClient) { message("Database connection is not configured. Check config.js."); return; }
  discordLoginButton.disabled = true;
  discordLoginButton.textContent = "Connecting to Discord…";
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: "discord",
    options: { redirectTo: window.location.origin + "/" }
  });
  if (error) {
    message("Discord sign-in failed: " + error.message);
    discordLoginButton.disabled = false;
    discordLoginButton.textContent = "Continue with Discord";
  }
});
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault(); message("");
  if (!supabaseClient) { message("Database connection is not configured. Check config.js."); return; }
  const { data, error } = await supabaseClient.auth.signInWithPassword({
    email: $("#email").value.trim(), password: $("#password").value
  });
  if (error) { message(error.message); return; }
  await loadProfile(data.user, false, staffLoginMode);
});
document.querySelectorAll("[data-page]").forEach(button => button.addEventListener("click", () => showPage(button.dataset.page)));
$("#mobile-menu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
function closeNavGroups(except){document.querySelectorAll(".nav-group.open").forEach(g=>{if(g!==except){g.classList.remove("open");g.querySelector(".nav-drop-toggle")?.setAttribute("aria-expanded","false");}});}
document.querySelectorAll(".nav-drop-toggle").forEach(btn=>btn.addEventListener("click",e=>{e.stopPropagation();const g=btn.closest(".nav-group");closeNavGroups(g);const open=g.classList.toggle("open");btn.setAttribute("aria-expanded",String(open));}));
document.querySelectorAll(".nav-drop .nav-link").forEach(btn=>btn.addEventListener("click",()=>closeNavGroups()));
document.addEventListener("click",()=>closeNavGroups());
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeNavGroups();});
async function performFmsLogout(){
  if(!supabaseClient){showPublicView("public-home");return;}
  const isDiscordPlayer=currentUser?.app_metadata?.provider==="discord"&&currentProfileRole==="player";
  if(isDiscordPlayer&&!window.confirm("Are you sure you want to Log Out? You will have to re-whitelist before you can access the FMS again."))return;
  if(isDiscordPlayer){
    const {error}=await supabaseClient.rpc("lcfms_player_logout_and_revoke");
    if(error){window.alert("Could not revoke whitelist access: "+error.message+"\nYou have not been logged out.");return;}
  }
  const {error:signOutError}=await supabaseClient.auth.signOut();
  if(signOutError){window.alert("Could not complete sign out: "+signOutError.message);return;}
  currentUser=null;currentProfileRole=null;currentCanReviewWhitelist=false;staffLoginMode=false;
  rememberPage(null);history.replaceState({},"","/");
  $("#portal").classList.add("hidden");$("#password").value="";
  renderAccessOptions("unknown");showPublicView("public-home");
}
$("#signout").addEventListener("click",performFmsLogout);
(async () => {
  if (!configured || !window.supabase) { message("Setup required: check the Supabase project URL and publishable key in config.js."); return; }
  const { data } = await supabaseClient.auth.getSession();
  if (data.session) {
    currentUser=data.session.user;
    await loadProfile(data.session.user,!!wantedPage());
    await handleDiscordOAuthCallback(data.session);
  } else {
    renderAccessOptions("unknown");
    await handleDiscordOAuthCallback(null);
  }
})();

function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
async function loadWhitelistApplications(){
 const host=$("#whitelist-list"); if(!host||!supabaseClient||!currentUser)return;
 host.textContent="Loading whitelist applications…";
 const {data,error}=await supabaseClient.from("whitelist_applications").select("id,discord_user_id,discord_contact,roblox_username,status,submitted_at,review_note,answers").order("submitted_at",{ascending:false}).limit(100);
 if(error){host.textContent="Could not load applications: "+error.message;return;}
 const rows=data||[], n=s=>rows.filter(r=>r.status===s).length;
 $("#whitelist-pending-count").textContent=n("pending");$("#whitelist-approved-count").textContent=n("approved");$("#whitelist-rejected-count").textContent=n("rejected");
 if(!rows.length){host.textContent="No whitelist applications have been submitted yet.";return;}
 host.innerHTML=rows.map(r=>{
 const date=r.submitted_at?new Date(r.submitted_at).toLocaleString("en-GB"):"Date unavailable";
 const answers=r.answers&&typeof r.answers==="object"?Object.entries(r.answers).map(([k,v])=>"<div><b>"+esc(k)+":</b> "+esc(v)+"</div>").join(""):"";
 const actions=r.status==="pending"?'<div class="whitelist-actions"><button class="primary" data-review="approved" data-id="'+esc(r.id)+'">Approve</button><button class="review-reject" data-review="rejected" data-id="'+esc(r.id)+'">Reject</button></div>':"";
 return '<article class="whitelist-card"><div class="whitelist-top"><div><h3>'+esc(r.roblox_username)+'</h3><small>Discord: '+esc(r.discord_contact||r.discord_user_id||"Not supplied")+' · '+esc(date)+'</small></div><span class="whitelist-status status-'+esc(r.status)+'">'+esc(r.status)+'</span></div>'+(answers?'<div class="whitelist-answers">'+answers+'</div>':"")+(r.review_note?'<p class="review-note">Review note: '+esc(r.review_note)+'</p>':"")+actions+'</article>';
 }).join("");
 host.querySelectorAll("[data-review]").forEach(btn=>btn.addEventListener("click",async()=>{
 const decision=btn.dataset.review, note=window.prompt(decision==="approved"?"Optional approval note:":"Reason for rejection:");if(note===null)return;btn.disabled=true;
 const {data:saved,error:e}=await supabaseClient.from("whitelist_applications").update({status:decision,reviewed_by:currentUser.id,reviewed_at:new Date().toISOString(),review_note:note.trim()||null}).eq("id",btn.dataset.id).eq("status","pending").select("id");
 if(e){window.alert("Could not save review: "+e.message);btn.disabled=false;return;}
 if(!saved?.length){window.alert("This application was NOT saved. Either your account is not allowed to review it, or someone else already decided it. Refresh and check its status.");await loadWhitelistApplications();return;}
 const row=rows.find(x=>x.id===btn.dataset.id);
 if(row?.discord_user_id){const {error:me}=await supabaseClient.from("discord_members").update({whitelist_status:decision,updated_at:new Date().toISOString()}).eq("discord_user_id",row.discord_user_id);if(me)window.alert("Decision saved; member status update failed: "+me.message);}
 await loadWhitelistApplications();
 }));
}
const refreshWhitelist=$("#refresh-whitelist");if(refreshWhitelist)refreshWhitelist.addEventListener("click",loadWhitelistApplications);

async function loadMemberNumbers(){
 const host=$("#member-number-list");
 if(!host)return;
 if(!supabaseClient){host.textContent="Database connection is not configured. Check config.js.";return;}
 if(!currentUser){host.textContent="Please sign in again to load member records.";return;}
 if(currentProfileRole!=="owner"){host.textContent="Only the LCFMS Owner can view the member register.";return;}
 host.textContent="Loading member records…";
 try{
  const {data,error}=await supabaseClient.rpc("lcfms_owner_list_member_numbers");
  if(error){
   console.error("Member number register RPC failed:",error);
   host.textContent="Could not load member records: "+(error.message||"Unknown database error");
   return;
  }
  const rows=Array.isArray(data)?data:[];
  if(!rows.length){
   host.textContent="No approved whitelisted members were returned. Check that approved members exist in discord_members and have whitelist_status = approved.";
   return;
  }
  host.classList.remove("empty-state");
  host.innerHTML='<div class="member-number-table">'+rows.map(m=>{
   const display=m.discord_display_name||m.discord_username||"Discord member";
   const username=m.discord_username||"Username unavailable";
   const number=m.member_number||"";
   return '<div class="member-number-row"><div><b>'+esc(display)+'</b><small>'+esc(username)+' · '+esc(m.discord_user_id)+'</small></div><label>Member number<input class="member-number-input" data-member-id="'+esc(m.discord_user_id)+'" maxlength="12" value="'+esc(number)+'" autocomplete="off" pattern="[A-Za-z0-9]{1,12}"></label><button class="primary" data-save-member-number="'+esc(m.discord_user_id)+'" type="button">Save</button></div>';
  }).join("")+'</div>';
  host.querySelectorAll("[data-save-member-number]").forEach(button=>button.addEventListener("click",async()=>{
   const id=button.dataset.saveMemberNumber;
   const input=host.querySelector('.member-number-input[data-member-id="'+CSS.escape(id)+'"]');
   const value=(input?.value||"").trim().toUpperCase();
   if(!/^[A-Z0-9]{1,12}$/.test(value)){window.alert("Use 1 to 12 letters or numbers, with no spaces or symbols.");return;}
   button.disabled=true;button.textContent="Saving…";
   const {error:saveError}=await supabaseClient.rpc("lcfms_owner_set_member_number",{p_discord_user_id:id,p_new_member_number:value});
   if(saveError){window.alert("Could not change member number: "+saveError.message);button.disabled=false;button.textContent="Save";return;}
   await loadMemberNumbers();
  }));
 }catch(err){
  console.error("Member number register failed:",err);
  host.textContent="Could not load member records: "+(err?.message||String(err));
 }
}
const refreshMemberNumbers=$("#refresh-member-numbers");
if(refreshMemberNumbers)refreshMemberNumbers.addEventListener("click",()=>loadMemberNumbers());
async function loadStaffPlayers(){
 const host=$("#staff-player-list");
 if(!host||!supabaseClient||!["owner","senior_management","management","staff"].includes(currentProfileRole))return;
 host.textContent="Loading player accounts…";
 const {data,error}=await supabaseClient.rpc("lcfms_staff_list_players");
 if(error){host.textContent="Could not load players: "+error.message;return;}
 if(!data?.length){host.textContent="No registered player accounts found.";return;}
 host.classList.remove("empty-state");
 host.innerHTML='<div class="member-number-table">'+data.map(p=>'<div class="member-number-row staff-player-row"><div><b>'+esc(p.display_name||"FMS Player")+'</b><small>'+esc(p.roblox_username||"Roblox name not recorded")+' · '+esc(p.discord_user_id||"Discord ID unavailable")+'</small><small>Status: '+esc(p.access_status||"unknown")+'</small></div><label>FMS display name<input class="staff-player-name" data-player-id="'+esc(p.id)+'" maxlength="60" value="'+esc(p.display_name||"")+'" autocomplete="off"></label><div class="staff-player-actions"><button class="primary" type="button" data-save-player="'+esc(p.id)+'">Save name</button><button class="review-reject" type="button" data-kick-player="'+esc(p.id)+'">Kick from FMS</button></div></div>').join("")+'</div>';
 host.querySelectorAll("[data-save-player]").forEach(button=>button.addEventListener("click",async()=>{
  const id=button.dataset.savePlayer,input=host.querySelector('.staff-player-name[data-player-id="'+CSS.escape(id)+'"]'),name=(input?.value||"").trim();
  if(!name||name.length>60){window.alert("Enter a name between 1 and 60 characters.");return;}
  button.disabled=true;button.textContent="Saving…";
  const {error:saveError}=await supabaseClient.rpc("lcfms_staff_update_player_name",{p_player_id:id,p_display_name:name});
  if(saveError){window.alert("Could not update player name: "+saveError.message);button.disabled=false;button.textContent="Save name";return;}
  await loadStaffPlayers();
 }));
 host.querySelectorAll("[data-kick-player]").forEach(button=>button.addEventListener("click",async()=>{
  const id=button.dataset.kickPlayer;
  if(!window.confirm("Kick this player from LCFMS? Their approved whitelist access will be revoked and they must submit a new whitelist application to return."))return;
  button.disabled=true;button.textContent="Kicking…";
  const {error:kickError}=await supabaseClient.rpc("lcfms_staff_kick_player",{p_player_id:id});
  if(kickError){window.alert("Could not kick player: "+kickError.message);button.disabled=false;button.textContent="Kick from FMS";return;}
  await loadStaffPlayers();
 }));
}
const refreshStaffPlayers=$("#refresh-staff-players");
if(refreshStaffPlayers)refreshStaffPlayers.addEventListener("click",loadStaffPlayers);

let trainingNoticeRoleAccess=false;
function signedInDiscordId(){
 const u=currentUser||{};
 const discordIdentity=(u.identities||[]).find(identity=>identity.provider==="discord");
 const identityData=discordIdentity?.identity_data||{};
 return String(
  u.app_metadata?.provider_id||
  u.user_metadata?.provider_id||
  identityData.sub||
  identityData.id||
  u.user_metadata?.sub||
  u.user_metadata?.id||
  ""
 );
}
function canCreateTrainingNotice(){return trainingNoticeRoleAccess || ["owner","senior_management","management","staff"].includes(currentProfileRole);}
async function setupTrainingNoticeAccess(){
 const discordId=signedInDiscordId();
 trainingNoticeRoleAccess=false;
 if(discordId&&supabaseClient){
  const {data,error}=await supabaseClient.from("discord_training_notice_creators").select("discord_user_id").eq("discord_user_id",discordId).limit(1);
  if(error)console.error("Training role access check failed:",error.message);
  trainingNoticeRoleAccess=!!data?.length;
 }
 const button=$("#create-training-notice");
 if(button)button.classList.toggle("hidden",!canCreateTrainingNotice());
}
async function loadTrainingNotices(){
 const host=$("#training-list");if(!host||!supabaseClient)return;
 host.textContent="Loading training notices…";
 const {data,error}=await supabaseClient.from("training_notices").select("id,module_name,training_date,training_time,prerequisites,maximum_trainees,trainers,observers,observers_na,location,created_at").order("training_date",{ascending:true}).order("training_time",{ascending:true});
 if(error){host.textContent="Could not load training notices: "+error.message;$("#open-training-count").textContent="—";return;}
 const upcoming=(data||[]).filter(n=>{const start=new Date((n.training_date||"")+"T"+(n.training_time||"00:00"));return !Number.isNaN(start.getTime())&&start.getTime()>=Date.now();});
 $("#open-training-count").textContent=String(upcoming.length);
 if(!data?.length){host.textContent="No training notices have been published yet.";return;}
 host.classList.remove("empty-state");
 host.innerHTML=data.map(n=>'<article class="training-notice-card"><div class="training-notice-title"><span>TRAINING NOTICE</span><h3>'+esc(n.module_name)+'</h3></div><div class="training-notice-details">'+[
 ["Date",n.training_date?new Date(n.training_date+"T00:00:00").toLocaleDateString("en-GB"):"—"],
 ["Time",n.training_time||"—"],
 ["Prerequisites",n.prerequisites||"None stated"],
 ["Maximum trainees",n.maximum_trainees],
 ["Trainer(s)",n.trainers],
 ["Observer(s)",n.observers_na?"N/A":(n.observers||"Not specified")],
 ["Location for training",n.location||"Waiting Room"]
 ].map(([k,v])=>'<div class="training-detail"><b>'+esc(k)+':</b><span>'+esc(v)+'</span></div>').join("")+'</div>'+(canCreateTrainingNotice()?'<div class="training-notice-footer"><button class="review-reject" type="button" data-delete-training="'+esc(n.id)+'">Delete notice</button></div>':"")+'</article>').join("");
 host.querySelectorAll("[data-delete-training]").forEach(btn=>btn.addEventListener("click",async()=>{
  if(!canCreateTrainingNotice()||!window.confirm("Delete this training notice?"))return;
  btn.disabled=true;
  const {error:delError}=await supabaseClient.from("training_notices").delete().eq("id",btn.dataset.deleteTraining);
  if(delError){window.alert("Could not delete notice: "+delError.message);btn.disabled=false;return;}
  await loadTrainingNotices();
 }));
}
const createTrainingButton=$("#create-training-notice");
if(createTrainingButton)createTrainingButton.addEventListener("click",async()=>{
 await setupTrainingNoticeAccess();
 if(!canCreateTrainingNotice())return;
 $("#training-notice-form").classList.toggle("hidden");
});
const cancelTrainingButton=$("#cancel-training-notice");
if(cancelTrainingButton)cancelTrainingButton.addEventListener("click",()=>{$("#training-notice-form").classList.add("hidden");$("#training-notice-form").reset();$("#training-notice-form").elements.location.value="Waiting Room";});
const trainingForm=$("#training-notice-form");
if(trainingForm)trainingForm.addEventListener("submit",async event=>{
 event.preventDefault();
 const status=$("#training-form-message");
 await setupTrainingNoticeAccess();
 if(!canCreateTrainingNotice()){status.textContent="You are not authorised to publish training notices.";return;}
 if(!supabaseClient){status.textContent="Database connection is unavailable.";return;}
 const form=new FormData(trainingForm);
 const observersNA=form.get("observers_na")==="on";
 const payload={
  module_name:String(form.get("module")||"").trim(),
  training_date:String(form.get("date")||""),
  training_time:String(form.get("time")||""),
  prerequisites:String(form.get("prerequisites")||"").trim()||"None",
  maximum_trainees:Number(form.get("maximum")),
  trainers:String(form.get("trainers")||"").trim(),
  observers:String(form.get("observers")||"").trim(),
  observers_na:observersNA,
  location:String(form.get("location")||"Waiting Room").trim()||"Waiting Room",
  created_by:currentUser.id
 };
 if(observersNA)payload.observers="";
 const submit=trainingForm.querySelector('button[type="submit"]');
 submit.disabled=true;submit.textContent="Publishing…";status.textContent="";
 const {error}=await supabaseClient.from("training_notices").insert(payload);
 submit.disabled=false;submit.textContent="Publish training notice";
 if(error){status.textContent="Could not publish notice: "+error.message;return;}
 trainingForm.reset();trainingForm.elements.location.value="Waiting Room";trainingForm.classList.add("hidden");
 await loadTrainingNotices();
});
const refreshTraining=$("#refresh-training");
if(refreshTraining)refreshTraining.addEventListener("click",loadTrainingNotices);


const linkDiscordButton=$("#link-discord-reviewer");
async function startDiscordReviewerLink(){
 if(!supabaseClient||!currentUser){window.alert("Please sign in to LCFMS first.");return;}
 const {data}=await supabaseClient.auth.getSession();
 if(!data.session){window.alert("Your LCFMS session has expired. Please sign in again.");return;}
 if(linkDiscordButton){linkDiscordButton.disabled=true;linkDiscordButton.textContent="Opening Discord…";}
 try{
  const response=await fetch("/api/discord/link",{
   method:"POST",
   headers:{"Content-Type":"application/json","Authorization":"Bearer "+data.session.access_token},
   body:JSON.stringify({action:"state"})
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.state||!result.client_id||!result.redirect_uri)throw new Error(result.error||"Discord connection is not configured yet.");
  const params=new URLSearchParams({
   client_id:result.client_id,
   redirect_uri:result.redirect_uri,
   response_type:"code",
   scope:"identify guilds.members.read",
   state:result.state
  });
  window.location.href="https://discord.com/oauth2/authorize?"+params.toString();
 }catch(error){
  window.alert(error.message);
  if(linkDiscordButton){linkDiscordButton.disabled=false;linkDiscordButton.textContent="Connect Discord";}
 }
}
if(linkDiscordButton) linkDiscordButton.addEventListener("click",startDiscordReviewerLink);

async function handleDiscordOAuthCallback(session){
 const params=new URLSearchParams(window.location.search);
 const code=params.get("code"), returnedState=params.get("state"), oauthError=params.get("error");
 // Supabase handles Discord sign-in callback codes itself. Only handle the
 // separate, signed state used by the reviewer-account linking flow.
 if(!returnedState)return;
 if(!code&&!oauthError)return;
 const cleanUrl=window.location.origin+window.location.pathname;
 if(oauthError){
  window.history.replaceState({},document.title,cleanUrl);
  window.alert("Discord connection was cancelled or denied.");
  return;
 }
 if(!returnedState){
  window.history.replaceState({},document.title,cleanUrl);
  window.alert("Discord connection could not be verified. Please try again.");
  return;
 }
 window.history.replaceState({},document.title,cleanUrl);
 if(!session?.access_token){window.alert("Please sign in to LCFMS, then connect Discord again.");return;}
 if(linkDiscordButton){linkDiscordButton.disabled=true;linkDiscordButton.textContent="Connecting…";}
 try{
  const response=await fetch("/api/discord/link",{
   method:"POST",
   headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.access_token},
   body:JSON.stringify({action:"link",code,state:returnedState})
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||"Discord connection failed.");
  window.alert("Discord connected. Your reviewer access will activate when the bot completes its next role sync.");
  await loadWhitelistApplications();
 }catch(error){window.alert(error.message);}
 finally{if(linkDiscordButton){linkDiscordButton.disabled=false;linkDiscordButton.textContent="Connect Discord";}}
}


/* LCFMS operational records workbench. Data is stored in Supabase and protected by RLS. */
const FMS_MODULES={
 mdt:{title:"MDT log",fields:[["title","Officer / unit / activity"],["reference","Callsign / incident reference"],["status","Unit status","Available|En route|On scene|Busy|Off duty"],["details","Operational update and notes"]]},
 pnc:{title:"PNC record",fields:[["title","Person / vehicle / record subject"],["reference","Record reference / registration"],["status","Record status","Information|Wanted|Warning|Located|Archived"],["details","Record details, grounds and review notes"]]},
 custody:{title:"Custody record",fields:[["title","Detainee / subject"],["reference","Custody reference"],["status","Status","Booked in|In custody|Released|Transferred"],["details","Booking notes, grounds and outcome"]]},
 hr:{title:"Personnel record",fields:[["title","Member / subject"],["reference","Record reference"],["status","Status","Open|Under review|Approved|Rejected|Closed"],["details","Details and management decision"]]},
 fleet:{title:"Fleet record",fields:[["title","Vehicle / callsign"],["reference","Registration / fleet ID"],["status","Status","Available|Assigned|Under repair|Out of service"],["details","Allocation, defects or maintenance notes"]]},
 forms:{title:"Administrative form",fields:[["title","Request / form type"],["reference","Submitted by / reference"],["status","Status","Submitted|Under review|Approved|Rejected|Completed"],["details","Request details and decision"]]},
 notifications:{title:"Force notification",fields:[["title","Notification title"],["reference","Category / reference"],["status","Status","Active|Acknowledged|Archived"],["details","Notification message"]]}
};
const fmsRecords={};
function fmsCanManage(){return ["owner","senior_management","management","staff"].includes(currentProfileRole);}
function fmsEscape(v){return esc(v);}
async function loadFmsRecords(module){
 const host=$("#records-"+module);if(!host||!supabaseClient)return;
 host.textContent="Loading records…";
 const {data,error}=await supabaseClient.from("fms_records").select("id,module,title,reference,status,details,created_at,created_by").eq("module",module).order("created_at",{ascending:false}).limit(150);
 if(error){host.textContent="Could not load records: "+error.message;return;}
 fmsRecords[module]=data||[];renderFmsRecords(module);
}
function renderFmsRecords(module){
 const host=$("#records-"+module);if(!host)return;
 const query=($('[data-search="'+module+'"]')?.value||"").toLowerCase();
 const status=$('[data-filter="'+module+'"]')?.value||"";
 const rows=(fmsRecords[module]||[]).filter(r=>(!status||r.status===status)&&[r.title,r.reference,r.details,r.status].join(" ").toLowerCase().includes(query));
 if(!rows.length){host.innerHTML='<div class="fms-empty">No matching records. Use the create button to add the first record.</div>';return;}
 host.innerHTML=rows.map(r=>'<article class="fms-record"><div class="fms-record-top"><div><span class="fms-kicker">'+fmsEscape(module.toUpperCase())+' / '+fmsEscape(r.reference||"NO REFERENCE")+'</span><h3>'+fmsEscape(r.title)+'</h3></div><span class="fms-status">'+fmsEscape(r.status)+'</span></div><p>'+fmsEscape(r.details||"No additional details.")+'</p><div class="fms-record-foot"><small>'+new Date(r.created_at).toLocaleString("en-GB")+'</small>'+(fmsCanManage()?'<button class="secondary fms-update" data-id="'+fmsEscape(r.id)+'" data-module="'+module+'">Update status</button>':"")+'</div></article>').join("");
 host.querySelectorAll(".fms-update").forEach(btn=>btn.addEventListener("click",async()=>{
  const row=(fmsRecords[module]||[]).find(x=>x.id===btn.dataset.id);if(!row||!fmsCanManage())return;
  const options=FMS_MODULES[module].fields.find(x=>x[0]==="status")[2].split("|");
  const next=window.prompt("Enter status: "+options.join(", "),row.status);if(next===null)return;
  if(!options.includes(next)){window.alert("Choose one of: "+options.join(", "));return;}
  btn.disabled=true;
  const {error}=await supabaseClient.from("fms_records").update({status:next,updated_at:new Date().toISOString()}).eq("id",row.id);
  if(error){window.alert("Could not update record: "+error.message);btn.disabled=false;return;}
  await loadFmsRecords(module);
 }));
}
function openFmsRecordForm(module){
 if(!fmsCanManage()){window.alert("Only authorised staff can create or update these records.");return;}
 const def=FMS_MODULES[module];if(!def)return;
 const values={};
 for(const field of def.fields){
  let value=window.prompt(field[1]+(field[2]?" ("+field[2].split("|").join(" / ")+")":""),field[0]==="status" ? field[2].split("|")[0] : "");
  if(value===null)return;
  if(field[2]&&!field[2].split("|").includes(value)){window.alert("Invalid status. Use: "+field[2].split("|").join(", "));return;}
  values[field[0]]=value.trim();
 }
 if(!values.title){window.alert("A title is required.");return;}
 supabaseClient.from("fms_records").insert({...values,module,created_by:currentUser.id}).then(async({error})=>{
  if(error){window.alert("Could not save record: "+error.message);return;}
  await loadFmsRecords(module);
 });
}
document.querySelectorAll(".fms-add").forEach(btn=>btn.addEventListener("click",()=>openFmsRecordForm(btn.dataset.module)));
document.querySelectorAll(".fms-search").forEach(input=>input.addEventListener("input",()=>renderFmsRecords(input.dataset.search)));
document.querySelectorAll(".fms-filter").forEach(input=>input.addEventListener("change",()=>renderFmsRecords(input.dataset.filter)));
const fmsOriginalShowPage=showPage;
showPage=function(page,addressMode){fmsOriginalShowPage(page,addressMode);if(FMS_MODULES[page])loadFmsRecords(page);if(page==="cad"){cadShow("list");loadCads();}if(page==="dashboard"||page==="announcements")loadNotices();};


const RECRUITMENT_ROLE_IDS=["1562229509791678514","1562519700028657845","1568036085601411083","1568036518709305444","1568036745994444831","1562524241935474789","1562244907119280128","1562244660863180974","1562229847806189578","1568036958779736124","1568037032721383544","1568037096789123173","1568037156851556392","1562519805968252998","1562520367094964224","1562520546984591450","1568037960304173217","1568038069800665239","1568038554406486087","1568038490451611648","1568038612115783730","1568038675181346837","1568038735730184243","1568038833000423444","1568038876495347854","1568038914722365470","1568038975204233287","1562502975199518823","1568038441512607814","1568038368003235901","1568038315251212419","1568038233336455299"];
let recruitmentIsOwner=false,recruitmentCanCreate=false,recruitmentCanReview=false,recruitmentRows=[],recruitmentStatus="Open",recruitmentPage=1,recruitmentQuestions=1;
function recruitmentDiscordId(){const i=(currentUser?.identities||[]).find(x=>x.provider==="discord");return i?.identity_data?.provider_id||i?.identity_data?.sub||i?.id||currentUser?.user_metadata?.provider_id||currentUser?.user_metadata?.sub||null;}
async function setupRecruitmentAccess(){
 // The Owner can create, edit and delete. Holders of the career creator Discord roles can create.
 recruitmentIsOwner=Boolean(supabaseClient&&currentUser&&currentProfileRole==="owner");
 recruitmentCanCreate=recruitmentIsOwner;
 if(!recruitmentCanCreate&&supabaseClient&&currentUser){
  const {data,error}=await supabaseClient.rpc("lcfms_can_create_recruitment");
  if(error)console.error("Career creator permission check failed:",error.message);
  recruitmentCanCreate=data===true;
 }
 // Approved staff and the configured Discord role holders can review applications.
 recruitmentCanReview=recruitmentIsOwner||["senior_management","management","staff"].includes(currentProfileRole);
 if(!recruitmentCanReview&&supabaseClient&&currentUser){
  const {data,error}=await supabaseClient.rpc("lcfms_can_review_recruitment");
  if(error)console.error("Career reviewer permission check failed:",error.message);
  recruitmentCanReview=data===true;
 }
 $("#make-recruitment")?.classList.toggle("hidden",!recruitmentCanCreate);
 return recruitmentCanReview;
}
function recruitmentDate(v){return v?new Date(v).toLocaleString("en-GB",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}):"—";}
async function loadRecruitmentOpportunities(){const host=$("#recruitment-list");if(!host||!supabaseClient)return;host.innerHTML='<tr><td colspan="5">Loading…</td></tr>';const {data,error}=await supabaseClient.from("recruitment_opportunities").select("id,title,creator_name,opens_at,closes_at,prerequisites,description,questions").order("id",{ascending:false});if(error){host.innerHTML='<tr><td colspan="5">Could not load opportunities: '+esc(error.message)+'</td></tr>';return;}const now=Date.now();recruitmentRows=(data||[]).map(withCreatorName).filter(x=>recruitmentStatus==="Open"?(new Date(x.opens_at).getTime()<=now&&new Date(x.closes_at).getTime()>=now):(new Date(x.closes_at).getTime()<now||new Date(x.opens_at).getTime()>now));renderRecruitmentTable();}
function renderRecruitmentTable(){const host=$("#recruitment-list");if(!host)return;const q=$("#recruitment-search")?.value.toLowerCase()||"",rows=recruitmentRows.filter(x=>(x.title+" "+x.creator_name+" "+x.id).toLowerCase().includes(q)),size=Number($("#recruitment-page-size")?.value||10),pages=Math.max(1,Math.ceil(rows.length/size));recruitmentPage=Math.min(recruitmentPage,pages);const start=(recruitmentPage-1)*size,shown=rows.slice(start,start+size);host.innerHTML=shown.length?shown.map(x=>'<tr><td><button class="recruitment-view" data-recruitment-view="'+x.id+'">▣</button></td><td>'+x.id+'</td><td>'+esc(x.title)+'</td><td>'+esc(x.creator_name)+'</td><td>'+recruitmentDate(x.closes_at)+'</td></tr>').join(""):'<tr><td colspan="5">No '+recruitmentStatus.toLowerCase()+' opportunities found.</td></tr>';host.querySelectorAll("[data-recruitment-view]").forEach(b=>b.addEventListener("click",()=>openRecruitmentDetail(b.dataset.recruitmentView)));$("#recruitment-count").textContent=rows.length?'Showing '+(start+1)+' to '+Math.min(start+size,rows.length)+' of '+rows.length+' entries':"Showing 0 entries";$("#recruitment-pages").innerHTML=Array.from({length:pages},(_,i)=>'<button class="secondary '+(i+1===recruitmentPage?'active':'')+'" data-recruitment-page="'+(i+1)+'">'+(i+1)+'</button>').join("");$("#recruitment-pages").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{recruitmentPage=Number(b.dataset.recruitmentPage);renderRecruitmentTable();}));}
// Older careers were saved as "LCFMS Staff"; they are the Owner's, so show the Owner's name.
function withCreatorName(item){if(item.creator_name==="LCFMS Staff")item.creator_name="[MR1] D. Cross";return item;}
function renderApplicantQuestion(q,i){const label=esc(q.label);if(q.type==="checkbox")return '<fieldset class="recruitment-apply-question"><legend>'+label+(q.required?' <span>*</span>':'')+'</legend>'+q.options.map(option=>'<label class="recruitment-apply-option"><input type="checkbox" name="answer_'+i+'" value="'+esc(option)+'"> '+esc(option)+'</label>').join("")+'</fieldset>';return '<label class="recruitment-apply-question">'+label+(q.required?' <span>*</span>':'')+'<textarea name="answer_'+i+'" '+(q.required?'required':'')+' maxlength="2000"></textarea></label>';}
async function openRecruitmentDetail(id){
 const {data:item,error}=await supabaseClient.from("recruitment_opportunities").select("*").eq("id",id).single();if(error||!item)return;withCreatorName(item);
 const questions=normaliseRecruitmentQuestions(item.questions),host=$("#recruitment-detail"),open=new Date(item.opens_at)<=new Date()&&new Date(item.closes_at)>=new Date();
 host.innerHTML='<div class="recruitment-detail-head"><h2>Career '+item.id+' details</h2><button class="secondary" id="close-recruitment-detail">Back to opportunities</button></div><div class="recruitment-meta"><div><b>Title</b><span>'+esc(item.title)+'</span></div><div><b>Creator</b><span>'+esc(item.creator_name)+'</span></div><div><b>Deadline</b><span>'+recruitmentDate(item.closes_at)+' ('+(open?'Open':'Closed')+')</span></div></div><div class="recruitment-copy"><h3>Prerequisites</h3><div>'+esc(item.prerequisites).replace(/\n/g,"<br>")+'</div></div><div class="recruitment-copy"><h3>Description</h3><div>'+esc(item.description).replace(/\n/g,"<br>")+'</div></div>'+(open?'<form id="recruitment-apply-form" class="recruitment-apply"><h3>Application form</h3>'+questions.map(renderApplicantQuestion).join("")+'<button class="primary" type="submit">Submit application</button><p id="recruitment-apply-message" class="form-message"></p></form>':'<p class="form-message">This opportunity is not currently accepting applications.</p>')+(recruitmentIsOwner?'<div class="recruitment-admin-actions"><button class="secondary" id="recruitment-edit-opportunity">Edit opportunity</button><button class="secondary" id="recruitment-close-opportunity">Close opportunity</button><button class="review-reject" id="recruitment-delete-opportunity">Delete opportunity</button></div>':'')+(recruitmentCanReview?'<div class="recruitment-admin-actions"><button class="secondary" id="recruitment-view-applicants">View applications</button></div><div id="recruitment-applicants"></div>':'');
 host.classList.remove("hidden");host.scrollIntoView({behavior:"smooth",block:"start"});$("#close-recruitment-detail").onclick=()=>host.classList.add("hidden");$("#recruitment-edit-opportunity")?.addEventListener("click",()=>editRecruitmentOpportunity(item));
 $("#recruitment-apply-form")?.addEventListener("submit",async e=>{e.preventDefault();const f=e.currentTarget,answers={};let invalid=false;questions.forEach((q,i)=>{if(q.type==="checkbox"){const selected=[...f.querySelectorAll('input[name="answer_'+i+'"]:checked')].map(x=>x.value);if(q.required&&!selected.length)invalid=true;answers[q.label]=selected;}else{const value=String(f.elements["answer_"+i]?.value||"").trim();if(q.required&&!value)invalid=true;answers[q.label]=value;}});const message=$("#recruitment-apply-message");if(invalid){message.textContent="Please answer every required question before submitting.";return;}const button=f.querySelector('[type="submit"]');button.disabled=true;message.textContent="Submitting…";const {error}=await supabaseClient.from("recruitment_applications").insert({opportunity_id:item.id,applicant_id:currentUser.id,applicant_name:currentUser.user_metadata?.full_name||currentUser.user_metadata?.name||"Member",answers});button.disabled=false;message.textContent=error?"Application failed: "+error.message:"Application submitted successfully.";if(!error){f.reset();loadMyRecruitmentApplications();}});
 $("#recruitment-close-opportunity")?.addEventListener("click",async()=>{if(!recruitmentIsOwner)return;const {error}=await supabaseClient.from("recruitment_opportunities").update({closes_at:new Date().toISOString()}).eq("id",item.id);if(error)alert(error.message);else{host.classList.add("hidden");loadRecruitmentOpportunities();}});
 $("#recruitment-delete-opportunity")?.addEventListener("click",async()=>{if(!recruitmentIsOwner||!confirm("Delete this opportunity and its applications?"))return;const {error}=await supabaseClient.from("recruitment_opportunities").delete().eq("id",item.id);if(error)alert(error.message);else{host.classList.add("hidden");loadRecruitmentOpportunities();}});
 $("#recruitment-view-applicants")?.addEventListener("click",()=>loadRecruitmentApplicants(item.id));
}
function applicationStatusBadge(status){return '<span class="app-status app-status-'+esc(String(status||"Submitted").toLowerCase().replace(/\s+/g,"-"))+'">'+esc(status||"Submitted")+'</span>';}
function applicationCommentHtml(c){return '<div class="app-comment"><small>'+esc(c.author_name)+' • '+new Date(c.created_at).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"})+'</small><div>'+esc(c.body).replace(/\n/g,"<br>")+'</div></div>';}
// Comments for a set of applications, grouped by application id.
async function fetchApplicationComments(ids){
 const grouped={};
 if(!ids.length)return {grouped};
 const {data,error}=await supabaseClient.from("recruitment_application_comments").select("id,application_id,author_name,body,created_at").in("application_id",ids).order("created_at",{ascending:true});
 if(error){console.error("Application comments:",error.message);return {grouped,error};}
 (data||[]).forEach(c=>(grouped[c.application_id]||=[]).push(c));
 return {grouped};
}
async function loadMyRecruitmentApplications(){
 const host=$("#recruitment-my-list");if(!host||!supabaseClient||!currentUser)return;
 const {data,error}=await supabaseClient.from("recruitment_applications").select("id,status,submitted_at,answers,recruitment_opportunities(title)").eq("applicant_id",currentUser.id).order("submitted_at",{ascending:false});
 if(error){host.textContent="Could not load your applications: "+error.message;return;}
 if(!data?.length){host.innerHTML="You have not submitted any applications yet.";return;}
 const {grouped}=await fetchApplicationComments(data.map(x=>x.id));
 host.innerHTML=data.map(x=>'<div class="recruitment-my-item"><div class="recruitment-my-row"><b>'+esc(x.recruitment_opportunities?.title||"Opportunity")+'</b>'+applicationStatusBadge(x.status)+'<small>'+recruitmentDate(x.submitted_at)+'</small></div>'+(grouped[x.id]?'<div class="app-comments">'+grouped[x.id].map(applicationCommentHtml).join("")+'</div>':'')+'</div>').join("");
}
const APPLICATION_DECISIONS=["Under review","Accepted","Rejected"];
async function loadRecruitmentApplicants(id){
 const host=$("#recruitment-applicants");if(!host||!recruitmentCanReview)return;
 const {data,error}=await supabaseClient.from("recruitment_applications").select("*").eq("opportunity_id",id).order("submitted_at",{ascending:false});
 if(error){host.textContent=error.message;return;}
 const {grouped,error:commentError}=await fetchApplicationComments((data||[]).map(a=>a.id));
 host.innerHTML='<h3>Applications ('+(data?.length||0)+')</h3>'+(data||[]).map(a=>'<article class="recruitment-applicant" data-application="'+a.id+'"><b>'+esc(a.applicant_name)+'</b>'+applicationStatusBadge(a.status)+Object.entries(a.answers||{}).map(([q,v])=>'<p><strong>'+esc(q)+'</strong><br>'+(Array.isArray(v)?v.map(esc).join(", "):esc(v))+'</p>').join("")
  +'<div class="app-decisions">'+APPLICATION_DECISIONS.map(st=>'<button type="button" class="app-decision app-decision-'+st.toLowerCase().replace(/\s+/g,"-")+(a.status===st?" active":"")+'" data-status="'+st+'" aria-pressed="'+(a.status===st)+'">'+st+'</button>').join("")+'</div><p class="form-message app-decision-message" role="status"></p>'
  +'<div class="app-comments">'+(commentError?'<p class="form-message">Comments could not be loaded: '+esc(commentError.message)+'</p>':(grouped[a.id]||[]).map(applicationCommentHtml).join(""))+'</div>'
  +'<form class="app-comment-form"><textarea name="body" maxlength="2000" required placeholder="Add a comment, e.g. why it was rejected. The applicant can read this." aria-label="Comment for '+esc(a.applicant_name)+'"></textarea><button type="submit" class="secondary">Add comment</button><p class="form-message app-comment-message" role="status"></p></form></article>').join("");
 host.querySelectorAll(".app-decision").forEach(button=>button.addEventListener("click",async()=>{
  const card=button.closest("[data-application]"),message=card.querySelector(".app-decision-message"),status=button.dataset.status,buttons=card.querySelectorAll(".app-decision");
  buttons.forEach(x=>x.disabled=true);message.textContent="Saving…";
  // select() returns the changed row, so a change blocked by database permissions is not reported as saved.
  const {data:changed,error}=await supabaseClient.from("recruitment_applications").update({status}).eq("id",card.dataset.application).select("id");
  buttons.forEach(x=>x.disabled=false);
  if(error||!changed?.length){message.textContent="Could not save: "+(error?.message||"your account does not have permission to change this application.");return;}
  buttons.forEach(x=>{const on=x===button;x.classList.toggle("active",on);x.setAttribute("aria-pressed",on);});
  card.querySelector(".app-status").outerHTML=applicationStatusBadge(status);
  message.textContent="Saved: "+status+".";
  loadMyRecruitmentApplications();
 }));
 host.querySelectorAll(".app-comment-form").forEach(form=>form.addEventListener("submit",async e=>{
  e.preventDefault();
  const card=form.closest("[data-application]"),message=form.querySelector(".app-comment-message"),button=form.querySelector("button"),body=form.elements.body.value.trim();
  if(!body){message.textContent="Write a comment first.";return;}
  button.disabled=true;message.textContent="Saving…";
  const {data:saved,error}=await supabaseClient.from("recruitment_application_comments").insert({application_id:card.dataset.application,author_id:currentUser.id,author_name:currentUser.user_metadata?.full_name||currentUser.user_metadata?.name||"LCFMS Staff",body}).select("id,author_name,body,created_at").single();
  button.disabled=false;
  if(error){message.textContent="Could not add the comment: "+error.message;return;}
  card.querySelector(".app-comments").insertAdjacentHTML("beforeend",applicationCommentHtml(saved));
  form.reset();message.textContent="Comment added.";
  loadMyRecruitmentApplications();
 }));
}
$("#make-recruitment")?.addEventListener("click",async()=>{await setupRecruitmentAccess();if(!recruitmentCanCreate)return;if(recruitmentEditingId!==null)resetRecruitmentForm();else if(!recruitmentQuestionItems.length)setRecruitmentQuestions([]);$("#recruitment-create-form").classList.remove("hidden");});
$("#cancel-recruitment")?.addEventListener("click",()=>{$("#recruitment-create-form").classList.add("hidden");resetRecruitmentForm();});
// The same form creates and edits: recruitmentEditingId is set while editing.
let recruitmentEditingId=null;
const CAREER_CREATOR_NAME="[MR1] D. Cross";
let recruitmentQuestionItems=[];
function normaliseRecruitmentQuestions(questions){
 return (Array.isArray(questions)?questions:[]).map(q=>typeof q==="string"?{type:"text",label:q,required:true,options:[]}:{type:q?.type==="checkbox"?"checkbox":"text",label:String(q?.label||q?.question||""),required:q?.required!==false,options:Array.isArray(q?.options)?q.options.map(String).filter(Boolean):[]}).filter(q=>q.label.trim());
}
function renderRecruitmentQuestionEditor(){
 const list=$("#recruitment-question-list");if(!list)return;list.innerHTML="";
 recruitmentQuestionItems.forEach((q,i)=>{
  const card=document.createElement("div");card.className="recruitment-question-card";
  const top=document.createElement("div");top.className="recruitment-question-card-head";
  const heading=document.createElement("b");heading.textContent="Question "+(i+1);top.append(heading);
  const type=document.createElement("select");type.setAttribute("aria-label","Question "+(i+1)+" type");type.innerHTML='<option value="text">Normal text question</option><option value="checkbox">Tick box question</option>';type.value=q.type;
  type.addEventListener("change",()=>{q.type=type.value;if(q.type==="checkbox"&&!q.options.length)q.options=["",""];renderRecruitmentQuestionEditor();});top.append(type);
  const remove=document.createElement("button");remove.type="button";remove.className="review-reject";remove.textContent="Remove";remove.disabled=recruitmentQuestionItems.length<=1;remove.addEventListener("click",()=>{recruitmentQuestionItems.splice(i,1);renderRecruitmentQuestionEditor();});top.append(remove);card.append(top);
  const label=document.createElement("label");label.textContent="Question text";const input=document.createElement("input");input.maxLength=300;input.required=true;input.value=q.label;input.placeholder="Enter the question";input.addEventListener("input",()=>q.label=input.value);label.append(input);card.append(label);
  if(q.type==="checkbox"){
   const options=document.createElement("div");options.className="recruitment-question-options";const optionTitle=document.createElement("b");optionTitle.textContent="Selectable answers";options.append(optionTitle);
   q.options.forEach((value,j)=>{const row=document.createElement("div");row.className="recruitment-question-option";const option=document.createElement("input");option.value=value;option.maxLength=160;option.placeholder="Option "+(j+1);option.setAttribute("aria-label","Question "+(i+1)+" option "+(j+1));option.addEventListener("input",()=>q.options[j]=option.value);row.append(option);const del=document.createElement("button");del.type="button";del.className="secondary";del.textContent="Remove";del.disabled=q.options.length<=1;del.addEventListener("click",()=>{q.options.splice(j,1);renderRecruitmentQuestionEditor();});row.append(del);options.append(row);});
   const add=document.createElement("button");add.type="button";add.className="secondary";add.textContent="＋ Add answer option";add.addEventListener("click",()=>{q.options.push("");renderRecruitmentQuestionEditor();});options.append(add);card.append(options);
  }
  const required=document.createElement("label");required.className="recruitment-question-required";const tick=document.createElement("input");tick.type="checkbox";tick.checked=q.required;tick.addEventListener("change",()=>q.required=tick.checked);required.append(tick,document.createTextNode(" Required question"));card.append(required);list.append(card);
 });
 $("#recruitment-question-count").textContent=recruitmentQuestionItems.length+" / 8";$("#add-recruitment-question").disabled=recruitmentQuestionItems.length>=8;
}
function setRecruitmentQuestions(questions){recruitmentQuestionItems=normaliseRecruitmentQuestions(questions);if(!recruitmentQuestionItems.length)recruitmentQuestionItems=[{type:"text",label:"",required:true,options:[]}];renderRecruitmentQuestionEditor();}
function setRecruitmentFormMode(editing){const form=$("#recruitment-create-form");form.querySelector(".panel-head h2").textContent=editing?"Edit Career Opportunity":"Create Career Opportunity";form.querySelector(".panel-head p").textContent=editing?"Change this opportunity and save":"Create a new recruitment opportunity";form.querySelector('[type="submit"]').textContent=editing?"Save changes":"Publish opportunity";$("#recruitment-create-message").textContent="";}
function resetRecruitmentForm(){recruitmentEditingId=null;$("#recruitment-create-form").reset();showRecruitmentSection();setRecruitmentQuestions([]);setRecruitmentFormMode(false);}
// Blue and white picker drawn over the hidden Service dropdown, which still holds the value.
const careerSelect=()=>$("#recruitment-create-form")?.elements.namedItem("service");
function showRecruitmentSection(){
 const select=careerSelect(),button=$("#career-picker-button");if(!select||!button)return;
 const option=select.selectedOptions[0],[,division,category]=(option?.value||"").split("|");
 button.innerHTML=category?'<span><small>'+esc(option.parentElement.label+(division?" · "+division:""))+'</small>'+esc(option.textContent.trim())+'</span>':'<span class="career-picker-empty">Choose where to list this career</span>';
 $("#career-picker-list").querySelectorAll('[role="option"]').forEach(x=>x.setAttribute("aria-selected",String(x.dataset.value===option?.value)));
}
function toggleCareerPicker(open){
 const list=$("#career-picker-list"),button=$("#career-picker-button");
 list.classList.toggle("hidden",!open);button.setAttribute("aria-expanded",String(open));
 if(open)(list.querySelector('[aria-selected="true"]')||list.querySelector('[role="option"]'))?.focus();
}
(function buildCareerPicker(){
 const select=careerSelect(),list=$("#career-picker-list"),button=$("#career-picker-button");if(!select||!list)return;
 const add=(parent,tag,className,text)=>{const el=document.createElement(tag);el.className=className;if(text)el.textContent=text;parent.append(el);return el;};
 for(const group of select.querySelectorAll("optgroup")){
  const box=add(list,"div","career-picker-group");box.setAttribute("role","group");box.setAttribute("aria-label",group.label);
  add(box,"div","career-picker-service",group.label);
  for(const option of group.children){
   if(option.disabled){add(box,"div","career-picker-division",option.textContent.trim());continue;}
   const item=add(box,"button","career-picker-option",option.textContent.trim());item.type="button";item.setAttribute("role","option");item.dataset.value=option.value;
   const division=option.value.split("|")[1];if(division)item.setAttribute("aria-label",division+", "+item.textContent);
   item.addEventListener("click",()=>{select.value=option.value;showRecruitmentSection();toggleCareerPicker(false);button.focus();});
  }
 }
 button.addEventListener("click",()=>toggleCareerPicker(list.classList.contains("hidden")));
 list.parentElement.addEventListener("keydown",e=>{
  if(e.key==="Escape"){toggleCareerPicker(false);button.focus();return;}
  if(e.key!=="ArrowDown"&&e.key!=="ArrowUp")return;
  e.preventDefault();if(list.classList.contains("hidden")){toggleCareerPicker(true);return;}
  const items=[...list.querySelectorAll('[role="option"]')],i=items.indexOf(document.activeElement);
  items[(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length].focus();
 });
 list.parentElement.addEventListener("focusout",e=>{if(e.relatedTarget&&!list.parentElement.contains(e.relatedTarget))toggleCareerPicker(false);});
 document.addEventListener("click",e=>{if(!list.parentElement.contains(e.target))toggleCareerPicker(false);});
 showRecruitmentSection();
})();
function toLocalInput(value){const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}
async function editRecruitmentOpportunity(item){await setupRecruitmentAccess();if(!recruitmentIsOwner)return;const form=$("#recruitment-create-form");form.reset();recruitmentEditingId=item.id;const fields=form.elements;fields.namedItem("service").value=item.category?[item.service,item.division||"",item.category].join("|"):"";showRecruitmentSection();fields.namedItem("title").value=item.title||"";fields.namedItem("opens_at").value=toLocalInput(item.opens_at);fields.namedItem("closes_at").value=toLocalInput(item.closes_at);fields.namedItem("prerequisites").value=item.prerequisites||"";fields.namedItem("description").value=item.description||"";setRecruitmentQuestions(item.questions||[]);setRecruitmentFormMode(true);$("#recruitment-detail").classList.add("hidden");form.classList.remove("hidden");form.scrollIntoView({behavior:"smooth",block:"start"});}
$("#add-recruitment-question")?.addEventListener("click",()=>{if(recruitmentQuestionItems.length>=8)return;$("#recruitment-question-type-menu").classList.toggle("hidden");});
$("#add-text-recruitment-question")?.addEventListener("click",()=>{if(recruitmentQuestionItems.length>=8)return;recruitmentQuestionItems.push({type:"text",label:"",required:true,options:[]});$("#recruitment-question-type-menu").classList.add("hidden");renderRecruitmentQuestionEditor();});
$("#add-checkbox-recruitment-question")?.addEventListener("click",()=>{if(recruitmentQuestionItems.length>=8)return;recruitmentQuestionItems.push({type:"checkbox",label:"",required:true,options:["",""]});$("#recruitment-question-type-menu").classList.add("hidden");renderRecruitmentQuestionEditor();});
$("#recruitment-create-form")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,msg=$("#recruitment-create-message");await setupRecruitmentAccess();if(!recruitmentCanCreate){msg.textContent="You are not authorised to create recruitment opportunities.";return;}
 if(!careerSelect().value){msg.textContent="Choose where to list this career under Service.";return;}
 const f=new FormData(form),opens=new Date(f.get("opens_at")),closes=new Date(f.get("closes_at")),prereq=String(f.get("prerequisites")).trim(),description=String(f.get("description")).trim();
 const questions=recruitmentQuestionItems.map(q=>({...q,label:q.label.trim(),options:q.type==="checkbox"?q.options.map(x=>x.trim()).filter(Boolean):[]}));
 const invalid=questions.some(q=>!q.label||(q.type==="checkbox"&&(!q.options.length||q.options.some(x=>!x))));
 if(closes<=opens||prereq.length<30||prereq.length>1000||description.length<500||description.length>1000||questions.length<1||questions.length>8||invalid){msg.textContent="Check the dates, prerequisites (30–1000), description (500–1000), and 1–8 complete questions. Tick-box questions need at least one completed option.";return;}
 const btn=form.querySelector('[type="submit"]');btn.disabled=true;const [service,division,category]=String(f.get("service")).split("|");const values={service,division:division||null,category,title:String(f.get("title")).trim(),opens_at:opens.toISOString(),closes_at:closes.toISOString(),prerequisites:prereq,description,questions};const editingId=recruitmentEditingId;let error;
 if(editingId!==null){const result=await supabaseClient.from("recruitment_opportunities").update(values).eq("id",editingId).select("id");error=result.error||(result.data?.length?null:{message:"your account does not have permission to edit this opportunity."});}
 else ({error}=await supabaseClient.from("recruitment_opportunities").insert({...values,creator_name:recruitmentIsOwner?CAREER_CREATOR_NAME:($("#user-name").textContent.trim()||"LCFMS member"),created_by:currentUser.id}));
 btn.disabled=false;if(error){msg.textContent=(editingId!==null?"Could not save: ":"Could not publish: ")+error.message;return;}resetRecruitmentForm();form.classList.add("hidden");await loadRecruitmentOpportunities();if(editingId!==null)await openRecruitmentDetail(editingId);
});
document.querySelectorAll("[data-recruitment-status]").forEach(b=>b.addEventListener("click",()=>{recruitmentStatus=b.dataset.recruitmentStatus;recruitmentPage=1;document.querySelectorAll("[data-recruitment-status]").forEach(x=>x.classList.toggle("active",x===b));loadRecruitmentOpportunities();}));
$("#recruitment-search")?.addEventListener("input",()=>{recruitmentPage=1;renderRecruitmentTable();});$("#recruitment-page-size")?.addEventListener("change",()=>{recruitmentPage=1;renderRecruitmentTable();});

/* FMS-style notification centre */
function renderFmsNotifications(items=[]){
 const list=$("#notification-list"),badge=$("#notification-count");
 if(!list||!badge)return;
 const clean=items.filter(Boolean);
 list.innerHTML=clean.length?clean.map(n=>'<div class="fms-notification-item"><b>'+esc(n.title||"Notification")+'</b><br>'+esc(n.body||"")+(n.when?'<br><small>'+esc(n.when)+'</small>':"")+'</div>').join(""):'You\'re all caught up.';
 badge.textContent=String(clean.length);badge.classList.toggle("hidden",clean.length===0);
}
$("#notification-toggle")?.addEventListener("click",()=>{
 const pop=$("#notification-popover"),open=pop.classList.toggle("hidden")===false;
 $("#notification-toggle").setAttribute("aria-expanded",String(open));
});
$("#notification-close")?.addEventListener("click",()=>$("#notification-popover").classList.add("hidden"));
$("#fms-logout")?.addEventListener("click",()=>$("#signout")?.click());
document.querySelectorAll("[data-notification-target]").forEach(b=>b.addEventListener("click",()=>{
 $("#notification-popover")?.classList.remove("hidden");
 $("#notification-toggle")?.setAttribute("aria-expanded","true");
}));


/* Public training sign-up page opened from the training notice link. */
function trainingSignupDiscordId(){
 const identity=(currentUser?.identities||[]).find(x=>x.provider==="discord");
 return identity?.identity_data?.provider_id||identity?.identity_data?.sub||currentUser?.user_metadata?.provider_id||currentUser?.user_metadata?.sub||null;
}
function trainingSignupRouteId(){
 const match=location.hash.match(/^#training-signup\/([^?&]+)/);
 return match?decodeURIComponent(match[1]):null;
}
async function renderTrainingSignupPage(){
 const id=trainingSignupRouteId(),screen=$("#training-signup-screen"),portal=$("#portal"),home=$("#public-home"),login=$("#login"),whitelist=$("#public-whitelist");
 if(!screen)return;
 if(!id){screen.classList.add("hidden");return;}
 screen.classList.remove("hidden");
 portal?.classList.add("hidden");home?.classList.add("hidden");login?.classList.add("hidden");whitelist?.classList.add("hidden");
 const host=$("#training-signup-content");
 host.innerHTML='<p class="training-signup-loading">Loading training details…</p>';
 if(!supabaseClient){host.textContent="The LCFMS database is not available.";return;}
 const {data:notice,error}=await supabaseClient.from("training_notices").select("id,module_name,training_date,training_time,prerequisites,maximum_trainees,trainers,location").eq("id",id).maybeSingle();
 if(error||!notice){host.textContent="This training session could not be found or is no longer available.";return;}
 const {data:statusRows,error:countError}=await supabaseClient.rpc("lcfms_training_web_status",{p_training_notice_id:id});
 if(countError){host.textContent="Could not load sign-up availability: "+esc(countError.message);return;}
 const statusRow=Array.isArray(statusRows)?statusRows[0]:statusRows;
 const signedCount=Number(statusRow?.signup_count||0),max=Number(notice.maximum_trainees||0),full=max>0&&signedCount>=max;
 const sessionDate=notice.training_date?new Date(notice.training_date+"T00:00:00").toLocaleDateString("en-GB"):"—";
 const time=String(notice.training_time||"").slice(0,5)||"—";
 const userId=trainingSignupDiscordId(),already=!!statusRow?.is_signed_up;
 host.innerHTML='<header class="training-signup-head"><span>TRAINING SIGN-UP</span><h1>'+esc(notice.module_name)+'</h1><p>Training sign-up</p></header>'+
 '<div class="training-signup-info">'+
 '<div><label>When</label><strong>'+esc(time)+' · '+esc(sessionDate)+'</strong></div>'+
 '<div><label>Location</label><strong>'+esc(notice.location||"Waiting Room")+'</strong></div>'+
 '<div><label>Trainer(s)</label><strong>'+esc(notice.trainers||"—")+'</strong></div>'+
 '<div><label>Prerequisites</label><strong>'+esc(notice.prerequisites||"None stated")+'</strong></div>'+
 '<div><label>Places</label><strong>'+esc(String(max||"—"))+'</strong></div>'+
 '<div><label>Signed up</label><strong>'+esc(String(signedCount))+' / '+esc(String(max||"—"))+'</strong></div></div>'+
 '<div class="training-signup-form-wrap">'+
 (userId?'<form id="training-web-signup-form" class="training-web-signup-form"><label>Your name *<small>Capital initial, a dot, then your surname. No spaces.</small><input name="attendee_name" required maxlength="60" placeholder="J.Smith" pattern="[A-Z]\\.[A-Za-z\'-]+" title="Use a capital initial, dot, then surname, with no spaces."></label><label>Collar number *<small>Up to 4 digits. Command ranks add a letter suffix (e.g. 322L).</small><input name="collar_number" required maxlength="5" placeholder="1234 or 322L" pattern="[0-9]{1,4}[A-Za-z]?" title="Up to 4 digits and an optional letter."></label><p class="training-attendance-warning"><b>Attendance warning:</b> If you sign up and do not show up 3 times, you will be training banned for 7 days. If you cannot attend, withdraw your place here so someone else can have it.</p><div class="training-web-actions"><button type="submit" '+(full||already?'disabled':'')+'>Sign up</button><button type="button" id="training-web-withdraw" class="withdraw" '+(!already?'disabled':'')+'>Withdraw my place</button></div><p id="training-web-message" role="status"></p></form>':'<p class="training-login-required">Sign in with your approved Discord account to reserve or withdraw a place.</p><button id="training-web-login" class="training-web-login" type="button">Sign in with Discord</button>')+
 (full?'<p class="training-full-note">This session is full. Sign-ups are closed.</p>':'')+'</div>';
 $("#training-web-signup-form")?.addEventListener("submit",async e=>{
  e.preventDefault();const form=e.currentTarget,msg=$("#training-web-message"),btn=form.querySelector('[type="submit"]');btn.disabled=true;msg.textContent="Submitting…";
  const {data:result,error:rpcError}=await supabaseClient.rpc("lcfms_training_web_signup",{p_training_notice_id:id,p_attendee_name:form.elements.attendee_name.value.trim(),p_collar_number:form.elements.collar_number.value.trim()});
  if(rpcError){msg.textContent=rpcError.message;btn.disabled=false;return;}
  if(result==="full"){msg.textContent="This session is full. Sign-ups are closed.";btn.disabled=true;return;}
  if(result==="already_signed_up"){msg.textContent="You are already signed up for this session.";btn.disabled=true;return;}
  if(result!=="signed_up"){msg.textContent="This training session is no longer available.";btn.disabled=false;return;}
  msg.textContent="Your place is reserved. You are signed up!";
  await renderTrainingSignupPage();
  const updated=$("#training-web-message");if(updated)updated.textContent="Your place is reserved. You are signed up!";
 });
 $("#training-web-withdraw")?.addEventListener("click",async()=>{
  const btn=$("#training-web-withdraw"),msg=$("#training-web-message");btn.disabled=true;msg.textContent="Withdrawing…";
  const {data:removed,error:rpcError}=await supabaseClient.rpc("lcfms_training_web_withdraw",{p_training_notice_id:id});
  if(rpcError){msg.textContent=rpcError.message;btn.disabled=false;return;}
  await renderTrainingSignupPage();
  const updated=$("#training-web-message");if(updated)updated.textContent=removed?"Your place has been withdrawn.":"You were not signed up for this session.";
 });
 $("#training-web-login")?.addEventListener("click",()=>{try{sessionStorage.setItem("lcfms_training_signup_return",id);}catch(_){}$("#discord-login")?.click();});
}
$("#training-signup-back")?.addEventListener("click",()=>{location.hash="#training";$("#training-signup-screen")?.classList.add("hidden");$("#portal")?.classList.remove("hidden");showPage("training");});
window.addEventListener("hashchange",renderTrainingSignupPage);
// Browser Back and Forward move between tabs.
window.addEventListener("popstate",()=>{
 if($("#portal").classList.contains("hidden")||trainingSignupRouteId())return;
 showPage(pageFromAddress()||"dashboard","none");
});
if(supabaseClient?.auth?.onAuthStateChange)supabaseClient.auth.onAuthStateChange((_event,session)=>{
 if(session?.user)currentUser=session.user;
 let routeId=trainingSignupRouteId();
 if(!routeId&&session?.user){try{routeId=sessionStorage.getItem("lcfms_training_signup_return");if(routeId){sessionStorage.removeItem("lcfms_training_signup_return");history.replaceState({},document.title,location.pathname+location.search+"#training-signup/"+encodeURIComponent(routeId));}}catch(_){}}
 if(routeId)renderTrainingSignupPage();
});
if(trainingSignupRouteId())renderTrainingSignupPage();

/* CAD system: 999 calls and incidents. Stored in fms_records (module "cad") with the CAD fields as JSON in details. */
const CAD_COLUMNS=[["reference","Reference"],["type","Incident Type"],["ocode","Opening Code"],["ccode","Closing Code"],["location","Location"],["status","Status"],["creator","Creator"],["grading","Grading"],["units","Attached Callsigns"],["created","Creation Date"],["dispatched","Dispatched Time"],["onscene","On Scene Time"]];
let cadRows=[],cadOld=[],cadPage=1,cadSort={key:"created",dir:-1},cadView="list",cadOpenId=null;
const cadUp=v=>esc(String(v??"").toUpperCase());
function cadWhen(v){return v?new Date(v).toLocaleString("en-GB",{timeZone:"Europe/London",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).replace(",",""):"";}
function cadTook(from,to){if(!to)return"";const s=Math.max(0,Math.floor((new Date(to)-new Date(from))/1000));return[Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,"0")).join(":");}
function cadParse(r){
 let d=null;try{d=JSON.parse(r.details);}catch(_){}
 if(!d||d.v!==2)return null;
 return{...d,id:r.id,reference:r.reference,type:r.title,status:r.status,created:r.created_at,units:d.units||[]};
}
async function loadCads(){
 if(!supabaseClient)return;
 $("#cad-new").classList.toggle("hidden",!fmsCanManage());
 const {data,error}=await supabaseClient.from("fms_records").select("id,title,reference,status,details,created_at").eq("module","cad").order("created_at",{ascending:false}).limit(1000);
 if(error){$("#cad-body").innerHTML='<tr><td colspan="12">Could not load CADs: '+esc(error.message)+'</td></tr>';return;}
 cadRows=[];cadOld=[];
 for(const r of data||[]){const c=cadParse(r);if(c)cadRows.push(c);else cadOld.push(r);}
 renderCadList();
 if(cadView==="detail")renderCadDetail();
}
function cadShow(view){
 cadView=view;
 ["list","detail","form","panel"].forEach(v=>$("#cad-"+v).classList.toggle("hidden",v!==view));
}
function cadCell(c,key){
 if(key==="units")return cadUp(c.units.join(", "));
 if(key==="created")return esc(cadWhen(c.created));
 if(key==="dispatched"||key==="onscene")return cadTook(c.created,c[key]);
 if(key==="reference")return'<button type="button" class="cad-link" data-cad="'+esc(c.id)+'">'+esc(c.reference)+'</button>';
 return cadUp(c[key]);
}
function renderCadList(){
 const manage=fmsCanManage(),size=Number($("#cad-size").value),q=$("#cad-search").value.toLowerCase().trim();
 $("#cad-note").classList.toggle("hidden",manage);
 $("#cad-bar").textContent=manage?"Newest 1000 CADs":"Newest 1000 Closed CADs";
 const sortValue=c=>cadSort.key==="units"?c.units.join():cadSort.key==="dispatched"||cadSort.key==="onscene"?cadTook(c.created,c[cadSort.key]):String(c[cadSort.key]??"");
 const rows=cadRows.filter(c=>(manage||c.status==="Closed")&&[c.reference,c.type,c.ocode,c.ccode,c.location,c.status,c.creator,c.grading,c.units.join(" "),c.description].join(" ").toLowerCase().includes(q))
  .sort((a,b)=>sortValue(a).localeCompare(sortValue(b),"en",{numeric:true})*cadSort.dir);
 const pages=Math.max(1,Math.ceil(rows.length/size));cadPage=Math.min(cadPage,pages);
 const start=(cadPage-1)*size;
 $("#cad-head-row").innerHTML=CAD_COLUMNS.map(([k,label])=>'<th><button type="button" data-sort="'+k+'">'+label+' <span>'+(cadSort.key===k?(cadSort.dir>0?"▲":"▼"):"◆")+'</span></button></th>').join("");
 $("#cad-body").innerHTML=rows.length?rows.slice(start,start+size).map(c=>"<tr>"+CAD_COLUMNS.map(([k])=>"<td>"+cadCell(c,k)+"</td>").join("")+"</tr>").join(""):'<tr><td colspan="12">No CADs to show.</td></tr>';
 $("#cad-count").textContent=rows.length?"Showing "+(start+1)+" to "+Math.min(start+size,rows.length)+" of "+rows.length+" entries":"Showing 0 entries";
 $("#cad-prev").disabled=cadPage<=1;$("#cad-next").disabled=cadPage>=pages;
}
function renderCadDetail(){
 const c=cadRows.find(x=>x.id===cadOpenId);if(!c)return;
 const line=(label,value)=>"<p><b>"+label+":</b> "+value+"</p>";
 const when=(t,took)=>t?esc(cadWhen(t))+(took?" ("+cadTook(c.created,t)+")":""):"";
 const act=(name,label)=>' <button type="button" class="cad-btn teal" data-act="'+name+'">'+label+'</button>';
 const actions=!fmsCanManage()?"":c.status==="Closed"?act("reopen","Reopen"):act("units","Attach units")+act("onscene","On scene")+act("cleared","Cleared")+act("close","Close");
 $("#cad-detail").innerHTML='<button type="button" class="cad-btn blue" data-act="back">← CADs List</button>'+
  "<h3>CAD REFERENCE "+esc(c.reference)+" - "+cadUp(c.type)+"</h3>"+
  line("SYSTEM ID",esc(c.sys))+line("OPENING CODE",cadUp(c.ocode))+line("CLOSING CODE",cadUp(c.ccode))+line("LOCATION",cadUp(c.location))+
  line("COORDINATES",esc(c.coords))+line("GRADING",cadUp(c.grading||"N/A"))+line("STATUS",cadUp(c.status)+actions)+line("CHANNEL",cadUp(c.channel||"NONE"))+
  line("CURRENTLY ATTACHED UNITS",c.status==="Closed"||c.status==="Cleared"?"NONE":cadUp(c.units.join(", ")||"NONE"))+
  line("CREATION DATE",when(c.created))+line("DISPATCHED DATE",when(c.dispatched,true))+line("ON SCENE DATE",when(c.onscene,true))+line("CLEARED DATE",when(c.cleared,true))+line("CLOSED DATE",when(c.closed,true))+
  line("CREATED BY",cadUp(c.creator))+line("LINKED TO CIV CALL",c.civ?"YES":"NO")+line("DIVISION ATTENDED",cadUp(c.division))+line("PROPERTIES",cadUp(c.properties))+line("DESCRIPTION",cadUp(c.description));
}
async function cadAction(name){
 if(name==="back"){cadShow("list");return;}
 if(!fmsCanManage())return;
 // Read the latest copy first, so one dispatcher does not overwrite another.
 const {data:fresh,error:readError}=await supabaseClient.from("fms_records").select("id,title,reference,status,details,created_at").eq("id",cadOpenId).single();
 const c=fresh&&cadParse(fresh);
 if(readError||!c){window.alert("Could not open this CAD: "+(readError?.message||"not found"));return;}
 const d=JSON.parse(fresh.details),now=new Date().toISOString();let status=c.status;
 if(name==="units"){
  const units=window.prompt("Callsigns to attach (separate with commas):",c.units.join(", "));if(units===null)return;
  d.units=units.split(",").map(u=>u.trim().toUpperCase()).filter(Boolean);
  const division=window.prompt("Division attending (optional):",d.division||"");if(division!==null)d.division=division.trim();
  if(d.units.length){d.dispatched=d.dispatched||now;if(status==="Open")status="Dispatched";}
 }else if(name==="onscene"){d.onscene=d.onscene||now;status="On scene";}
 else if(name==="cleared"){d.cleared=d.cleared||now;status="Cleared";}
 else if(name==="close"){
  const code=window.prompt("Closing code:",d.ccode||"");if(code===null)return;
  d.ccode=code.trim()||"UKN";d.closed=now;status="Closed";
 }else if(name==="reopen"){d.closed=null;d.cleared=null;d.ccode="";status=d.onscene?"On scene":d.dispatched?"Dispatched":"Open";}
 const {error}=await supabaseClient.from("fms_records").update({status,details:JSON.stringify(d),updated_at:now}).eq("id",cadOpenId);
 if(error){window.alert("Could not update the CAD: "+error.message);return;}
 await loadCads();
}
async function createCad(form){
 const f=form.elements,msg=$("#cad-form-message");
 if(!fmsCanManage()){msg.textContent="Only authorised staff can log calls.";return;}
 const submit=form.querySelector('[type="submit"]');submit.disabled=true;msg.textContent="Saving…";
 await loadCads();
 const day=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",day:"2-digit",month:"2-digit",year:"2-digit"}).format(new Date()).replace(/\//g,"");
 const next=Math.max(0,...cadRows.filter(c=>c.reference.endsWith("/"+day)).map(c=>parseInt(c.reference,10)||0))+1;
 const sys=Math.max(0,...cadRows.map(c=>Number(c.sys)||0))+1;
 const details={v:2,sys,ocode:f.ocode.value.trim()||"999",ccode:"",location:f.location.value.trim(),coords:f.coords.value.trim(),grading:f.grading.value,channel:"",units:[],creator:$("#user-name").textContent.trim(),civ:true,division:"",properties:"",description:f.description.value.trim()};
 const {error}=await supabaseClient.from("fms_records").insert({module:"cad",title:f.type.value,reference:next+"/"+day,status:"Open",details:JSON.stringify(details),created_by:currentUser.id});
 submit.disabled=false;
 if(error){msg.textContent="Could not save the call: "+error.message;return;}
 msg.textContent="";form.reset();cadShow("list");await loadCads();
}
function cadPanel(title,body){$("#cad-panel").innerHTML='<button type="button" class="cad-btn blue" data-act="back">← CADs List</button><h3>'+title+"</h3>"+body;cadShow("panel");}
$("#page-cad")?.addEventListener("click",e=>{
 const b=e.target.closest("button");if(!b)return;
 if(b.dataset.cad){cadOpenId=b.dataset.cad;cadShow("detail");renderCadDetail();}
 else if(b.dataset.sort){cadSort={key:b.dataset.sort,dir:cadSort.key===b.dataset.sort?-cadSort.dir:1};renderCadList();}
 else if(b.dataset.act)cadAction(b.dataset.act);
 else if(b.id==="cad-new"){$("#cad-form-message").textContent="";cadShow("form");}
 else if(b.id==="cad-refresh")loadCads();
 else if(b.id==="cad-full"){$("#cad-search").value="";cadPage=1;cadSort={key:"created",dir:-1};cadShow("list");loadCads();}
 else if(b.id==="cad-find"){
  const ref=window.prompt("CAD reference (for example 12/291226):");if(!ref)return;
  const c=cadRows.find(x=>x.reference===ref.trim()&&(fmsCanManage()||x.status==="Closed"));
  if(!c){window.alert("No CAD found with that reference.");return;}
  cadOpenId=c.id;cadShow("detail");renderCadDetail();
 }
 else if(b.id==="cad-types")cadPanel("Comment Types","<p>No comment types have been set up yet.</p>");
 else if(b.id==="cad-old")cadPanel("Old CADs",cadOld.length?cadOld.map(r=>"<p><b>"+esc(r.reference||"NO REFERENCE")+" - "+esc(r.title)+"</b> ("+esc(r.status)+")<br>"+esc(r.details)+"</p>").join(""):"<p>No old CADs.</p>");
 else if(b.id==="cad-prev"){cadPage--;renderCadList();}
 else if(b.id==="cad-next"){cadPage++;renderCadList();}
});
$("#cad-search")?.addEventListener("input",()=>{cadPage=1;renderCadList();});
$("#cad-size")?.addEventListener("change",()=>{cadPage=1;renderCadList();});
$("#cad-form")?.addEventListener("submit",e=>{e.preventDefault();createCad(e.currentTarget);});
$("#cad-cancel")?.addEventListener("click",()=>cadShow("list"));
// New calls appear on their own while the CAD page is open.
setInterval(()=>{if(currentUser&&cadView!=="form"&&$("#page-cad")?.classList.contains("active")&&!$("#portal").classList.contains("hidden"))loadCads();},5000);

/* Notices: everyone approved can read them; only the Owner can add or delete. */
async function loadNotices(){
 const list=$("#notice-list"),home=$("#dashboard-notices"),owner=currentProfileRole==="owner";
 $("#notice-form")?.classList.toggle("hidden",!owner);
 if(!supabaseClient||!list||!home)return;
 const {data,error}=await supabaseClient.from("lcfms_notices").select("id,title,body,created_at").order("created_at",{ascending:false}).limit(50);
 if(error){console.error("Notices could not load:",error.message);list.textContent="Notices are not available yet.";return;}
 const html=(n,canDelete)=>'<div class="notice-item"><b>'+esc(n.title)+'</b><p>'+esc(n.body)+'</p><small>'+new Date(n.created_at).toLocaleDateString("en-GB",{timeZone:"Europe/London"})+'</small>'+(canDelete?' <button type="button" class="secondary" data-notice-delete="'+esc(n.id)+'">Delete</button>':"")+'</div>';
 list.innerHTML=data?.length?data.map(n=>html(n,owner)).join(""):"No notices yet.";
 home.innerHTML=data?.length?data.slice(0,5).map(n=>html(n,false)).join(""):"No Active Notices";
}
$("#notice-form")?.addEventListener("submit",async e=>{
 e.preventDefault();const form=e.currentTarget,msg=$("#notice-message"),button=form.querySelector("button");
 if(currentProfileRole!=="owner"){msg.textContent="Only the Owner can add notices.";return;}
 button.disabled=true;msg.textContent="";
 const {error}=await supabaseClient.from("lcfms_notices").insert({title:form.elements.title.value.trim(),body:form.elements.body.value.trim(),created_by:currentUser.id});
 button.disabled=false;
 if(error){msg.textContent="Could not add the notice: "+error.message;return;}
 form.reset();await loadNotices();
});
$("#notice-list")?.addEventListener("click",async e=>{
 const id=e.target.dataset?.noticeDelete;
 if(!id||currentProfileRole!=="owner"||!window.confirm("Delete this notice?"))return;
 const {error}=await supabaseClient.from("lcfms_notices").delete().eq("id",id);
 if(error){window.alert("Could not delete the notice: "+error.message);return;}
 await loadNotices();
});

window.addEventListener("scroll",()=>$("#portal")?.classList.toggle("scrolled",window.scrollY>8),{passive:true});
