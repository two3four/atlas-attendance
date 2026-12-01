# Atlas Geo Mapping – company portal

Projects, daily work, attendance, costs and profit for Atlas Geo Mapping.

A mobile-friendly web portal (installable as an app) for daily **punch in / punch out**, **leave requests**, **late tracking** and **salary deductions**.
No external dependencies – just Node.js 18+.

## Run

```bash
npm start            # http://localhost:3000   (PORT=8080 npm start to change port)
npm test             # runs the rule/smoke tests
```

Storage:
* If the `DATABASE_URL` environment variable is set (Postgres), all data is stored there – use this on free hosts.
* Otherwise data is saved in `data/db.json` (set `DATA_DIR` to change the folder). Back this file up.

## Free hosting: Vercel + Neon

1. vercel.com → **Add New → Project** → import this GitHub repo → Application preset **Node** (it runs `server.js`) → **Deploy**.
2. In the project: **Storage → Create Database → Neon (Postgres)** → connect it to this project
   (this adds `DATABASE_URL` automatically). Or add `DATABASE_URL` yourself under Settings → Environment Variables.
3. **Deployments → ⋯ → Redeploy**. Share the `https://<project>.vercel.app` link.

After editing files in `public/`, run `npm run build` (packs them into `static-assets.js`).

On Vercel every request loads and saves data in Postgres inside a locked transaction, so simultaneous punches are safe.

## Free hosting: Render + Neon

1. **Neon** (free Postgres): sign up at neon.tech, create a project, copy the connection string
   (`postgresql://...neon.tech/neondb?sslmode=require`).
2. **Render** (free web hosting): sign up at render.com with GitHub → **New → Web Service** → pick this repo.
   Build command `npm install`, start command `npm start`, instance type **Free**.
   Under **Environment** add `DATABASE_URL` = the Neon connection string. Deploy.
3. Share the `https://<name>.onrender.com` link with admin and staff.

Render's free plan sleeps after 15 minutes without visitors, so the first open after a quiet period takes ~1 minute.

## Default accounts (change passwords after first login)

| Role  | Username | Password      |
|-------|----------|---------------|
| Admin | admin    | admin@0092    |
| Staff | Usman    | usman@0092    |
| Staff | Gull     | gull@0092     |
| Staff | Hamza    | hamza@0092    |
| Staff | Siddtest | siddtest@0092 |

| Staff (no attendance rules) | Zubair | zubair@0092 |
| Staff (no attendance rules) | Raheel | raheel@0092 |
| **Owner** | **Sidd** | **00920092** |

Usernames are not case-sensitive.

## Owner (Sidd)
* Tabs: Home · Owner · Work · Projects · Staff · Leaves · Settings. The **Owner** tab has sections: 💰 Profit · 📈 Reports · 💸 Expenses · 💵 Salary payments · 🧮 Income & calculator · 👥 People & admin.
* The page address remembers the tab/section (e.g. `#owner/reports`, `#staff/usman`), so refresh and the Back button keep you in place.
* Can do everything, sees all salaries, manages every profile and **chooses who is admin** (Owner → People & admin → *Make admin / Make staff*). Sets the admin's salary and password, can block the admin's login.
* **👑 Owner → Costs & profit:** salaries are **not calculated** – the owner types the salaries paid for each month (✏️ Figures), and split/tracked salaries (e.g. Raheel) come from **💵 Salary payments** (paid / not paid yet). Tick what counts in the total (salaries typed, split salaries paid / not paid, office expenses paid / due, earlier dues, each expense type) and see **Project income** and **Profit**. For old months the owner can simply type the **profit**. Project income = tasks × Rs per task or hours × Rs per hour + fixed monthly amount (owner only).
* **📈 Reports (owner):** *Profit by month* – income, costs and profit per month as a chart with a filter (last 3/6/12 months, this year, custom range) and group totals/average. *Backup money* – what it costs to run the office with no project income for N months (default 3): tick each salary and monthly expense, *half salary for staff* option, other costs, cash in hand → needed amount, shortfall/extra and months covered, with a month-by-month chart.
* **🧮 Profit calculator (Owner tab):** type hours/tasks and months per project plus salaries and expenses to predict profit (not saved).
* **📅 Move a day's work (owner, Daily work):** moves counts, hours, shared work and admin count from one date to another (e.g. typed in December but belongs to November).
* **✏️ Figures for a month (Owner → Costs & profit):** for old months (or anything not entered day by day) the owner types whole-month totals – each project's tasks and/or hours (income uses that project's per-task or per-hour rate), salaries total (replaces the calculated one), extra office expenses, other income – and sees the profit for that month. Added on top of day-by-day data.
* **💵 Salary payments (Owner tab):** split each person's monthly salary into parts – amount, *paid by* (Owner, Third party, Bank transfer… or any name), note – and tick each part **paid** separately. Shows paid, still due and *not planned yet* per person and in total.
* **What the admin can do:** salaries, staff, **projects (off by default – projects & profit are owner-only)**, leave, daily work, attendance edits, settings, CSV, **office expenses (on by default)**.
* The admin cannot see the owner account, the Owner tab or project income. The owner gets no day-to-day reminders or notifications.

## Office expenses (💸 Expenses tab – owner, and admin if allowed)
* Add an expense with a **name**, amount, date, type and note. Tick **🔁 Repeats every month** for rent, internet etc. – it then appears as a due every month until stopped (*Every month* list → *Stop after this month*).
* **This month** / **Every month** / **Remaining dues** (everything unpaid from any month).
* New entries are *Due*; only the owner marks them **Paid**. The admin can edit/delete his own unpaid entries.

## Rules

* **Time** comes from the server (company time zone, default `Asia/Karachi`) – staff cannot change it.
* **Working days, hours and monthly salary** are set by the admin for each staff member (Staff → Manage): tick the working days Monday–Sunday and set start/end for each. Night shifts work (e.g. 10:00 PM – 2:00 AM: a punch at 1 AM counts for the previous day's shift).
* **Reset a day**: Staff → Manage → Daily log → Reset deletes that day's punch in/out so the person can punch again.
* **Late** = punch in after shift start (+ optional grace minutes). The first **3** lates in a month are only counted; **every late after the 3rd is a half day**.
* **Leave**: staff pick a date and enter a reason; the request goes to the admin, who approves or rejects it.
  **2** approved leave days per month are paid. Any further approved leave in that month counts as **absent**.
* **Absent** = a scheduled working day (not an off day/holiday) with no punch in and no approved leave.
* **Salary**: per-day rate = monthly salary ÷ 30.
  Absent = 1 day cut, half day = ½ day cut. Net = salary − deductions.
* Counting starts on the "counting starts from" date (defaults to the day the portal is first started, e.g. 1 Dec).

All the numbers above (leaves per month, late limit, grace minutes, weekly off days, holidays, time zone) can be changed by the admin in **Settings**.

## Projects & daily work
* Admin → **Projects** tab: all projects with team **daily** and **monthly** targets, members with their own targets and progress, and a grid to assign people to projects.
* Admin → **Markups** tab: daily entry screen where the admin types how many markups each person completed (default project **Markups**, team target **300/day**).
* **Hours:** Daily work has a *count* and an *hours* box per person per project (staff can report hours too). Projects are paid **per task** or **per hour** (owner sets Rs per task / Rs per hour + fixed monthly amount); income and profit use the right one.
* **Edit window:** the admin can change only the current month; the owner can change any past month (daily work, hours, attendance, reports).
* **Daily work screen:** pick the project at the top and type each person's **full** count (every markup they worked on, shared ones included). Then add *Shared work* entries (how many, who – 2+ people – and the split: equally or the admin's own numbers). The partner's part is taken off so shared markups count once: Gull typed 5, shared 3 with Usman (1.5 each) → Gull credited **5 − 1.5 = 3.5**. Team total = sum of credited counts (+ admin if counted). **Reset this day** clears a project's day.
* **Staff report work:** on their Today screen staff send *Report work done* (project, how many, note). The admin is alerted (phone notification, pop-up, badge on Daily work) and verifies it at the top of the project in Daily work: **✓ Add** (number can be changed first) adds it to that person's count; **✕** rejects. Staff see *verified ✓* / *rejected* and get a notification.
* The admin can enter their **own markups** per project; a per-project switch decides whether they count in the team total.
* **📤 Share daily report** (Markups tab) makes an image of each person's markups and the team total to post in the group chat (or share as text).
* A project counts any **unit** (markups, tasks, hours, pages…) and has a **target type**:
  * *Team target per day* – shared: (team target − custom targets) ÷ people on auto.
  * *Per person, per hour* – rate × that day's shift hours (e.g. 12 tasks/h × 8 h = 96).
* **Project days:** for each person, choose which weekdays they work on each project (e.g. Saturday only on one project). Other days have no target on that project.
* All targets are **whole numbers rounded up**, so shares always reach the team target (e.g. 350 ÷ 3 = 117 each = 351). The Projects tab shows the split for each project.
* Off days and holidays have no target.
* **Leave catch-up:** approved leave days have target 0 but the monthly target stays the same; it is spread over the person's other working days
  (daily target = monthly target ÷ working days not on leave).
  Monthly target = project's team monthly target shared the same way, or (if not set) the sum of the person's daily targets for the month. Admin can override daily and/or monthly target per person (Staff → Manage).
* Staff see today's target, what's been recorded, and month progress on their Today screen.

## Project charts (who is doing what)
* Staff → **📈 Team** tab; admin → top of **Projects**. Staff only see projects they are on; the admin sees every project.
* Month total vs target, a **stacked column per day** (each person's credited count, admin if counted, dashed team target), and **each person's month** vs their target. Tap/hover a day for the breakdown; *Show as table* lists every number.

## Shift countdown
* Staff Today screen: *Shift starts in 3h 43m* → *Shift ends in 1h 20m* while punched in → next shift (*Next shift Mon 10:00 PM · starts in 1d 4h*) after the shift, on off days and on approved leave.
* Admin dashboard cards show the same (*starts in*, *started … ago*, *ends in*, *next …*).

## Reminders
* **Admin:** while the portal is open, a pop-up lists staff who have not punched in **30 min** (Settings) after their shift start
  (not off, not on leave). Per person: **✓ I reminded them**, **🌴 On leave** (adds an approved leave for that day) or **⏰ 5 min** (asks again in 5 minutes).
* **Forgot to punch out:** when the shift end passes, staff get *“Your shift has ended – Punch out now / Still working (remind in 15 min)”*, repeated every 15 min.
  If still punched in 60 min after shift end, the admin pop-up lists them with **Punch out at shift end**, **✓ I reminded them** or **⏰ 5 min**.
* **Update daily work:** while staff are on shift, the admin is reminded every **60 min** (Settings) if daily work hasn't been saved: **Update now** or **Remind me in 15 min**. The admin can save as often as they like.
* **Live counts for staff:** the Today screen refreshes every minute; when the admin saves, staff get *“Count updated”* and see typed − partner's part = credited, who they shared with, the team's total today and the update time.
* **Staff:** every hour of their shift (while punched in) a pop-up shows each project's work done so far and what is left for the day. Can be turned off in Settings.
* Pop-ups appear while the portal is open; allowing browser notifications also shows them when the tab is in the background.

## 💬 Group chat
* Everyone (owner, admin, staff) can create groups with several people: **group name, group picture**, text messages, **pictures/screenshots** (camera or gallery; pictures are shrunk before sending) and **🎤 voice notes** (up to 2 minutes, ~250 KB/min).
* The owner can make a **staff-only group** without himself and can see/manage every group; others see only groups they are in. The creator (or the owner) can rename, change the picture, add/remove members or delete the group.
* **😊 Emoji panel** (recent, smileys, hands, work/map, office) plus the phone's own emoji keyboard.
* **@mentions:** type `@` to pick a member (or `@everyone`). Mentioned people get a separate notification (*“📣 Usman mentioned you in …”*) that stays until tapped; mentions are highlighted and the chat list shows an **@** marker until read.
* **Top pop-up:** while the portal is open, a new message (orange for @mentions) slides down from the top on any tab – tap to open the chat. The Chat tab shows a **Turn on notifications** banner while notifications are off on that phone.
* **Seen ticks** on your messages: ✓ sent, ✓✓ seen by some, blue ✓✓ seen by everyone. Tap your message for *Message info* – who has seen it (with time) and who hasn't.
* New messages appear within a few seconds while a chat is open; unread counts show on the Chat tab and members get a phone notification.
* Messages go through the server (Postgres table `chat_messages`, or `data/chat.json` without a database). **Each phone also keeps its own copy** of messages and pictures (IndexedDB). Pictures and voice notes are removed from the server after **30 days**; phones that downloaded them keep them.

## Phone notifications (web push)
* When anyone opens the portal they are asked to **Allow notifications**; the phone is then registered (Account / Settings show the status).
  On **iPhone** the portal must first be added to the Home Screen (Share → Add to Home Screen) and opened from there.
* **Instant:** leave request → admin; leave approved/rejected → staff; admin saves daily work → staff whose count changed.
* **Timed (needs a timer):** admin is told **10 min before each person's shift** with **✓ I reminded them / 🌴 On leave / ⏰ 5 min** (Settings; skipped for leave/off days and if already punched in), shift starts in 15 min (staff), not punched in (staff + admin), hourly work progress, shift ended – punch out (every 15 min), forgotten punch-out (admin), update daily work (admin, every 60 min).
* **No staff notifications on their off days, holidays or approved leave days.**
* Timer: Settings → *Phone notifications – setup* shows a private link. Create a free job at **cron-job.org** that opens it **every 5 minutes**.
  (Vercel's free plan cannot run frequent timers itself.)
* Keys are generated automatically and stored in the database – nothing to configure on the host.

## Salary privacy
* Salary amounts (salaries, per-day rate, deductions, net pay, CSV money columns) are **hidden by default**, even for the admin.
* Tap **Show salaries** and re-enter the admin password to see them for 10 minutes; **Hide** locks them again. The server does not send the numbers while hidden.
* Staff never see salary amounts.

## Admin features
* Dashboard: who is in right now, per-person present / late / half-day / leave / absent counts, deductions and net salary; CSV export per month.
* Leaves: approve / reject with an optional note (warns when the person is over their monthly limit).
* Staff: set working days/hours, salary, projects & targets, reset passwords, disable or delete profiles, add new staff, and see/edit each person's daily log
  (fix forgotten punch-outs, excuse a late, mark half day / absent / paid leave / off).
