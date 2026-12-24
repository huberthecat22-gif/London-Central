# LCFMS Discord bot

## Set up
1. Run these in the Supabase SQL editor, in order: `supabase/migrations/20261221_training_web_signup_page.sql`, then `supabase/migrations/20261224_discord_management_panels.sql`.
2. Copy `.env.example` to `.env` (or set the same variables in your host) and fill it in.
3. Enable the **Server Members Intent** for the bot in the Discord Developer Portal.
4. Give the bot: Manage Roles, Manage Nicknames, Manage Channels (tickets), View Channels, Send Messages, Embed Links, Read Message History. Put its role **above** the whitelist role and above the members it renames.
5. `npm install` then `npm start`. On startup the bot checks the database and logs `DATABASE MIGRATION NEEDED` if a migration is missing.

## Using it
Type **/lcfms**. You only see the sections your roles allow:

| Section | What it does |
| --- | --- |
| Announcements | Create (publish or save as draft), edit, publish/unpublish, delete. Shown in the announcements channel and on the website. |
| Training | Create (two short forms), edit, delete, remove trainees. Posts have green **Sign Up** / blue **Withdraw** buttons, a live places counter, a maximum, and duplicate protection. |
| Recruitment | Create, edit, close/reopen, delete, view applications. Members apply on the website. |
| Whitelist | Pending applications → Approve (optionally choose the member number) or Reject (reason is DM'd). Approved members list. |
| Members | Pick a member: change number, re-sync nickname, suspend / restore access. |
| Administration (Owner only) | Choose which roles can use each function, set channels, run a health check. |

`/whitelistpanel` (whitelist staff) posts the "Open whitelist ticket" panel. `/member` shows your own member number.

## Permissions
* **Owner**: everyone in `DISCORD_OWNER_IDS`, the server owner, `DISCORD_OWNER_ROLE_ID` members, and website accounts with the owner role. Unrestricted.
* **Discord Administrators**: every function except Administration.
* **Everyone else**: the roles configured for each function. Until the Owner saves a custom list, the project's existing roles apply (training: the three training roles; recruitment: the existing recruitment roles; whitelist: `DISCORD_WHITELIST_REVIEW_ROLE_ID`). Announcements and Members have no default roles, so they are Owner + Administrators until the Owner assigns roles.
* Every button, menu and form re-checks permission on the server before doing anything, so forged or stale buttons are refused. Denied attempts are written to `discord_bot_audit`.
* The same configuration decides who can manage training, recruitment and whitelist on the website (the bot syncs the access tables every minute).
