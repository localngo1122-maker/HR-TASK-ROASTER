// =========================================================================
// HR Task Roster — Google Apps Script backend
// Paste this whole file into Extensions → Apps Script in your Google Sheet,
// then Deploy → New deployment → Web app (see README Step 1).
// The Sheet itself is the database: every task = one row in the "Tasks" tab.
// =========================================================================

// ---- OPTIONAL: email notifications on task assignment -------------------
// Fill in real email addresses to get an email whenever a task is assigned.
// Leave as "" to skip emails for that role. Uses your Google account to send
// (free quota: 100 emails/day — plenty for a small team).
var EMAILS = {
  hr_manager: "",
  hr_officer: "",
  hr_assistant: "",
};

var ROLE_LABELS = {
  hr_manager: "HR Manager",
  hr_officer: "HR Officer",
  hr_assistant: "HR Assistant",
};

var SHEET_NAME = "Tasks";
var HEADERS = [
  "id", "title", "function", "assignee", "priority",
  "status", "dueDate", "createdAt", "assignedAt", "completedAt",
];

// ---- Sheet access --------------------------------------------------------
function getSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readTasks() {
  var sheet = getSheet();
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var values = sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();
  return values
    .filter(function (row) { return row[0] !== "" && row[0] !== null; })
    .map(function (row) {
      var t = {};
      HEADERS.forEach(function (h, i) { t[h] = row[i]; });
      // Normalize types coming back from the Sheet
      t.dueDate = t.dueDate ? formatDate(t.dueDate) : "";
      t.createdAt = Number(t.createdAt) || 0;
      t.assignedAt = Number(t.assignedAt) || 0;
      t.completedAt = t.completedAt ? Number(t.completedAt) : null;
      return t;
    });
}

function formatDate(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  return String(v);
}

function findRowById(sheet, id) {
  var last = sheet.getLastRow();
  if (last < 2) return -1;
  var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2; // 1-based + header row
  }
  return -1;
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---- GET: return all tasks ------------------------------------------------
function doGet() {
  try {
    return jsonOut({ ok: true, tasks: readTasks() });
  } catch (e) {
    return jsonOut({ ok: false, error: String(e) });
  }
}

// ---- POST: add / update status / delete ------------------------------------
function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(10000); // avoid two people writing at the same instant
  try {
    var body = JSON.parse(e.postData.contents);
    var sheet = getSheet();

    if (body.action === "add") {
      var now = Date.now();
      var id = Utilities.getUuid();
      sheet.appendRow([
        id,
        body.title || "",
        body.function || "",
        body.assignee || "",
        body.priority || "medium",
        "todo",
        body.dueDate || "",
        now,
        now,
        "",
      ]);
      sendAssignmentEmail(body);
      return jsonOut({ ok: true, id: id });
    }

    if (body.action === "status") {
      var row = findRowById(sheet, body.id);
      if (row === -1) return jsonOut({ ok: false, error: "Task not found" });
      sheet.getRange(row, 6).setValue(body.status); // status col
      sheet.getRange(row, 10).setValue(body.status === "done" ? Date.now() : ""); // completedAt col
      return jsonOut({ ok: true });
    }

    if (body.action === "delete") {
      var row2 = findRowById(sheet, body.id);
      if (row2 === -1) return jsonOut({ ok: false, error: "Task not found" });
      sheet.deleteRow(row2);
      return jsonOut({ ok: true });
    }

    return jsonOut({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// ---- Email on assignment ----------------------------------------------------
function sendAssignmentEmail(body) {
  try {
    var to = EMAILS[body.assignee];
    if (!to) return;
    var label = ROLE_LABELS[body.assignee] || body.assignee;
    MailApp.sendEmail({
      to: to,
      subject: "New HR task assigned to you: " + (body.title || "(untitled)"),
      body:
        "Hi " + label + ",\n\n" +
        "A new task has been assigned to you on the HR Task Roster:\n\n" +
        "  Task: " + (body.title || "") + "\n" +
        "  Function: " + (body.function || "") + "\n" +
        "  Priority: " + (body.priority || "") + "\n" +
        (body.dueDate ? "  Due date: " + body.dueDate + "\n" : "") +
        "\nOpen the board to see the details.",
    });
  } catch (e) {
    // Never let a failed email block saving the task.
  }
}
