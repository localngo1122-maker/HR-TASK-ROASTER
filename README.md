# HR Task Roster — Google Sheets edition

A shared task board + analytics dashboard for HR (Recruitment, Onboarding,
Payroll, Performance, Training, Compliance, Employee Relations). Plain
HTML/CSS/JS — no build step, **no Firebase**. All tasks are stored as rows in
a normal Google Sheet you own, so your data record is always just a
spreadsheet you can open, filter, or download as Excel.

## Step 1 — Connect a Google Sheet (about 5 minutes)

1. Go to <https://sheets.google.com> and create a new blank spreadsheet. Name it anything (e.g. `HR Task Roster Data`).
2. In the menu, open **Extensions → Apps Script**.
3. Delete whatever is in the editor, and paste in the entire contents of the `Code.gs` file from this folder. Click the 💾 save icon.
4. Click **Deploy → New deployment**. Click the gear ⚙ next to "Select type" and choose **Web app**.
5. Set **Execute as: Me**, and **Who has access: Anyone**. Click **Deploy**.
6. Google will ask you to authorize — click through (choose your account → Advanced → Go to project → Allow). This is your own script on your own sheet; the warning is standard.
7. Copy the **Web app URL** it gives you (ends in `/exec`).
8. Open `sheets-config.js` in this folder and paste that URL between the quotes.

That's it — no database console, no security rules. The script auto-creates a
"Tasks" tab with the right columns the first time the board loads.

## Step 2 — Put this on GitHub Pages

1. Create a new repository on GitHub.
2. Upload these files to the repo root: `index.html`, `style.css`, `app.js`, `sheets-config.js`. (`Code.gs` lives in your Google Sheet, not the repo — no harm if you upload it too.)
3. Go to the repo's **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**, pick `main` and `/ (root)`, then **Save**.
5. After a minute, GitHub shows your live URL — something like `https://yourname.github.io/hr-task-roster/`.
6. Share that link with your team. Everyone who opens it sees the same board.

## How syncing works

- Your own changes appear **instantly** on your screen and save to the Sheet in the background.
- Other people's changes appear within **~30 seconds** (the board re-reads the Sheet on a timer, and immediately whenever you switch back to the tab). There's also a ↻ button in the header to refresh on demand.
- Every task is one row in the Sheet's **Tasks** tab — you can view it anytime, make charts from it, or download it via **File → Download → Microsoft Excel**.
- One caution: it's fine to *read* the Sheet directly, but add/edit tasks through the board rather than typing into rows, so the columns stay in the format the board expects. (Deleting a whole row is harmless.)

## Email notifications (new — optional)

Open the Apps Script (Extensions → Apps Script in your Sheet) and fill in the
`EMAILS` at the top:

```
var EMAILS = {
  hr_manager: "manager@yourcompany.com",
  hr_officer: "officer@yourcompany.com",
  hr_assistant: "assistant@yourcompany.com",
};
```

Save, then **Deploy → Manage deployments → ✏ Edit → Version: New version → Deploy**.
From then on, whenever a task is assigned, the assignee gets an email — even
if they don't have the board open. (Emails send from your Google account;
the free quota of 100/day is far more than a small team needs.)

Browser notifications still work too: anyone with the board open in a tab
sees the bell badge update and gets an OS pop-up if they allowed notifications.

## Team roles & identity

Same as before — three fixed roles: **HR Manager**, **HR Officer**, **HR
Assistant**. First visit on a device asks "Who are you on this device?" and
remembers the choice in that browser. Change it anytime from the pill in the
header. It's an honor system, not a login — fine for a small internal team
sharing a private link.

## Analytics

Unchanged and all still included: KPI cards, function health rings, team
member progress rings, tasks by function, status distribution, active
workload, and the completed-tasks-over-time table with Monthly / Quarterly /
Yearly views.

## Progress Reports (new) — for department meetings

The new **Reports** tab produces a presentation-ready progress report:

- **Whole department** and **HR Manager / HR Officer / HR Assistant separately** — each with tasks assigned, completed, on-time, late, still open, completion rate, on-time rate, and a breakdown of completed work by HR function.
- **Monthly, Quarterly, or Yearly** — pick the view, then use the ◀ ▶ arrows to move to any past period (e.g. last month's report for this month's meeting).
- A **summary table** comparing all three team members plus the department total — the quickest thing to put on a screen in a meeting.
- A **🖨 Print / Save PDF** button: prints just the report (controls and header are hidden automatically) with a proper title and date, so you can hand it out or save it as a PDF to attach to meeting minutes.

Definitions used (also printed at the bottom of the report): "Assigned" =
tasks given out during the period; "Completed" = tasks finished during the
period; "Completion rate" = share of that period's assigned tasks now done;
"On time" = finished on or before the due date.

## Notes

- The board no longer seeds example tasks — it starts empty and your team adds real ones.
- The web app URL in `sheets-config.js` being public is okay: it only allows adding/updating/deleting tasks on that one sheet, the same things the board itself does. Anyone with your board's link can use the board anyway — same trust model as before.
- If something says "Couldn't reach the Google Sheet," re-check that the URL in `sheets-config.js` is the `/exec` one and that the deployment access is set to **Anyone**.
