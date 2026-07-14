// =========================================================================
// HR Task Roster — vanilla JS + Google Sheets (via Apps Script web app)
// The Google Sheet is the shared database; the board syncs every 30s and
// applies your own changes instantly (optimistic updates).
// =========================================================================

const FUNCTIONS = [
  { key: 'recruitment', label: 'Recruitment', color: '#4C5FD5' },
  { key: 'onboarding', label: 'Onboarding', color: '#1E8A76' },
  { key: 'payroll', label: 'Payroll', color: '#D68A2E' },
  { key: 'performance', label: 'Performance', color: '#7C5CD9' },
  { key: 'training', label: 'Training', color: '#2C8FBF' },
  { key: 'compliance', label: 'Compliance', color: '#C1456B' },
  { key: 'employee_relations', label: 'Employee Relations', color: '#6B8E3E' },
];
const FN_MAP = Object.fromEntries(FUNCTIONS.map(f => [f.key, f]));

// Fixed team roles. The HR Manager can assign tasks to anyone, including themself.
const TEAM = [
  { key: 'hr_manager', label: 'HR Manager', color: '#181D28' },
  { key: 'hr_officer', label: 'HR Officer', color: '#2C8FBF' },
  { key: 'hr_assistant', label: 'HR Assistant', color: '#C1456B' },
];
const TEAM_MAP = Object.fromEntries(TEAM.map(m => [m.key, m]));

const STATUSES = ['todo', 'in_progress', 'done'];
const STATUS_LABEL = { todo: 'To do', in_progress: 'In progress', done: 'Done' };
const STATUS_COLOR = { todo: '#C7CBD3', in_progress: '#D68A2E', done: '#1E8A76' };
const PRIORITIES = ['low', 'medium', 'high'];
const PRIORITY_STYLE = {
  low: { bg: '#EEF1F4', fg: '#4B5563', label: 'Low' },
  medium: { bg: '#FDF1DE', fg: '#9A6417', label: 'Medium' },
  high: { bg: '#FBE9EE', fg: '#A5314F', label: 'High' },
};
const PERIOD_MODES = ['month', 'quarter', 'year'];
const PERIOD_LABEL = { month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' };

const IDENTITY_KEY = 'hr_identity_role';
const LAST_SEEN_PREFIX = 'hr_last_seen_';
const NOTIFIED_IDS_KEY = 'hr_notified_task_ids';
const POLL_MS = 30000; // refresh from the Sheet every 30 seconds

const state = {
  tasks: [],
  view: 'board',
  filterFn: 'all',
  showForm: false,
  toast: null,
  ready: false,
  identity: localStorage.getItem(IDENTITY_KEY) || null,
  showIdentityModal: false,
  showNotif: false,
  periodMode: 'month',
  reportMode: 'month',   // month | quarter | year
  reportOffset: 0,       // 0 = current period, -1 = previous, etc.
  syncing: false,
  lastSync: null,
};

let toastTimer = null;
let notifiedIds = new Set(JSON.parse(localStorage.getItem(NOTIFIED_IDS_KEY) || '[]'));
let firstSnapshotSeen = false;

// ---- Google Sheets API layer ---------------------------------------------
function checkConfig() {
  if (typeof SHEETS_API_URL === 'undefined' || !SHEETS_API_URL || SHEETS_API_URL.indexOf('PASTE_') === 0) {
    document.getElementById('app').innerHTML =
      '<div class="loading" style="flex-direction:column;gap:10px;text-align:center;padding:20px;">' +
      '<div style="font-weight:700;font-size:15px;">Google Sheet isn\'t connected yet</div>' +
      '<div style="max-width:420px;color:#6B7280;font-size:13px;">Open <code>sheets-config.js</code> and paste in your Apps Script web app URL. See README.md — it takes about 5 minutes.</div>' +
      '</div>';
    return false;
  }
  return true;
}

// POST as text/plain keeps the browser from sending a CORS preflight,
// which Apps Script web apps can't answer.
async function apiPost(payload) {
  const res = await fetch(SHEETS_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function loadTasks(showErrors) {
  state.syncing = true;
  try {
    const res = await fetch(SHEETS_API_URL);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Bad response');
    state.tasks = data.tasks;
    state.ready = true;
    state.lastSync = Date.now();
    checkForNewAssignments();
    state.syncing = false;
    render();
    firstSnapshotSeen = true;
  } catch (e) {
    state.syncing = false;
    console.error(e);
    if (showErrors || !state.ready) {
      showToast('Couldn\'t reach the Google Sheet — check the URL in sheets-config.js.', true);
    }
  }
}

function startPolling() {
  setInterval(() => loadTasks(false), POLL_MS);
  // Also refresh the moment someone comes back to the tab.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadTasks(false);
  });
}

// ---- Mutations (applied locally first, then saved to the Sheet) -----------
async function addTask(form) {
  if (!form.title.trim()) { showToast('Give the task a title first.', true); return; }
  const now = Date.now();
  const temp = {
    id: 'temp_' + now,
    title: form.title.trim(),
    function: form.function,
    assignee: form.assignee,
    priority: form.priority,
    status: 'todo',
    dueDate: form.dueDate || '',
    createdAt: now,
    assignedAt: now,
    completedAt: null,
  };
  state.tasks.push(temp); // show it immediately
  render();
  try {
    const res = await apiPost({ action: 'add', ...temp });
    temp.id = res.id; // swap in the real id from the Sheet
    showToast(`Task assigned to ${TEAM_MAP[form.assignee].label}.`);
  } catch (e) {
    state.tasks = state.tasks.filter(t => t.id !== temp.id);
    showToast('Could not save — try again.', true);
  }
  render();
}

async function setStatus(id, status) {
  const task = state.tasks.find(t => t.id === id);
  if (!task) return;
  const prev = { status: task.status, completedAt: task.completedAt };
  task.status = status;
  task.completedAt = status === 'done' ? Date.now() : null;
  render();
  try {
    await apiPost({ action: 'status', id, status });
  } catch (e) {
    Object.assign(task, prev); // roll back on failure
    showToast('Could not update — try again.', true);
    render();
  }
}

async function removeTask(id) {
  const removed = state.tasks.find(t => t.id === id);
  state.tasks = state.tasks.filter(t => t.id !== id);
  render();
  try {
    await apiPost({ action: 'delete', id });
  } catch (e) {
    if (removed) state.tasks.push(removed); // roll back on failure
    showToast('Could not delete — try again.', true);
    render();
  }
}

// ---- Helpers -------------------------------------------------------------
function isOverdue(t) {
  if (!t.dueDate || t.status === 'done') return false;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return new Date(t.dueDate) < today;
}
function daysUntil(dateStr) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(dateStr) - today) / 86400000);
}
function showToast(msg, isError) {
  state.toast = { msg, isError };
  render();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { state.toast = null; render(); }, 2500);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function lastSeenKey(role) { return LAST_SEEN_PREFIX + role; }
function getLastSeen(role) { return Number(localStorage.getItem(lastSeenKey(role)) || 0); }
function markSeen(role) { localStorage.setItem(lastSeenKey(role), String(Date.now())); }

// ---- Notifications ---------------------------------------------------------
function myUnreadTasks() {
  if (!state.identity) return [];
  const lastSeen = getLastSeen(state.identity);
  return state.tasks.filter(t => t.assignee === state.identity && (t.assignedAt || 0) > lastSeen);
}

function checkForNewAssignments() {
  if (!state.identity) return;
  const mine = state.tasks.filter(t => t.assignee === state.identity);
  mine.forEach(t => {
    if (!notifiedIds.has(t.id)) {
      notifiedIds.add(t.id);
      // Only pop an OS notification for tasks that show up after the
      // very first load — otherwise every pre-existing task fires one.
      if (firstSnapshotSeen) {
        fireBrowserNotification('New HR task assigned to you', t.title);
        showToast(`New task assigned to you: ${t.title}`);
      }
    }
  });
  localStorage.setItem(NOTIFIED_IDS_KEY, JSON.stringify([...notifiedIds]));
}

function fireBrowserNotification(title, body) {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    new Notification(title, { body });
  }
}

function requestNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
}

// ---- Time-period bucketing for the "completed over time" stats ------------
function periodKeyAndLabel(ts, mode) {
  const d = new Date(ts);
  if (mode === 'month') {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleString('en-US', { month: 'short' }) + " '" + String(d.getFullYear()).slice(2);
    return { key, label };
  }
  if (mode === 'quarter') {
    const q = Math.floor(d.getMonth() / 3) + 1;
    const key = `${d.getFullYear()}-Q${q}`;
    return { key, label: `Q${q} '${String(d.getFullYear()).slice(2)}` };
  }
  const key = `${d.getFullYear()}`;
  return { key, label: key };
}

function recentPeriods(mode, count) {
  const now = new Date();
  const periods = [];
  for (let i = count - 1; i >= 0; i--) {
    let ts;
    if (mode === 'month') { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); ts = d.getTime(); }
    else if (mode === 'quarter') { const d = new Date(now.getFullYear(), now.getMonth() - i * 3, 1); ts = d.getTime(); }
    else { const d = new Date(now.getFullYear() - i, 0, 1); ts = d.getTime(); }
    periods.push(periodKeyAndLabel(ts, mode));
  }
  const seen = new Set();
  return periods.filter(p => (seen.has(p.key) ? false : (seen.add(p.key), true)));
}

// ---- Analytics -------------------------------------------------------------
function computeAnalytics() {
  const tasks = state.tasks;
  const total = tasks.length;
  const done = tasks.filter(t => t.status === 'done').length;
  const overdue = tasks.filter(isOverdue).length;
  const completionRate = total ? Math.round((done / total) * 100) : 0;

  const byFunction = FUNCTIONS.map(f => {
    const ft = tasks.filter(t => t.function === f.key);
    const fdone = ft.filter(t => t.status === 'done').length;
    const fover = ft.filter(isOverdue).length;
    return {
      key: f.key, label: f.label, color: f.color,
      total: ft.length, done: fdone, overdue: fover,
      pct: ft.length ? Math.round((fdone / ft.length) * 100) : 0
    };
  });

  const statusDist = STATUSES.map(s => ({
    name: STATUS_LABEL[s], value: tasks.filter(t => t.status === s).length, color: STATUS_COLOR[s]
  }));

  const assigneeMap = {};
  tasks.filter(t => t.status !== 'done').forEach(t => {
    const label = TEAM_MAP[t.assignee] ? TEAM_MAP[t.assignee].label : t.assignee;
    assigneeMap[label] = (assigneeMap[label] || 0) + 1;
  });
  const workload = Object.entries(assigneeMap)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const teamProgress = TEAM.map(m => {
    const mt = tasks.filter(t => t.assignee === m.key);
    const mdone = mt.filter(t => t.status === 'done').length;
    const mover = mt.filter(isOverdue).length;
    return {
      key: m.key, label: m.label, color: m.color,
      total: mt.length, done: mdone, overdue: mover,
      pct: mt.length ? Math.round((mdone / mt.length) * 100) : 0
    };
  });

  const periodCount = state.periodMode === 'month' ? 6 : state.periodMode === 'quarter' ? 4 : 3;
  const periods = recentPeriods(state.periodMode, periodCount);
  const completedTasks = tasks.filter(t => t.status === 'done' && t.completedAt);
  const timeMatrix = FUNCTIONS.map(f => {
    const row = { label: f.label, color: f.color, cells: periods.map(() => 0) };
    completedTasks.filter(t => t.function === f.key).forEach(t => {
      const { key } = periodKeyAndLabel(t.completedAt, state.periodMode);
      const idx = periods.findIndex(p => p.key === key);
      if (idx !== -1) row.cells[idx] += 1;
    });
    return row;
  });
  const timeTotals = periods.map((_, i) => timeMatrix.reduce((s, r) => s + r.cells[i], 0));

  return { total, done, overdue, completionRate, byFunction, statusDist, workload, teamProgress, periods, timeMatrix, timeTotals };
}

// ---- Rendering -------------------------------------------------------------
function render() {
  const app = document.getElementById('app');
  if (!state.ready) return;

  if (!state.identity || state.showIdentityModal) {
    app.innerHTML = renderIdentityModal();
    bindEvents();
    return;
  }

  app.innerHTML = `
    <div class="wrap">
      ${renderHeader()}
      ${state.view === 'board' ? renderBoard() : state.view === 'analytics' ? renderAnalytics() : renderReports()}
    </div>
    ${state.showForm ? renderModal() : ''}
    ${state.toast ? `<div class="toast ${state.toast.isError ? 'error' : ''}">${esc(state.toast.msg)}</div>` : ''}
  `;
  bindEvents();
}

function renderIdentityModal() {
  const cards = TEAM.map(m => `
    <button class="identity-card" data-action="identity-select" data-role="${m.key}" style="--role-color:${m.color}">
      <span class="identity-dot" style="background:${m.color}"></span>${esc(m.label)}
    </button>
  `).join('');
  return `
    <div class="modal-overlay">
      <div class="modal">
        <div class="modal-head">
          <div class="modal-title">Who are you on this device?</div>
          ${state.identity ? `<button class="modal-close" data-action="identity-cancel">✕</button>` : ''}
        </div>
        <div style="font-size:12.5px;color:var(--sub);margin-bottom:12px;">
          This tells the board who to notify when a task is assigned to you. Pick once per device — you can change it later from the header.
        </div>
        <div class="identity-list">${cards}</div>
      </div>
    </div>
  `;
}

function renderHeader() {
  const unread = myUnreadTasks();
  const me = TEAM_MAP[state.identity];
  return `
    <div class="header">
      <div>
        <div class="eyebrow">HR Operations</div>
        <h1 class="title">Task Roster</h1>
      </div>
      <div class="header-right">
        <span class="badge-shared" title="${state.lastSync ? 'Last synced ' + new Date(state.lastSync).toLocaleTimeString() : ''}">${state.syncing ? '↻ Syncing…' : '● Synced with Google Sheet'}</span>
        <button class="bell-btn" data-action="refresh" title="Refresh now">↻</button>
        <button class="identity-pill" data-action="identity-open" style="--role-color:${me.color}">
          <span class="identity-dot" style="background:${me.color}"></span>You: ${esc(me.label)}
        </button>
        <button class="bell-btn" data-action="notif-toggle" title="Notifications">
          🔔${unread.length > 0 ? `<span class="bell-badge">${unread.length}</span>` : ''}
        </button>
        <div class="tabs">
          <button class="tab-btn ${state.view === 'board' ? 'active' : ''}" data-action="view" data-view="board">Board</button>
          <button class="tab-btn ${state.view === 'analytics' ? 'active' : ''}" data-action="view" data-view="analytics">Analytics</button>
          <button class="tab-btn ${state.view === 'reports' ? 'active' : ''}" data-action="view" data-view="reports">Reports</button>
        </div>
      </div>
    </div>
    ${state.showNotif ? renderNotifPanel(unread) : ''}
  `;
}

function renderNotifPanel(unread) {
  return `
    <div class="notif-panel">
      <div class="notif-head">Tasks assigned to you</div>
      ${unread.length === 0 ? '<div class="empty-note" style="padding:14px 0;">Nothing new.</div>' : unread.map(t => `
        <div class="notif-row">
          <span class="card-dot" style="background:${FN_MAP[t.function].color}"></span>
          <div>
            <div class="notif-title">${esc(t.title)}</div>
            <div class="notif-sub">${FN_MAP[t.function].label}${t.dueDate ? ' · due ' + t.dueDate : ''}</div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderBoard() {
  const filtered = state.filterFn === 'all' ? state.tasks : state.tasks.filter(t => t.function === state.filterFn);
  const columns = STATUSES.map(s => ({ status: s, items: filtered.filter(t => t.status === s) }));

  const pills = [`<button class="pill ${state.filterFn === 'all' ? 'active' : ''}" data-action="filter" data-fn="all">All</button>`]
    .concat(FUNCTIONS.map(f => `
      <button class="pill ${state.filterFn === f.key ? 'active' : ''}" data-action="filter" data-fn="${f.key}"
        style="--pill-color:${f.color};--pill-bg:${f.color}1A;">
        <span class="dot" style="background:${f.color}"></span>${esc(f.label)}
      </button>
    `)).join('');

  const cols = columns.map(col => `
    <div class="column">
      <div class="column-head">
        <div class="column-title">${STATUS_LABEL[col.status]}</div>
        <div class="column-count">${col.items.length}</div>
      </div>
      ${col.items.length === 0 ? '<div class="empty-col">Nothing here.</div>' : col.items.map(t => renderCard(t)).join('')}
    </div>
  `).join('');

  return `
    <div class="board-controls">
      <div class="pills">${pills}</div>
      <button class="btn-primary" data-action="add-open">+ New task</button>
    </div>
    <div class="board">${cols}</div>
  `;
}

function renderCard(t) {
  const fn = FN_MAP[t.function];
  const assignee = TEAM_MAP[t.assignee] || { label: t.assignee, color: '#999' };
  const overdue = isOverdue(t);
  const otherStatuses = STATUSES.filter(s => s !== t.status);
  return `
    <div class="card ${overdue ? 'overdue' : ''}">
      <div class="card-top">
        <span class="card-dot" style="background:${fn.color}"></span>
        <div class="card-title">${esc(t.title)}</div>
        <button class="card-del" data-action="delete" data-id="${t.id}" title="Delete">✕</button>
      </div>
      <div class="card-meta">
        <span class="priority-tag" style="background:${PRIORITY_STYLE[t.priority].bg};color:${PRIORITY_STYLE[t.priority].fg}">${PRIORITY_STYLE[t.priority].label}</span>
        <span class="assignee-tag" style="color:${assignee.color}">${esc(assignee.label)}</span>
        ${t.dueDate ? `<span class="${overdue ? 'due-overdue' : ''}">${overdue ? `⚠ ${Math.abs(daysUntil(t.dueDate))}d overdue` : t.dueDate}</span>` : ''}
      </div>
      <div class="card-actions">
        ${otherStatuses.map(s => `<button data-action="status" data-id="${t.id}" data-status="${s}">${STATUS_LABEL[s]}</button>`).join('')}
      </div>
    </div>
  `;
}

function renderModal() {
  const opts = FUNCTIONS.map(f => `<option value="${f.key}">${esc(f.label)}</option>`).join('');
  const prioOpts = PRIORITIES.map(p => `<option value="${p}">${PRIORITY_STYLE[p].label}</option>`).join('');
  const teamOpts = TEAM.map(m => `<option value="${m.key}" ${m.key === state.identity ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  return `
    <div class="modal-overlay" data-action="modal-overlay">
      <div class="modal" onclick="event.stopPropagation()">
        <div class="modal-head">
          <div class="modal-title">New task</div>
          <button class="modal-close" data-action="add-close">✕</button>
        </div>
        <div class="form-col">
          <div class="field-label">Title</div>
          <input id="f-title" placeholder="e.g. Schedule exit interview" />
          <div class="field-label">Function</div>
          <select id="f-function">${opts}</select>
          <div class="field-row">
            <div>
              <div class="field-label">Assign to</div>
              <select id="f-assignee">${teamOpts}</select>
            </div>
            <div>
              <div class="field-label">Priority</div>
              <select id="f-priority">${prioOpts}</select>
            </div>
          </div>
          <div class="field-label">Due date</div>
          <input id="f-due" type="date" />
          <button class="btn-submit" data-action="add-submit">Add task</button>
        </div>
      </div>
    </div>
  `;
}

function renderAnalytics() {
  const a = computeAnalytics();

  const kpis = `
    <div class="kpi-row">
      <div class="kpi"><div class="kpi-label">Total tasks</div><div class="kpi-value-row"><span class="kpi-value">${a.total}</span></div></div>
      <div class="kpi"><div class="kpi-label">Completed</div><div class="kpi-value-row"><span class="kpi-value" style="color:var(--accent)">${a.done}</span><span class="kpi-sub">${a.completionRate}%</span></div></div>
      <div class="kpi"><div class="kpi-label">Overdue</div><div class="kpi-value-row"><span class="kpi-value" style="color:${a.overdue > 0 ? 'var(--danger)' : 'inherit'}">${a.overdue}</span></div></div>
      <div class="kpi"><div class="kpi-label">Team members</div><div class="kpi-value-row"><span class="kpi-value">${TEAM.length}</span></div></div>
    </div>
  `;

  const rings = `
    <div class="panel">
      <div class="panel-title">Function health — completion rate</div>
      <div class="rings-row">
        ${a.byFunction.map(f => `
          <div class="ring-item">
            ${ringSvg(f.pct, f.color, f.overdue)}
            <div class="ring-label"><span class="dot" style="background:${f.color};width:8px;height:8px;border-radius:50%;display:inline-block;"></span>${esc(f.label)}</div>
            <div class="ring-sub">${f.done}/${f.total} done</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  const teamRings = `
    <div class="panel">
      <div class="panel-title">Team member progress</div>
      <div class="rings-row">
        ${a.teamProgress.map(m => `
          <div class="ring-item">
            ${ringSvg(m.pct, m.color, m.overdue)}
            <div class="ring-label"><span class="dot" style="background:${m.color};width:8px;height:8px;border-radius:50%;display:inline-block;"></span>${esc(m.label)}</div>
            <div class="ring-sub">${m.done}/${m.total} done${m.overdue > 0 ? ` · ${m.overdue} overdue` : ''}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  const maxByFn = Math.max(1, ...a.byFunction.map(f => f.total));
  const barChart = `
    <div class="panel chart-panel">
      <div class="panel-title">Tasks by function</div>
      <div class="bars">
        ${a.byFunction.map(f => `
          <div class="bar-col">
            <div class="bar-value">${f.total}</div>
            <div class="bar-shape" style="height:${f.total ? (f.total / maxByFn) * 140 : 2}px;background:${f.color};"></div>
            <div class="bar-label">${esc(f.label)}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  const donutChart = `
    <div class="panel chart-panel">
      <div class="panel-title">Status distribution</div>
      <div class="donut-wrap">
        ${donutSvg(a.statusDist)}
        <div class="legend">
          ${a.statusDist.map(s => `
            <div class="legend-row"><span class="legend-dot" style="background:${s.color}"></span>${s.name}<span class="legend-count">${s.value}</span></div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  const maxWorkload = Math.max(1, ...a.workload.map(w => w.count));
  const workloadChart = `
    <div class="panel chart-panel ${a.workload.length > 5 ? 'wide' : ''}">
      <div class="panel-title">Active workload by team member</div>
      ${a.workload.length === 0 ? '<div class="empty-note">No active tasks assigned.</div>' : `
        <div class="hbars">
          ${a.workload.map(w => `
            <div class="hbar-row">
              <div class="hbar-name">${esc(w.name)}</div>
              <div class="hbar-track"><div class="hbar-fill" style="width:${(w.count / maxWorkload) * 100}%"></div></div>
              <div class="hbar-count">${w.count}</div>
            </div>
          `).join('')}
        </div>
      `}
    </div>
  `;

  const periodToggle = PERIOD_MODES.map(m => `
    <button class="period-btn ${state.periodMode === m ? 'active' : ''}" data-action="period" data-mode="${m}">${PERIOD_LABEL[m]}</button>
  `).join('');

  const timeTable = `
    <div class="panel">
      <div class="panel-title-row">
        <div class="panel-title" style="margin-bottom:0;">Completed tasks over time — by function</div>
        <div class="period-toggle">${periodToggle}</div>
      </div>
      <div class="table-scroll">
        <table class="stats-table">
          <thead>
            <tr>
              <th>Function</th>
              ${a.periods.map(p => `<th>${esc(p.label)}</th>`).join('')}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            ${a.timeMatrix.map(row => `
              <tr>
                <td class="fn-cell"><span class="dot" style="background:${row.color};width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:6px;"></span>${esc(row.label)}</td>
                ${row.cells.map(c => `<td class="${c > 0 ? 'has-value' : ''}">${c || '–'}</td>`).join('')}
                <td class="total-cell">${row.cells.reduce((s, c) => s + c, 0)}</td>
              </tr>
            `).join('')}
            <tr class="totals-row">
              <td>All functions</td>
              ${a.timeTotals.map(t => `<td>${t || '–'}</td>`).join('')}
              <td class="total-cell">${a.timeTotals.reduce((s, t) => s + t, 0)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  return `
    ${kpis}
    ${rings}
    ${teamRings}
    <div class="charts-grid">
      ${barChart}
      ${donutChart}
      ${workloadChart}
    </div>
    ${timeTable}
  `;
}

// ---- Progress reports (department + per team member, by period) ------------
function reportPeriodRange(mode, offset) {
  const now = new Date();
  let start, end, label;
  if (mode === 'month') {
    start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    label = start.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  } else if (mode === 'quarter') {
    const qStart = Math.floor(now.getMonth() / 3) * 3 + offset * 3;
    start = new Date(now.getFullYear(), qStart, 1);
    end = new Date(start.getFullYear(), start.getMonth() + 3, 1);
    label = 'Q' + (Math.floor(start.getMonth() / 3) + 1) + ' ' + start.getFullYear();
  } else {
    start = new Date(now.getFullYear() + offset, 0, 1);
    end = new Date(start.getFullYear() + 1, 0, 1);
    label = String(start.getFullYear());
  }
  return { start: start.getTime(), end: end.getTime(), label };
}

function dueEndOfDay(dateStr) {
  return new Date(dateStr + 'T23:59:59').getTime();
}

// Stats for one entity (the whole department, or one team member).
function reportStats(tasks, range) {
  const assigned = tasks.filter(t => (t.assignedAt || 0) >= range.start && (t.assignedAt || 0) < range.end);
  const completed = tasks.filter(t => t.completedAt && t.completedAt >= range.start && t.completedAt < range.end);
  const onTime = completed.filter(t => !t.dueDate || t.completedAt <= dueEndOfDay(t.dueDate)).length;
  const late = completed.length - onTime;
  const assignedDone = assigned.filter(t => t.status === 'done').length;
  const stillOpen = assigned.length - assignedDone;
  const pct = assigned.length ? Math.round((assignedDone / assigned.length) * 100) : (completed.length ? 100 : 0);
  const onTimePct = completed.length ? Math.round((onTime / completed.length) * 100) : 0;
  const byFn = FUNCTIONS
    .map(f => ({ label: f.label, color: f.color, count: completed.filter(t => t.function === f.key).length }))
    .filter(f => f.count > 0);
  return { assigned: assigned.length, completed: completed.length, onTime, late, stillOpen, pct, onTimePct, byFn };
}

function fnBreakdownBar(byFn) {
  const total = byFn.reduce((s, f) => s + f.count, 0);
  if (!total) return '<div class="empty-note" style="padding:8px 0;">No tasks completed in this period.</div>';
  const segs = byFn.map(f => `<div style="width:${(f.count / total) * 100}%;background:${f.color};" title="${esc(f.label)}: ${f.count}"></div>`).join('');
  const legend = byFn.map(f => `
    <span class="fn-legend-item"><span class="dot" style="background:${f.color};width:8px;height:8px;border-radius:50%;display:inline-block;"></span>${esc(f.label)} <b>${f.count}</b></span>
  `).join('');
  return `<div class="fn-breakbar">${segs}</div><div class="fn-legend">${legend}</div>`;
}

function statPills(s) {
  return `
    <div class="report-stats">
      <div class="rstat"><div class="rstat-value">${s.assigned}</div><div class="rstat-label">Assigned</div></div>
      <div class="rstat"><div class="rstat-value" style="color:var(--accent)">${s.completed}</div><div class="rstat-label">Completed</div></div>
      <div class="rstat"><div class="rstat-value">${s.onTime}</div><div class="rstat-label">On time</div></div>
      <div class="rstat"><div class="rstat-value" style="color:${s.late > 0 ? 'var(--warn)' : 'inherit'}">${s.late}</div><div class="rstat-label">Late</div></div>
      <div class="rstat"><div class="rstat-value" style="color:${s.stillOpen > 0 ? 'var(--danger)' : 'inherit'}">${s.stillOpen}</div><div class="rstat-label">Still open</div></div>
    </div>
  `;
}

function renderReports() {
  const range = reportPeriodRange(state.reportMode, state.reportOffset);
  const dept = reportStats(state.tasks, range);
  const members = TEAM.map(m => ({
    ...m,
    stats: reportStats(state.tasks.filter(t => t.assignee === m.key), range),
  }));

  const modeToggle = PERIOD_MODES.map(m => `
    <button class="period-btn ${state.reportMode === m ? 'active' : ''}" data-action="report-mode" data-mode="${m}">${PERIOD_LABEL[m]}</button>
  `).join('');

  const controls = `
    <div class="report-controls">
      <div class="period-toggle">${modeToggle}</div>
      <div class="period-nav">
        <button class="nav-btn" data-action="report-prev" title="Previous period">◀</button>
        <span class="period-label">${esc(range.label)}</span>
        <button class="nav-btn" data-action="report-next" ${state.reportOffset >= 0 ? 'disabled' : ''} title="Next period">▶</button>
      </div>
      <button class="btn-primary" data-action="print-report">🖨 Print / Save PDF</button>
    </div>
  `;

  const deptPanel = `
    <div class="panel report-panel">
      <div class="report-head">
        <div>
          <div class="panel-title" style="margin-bottom:2px;">Department progress — whole HR team</div>
          <div class="report-sub">${esc(range.label)} · generated ${new Date().toLocaleDateString()}</div>
        </div>
        ${ringSvg(dept.pct, '#1E8A76', 0)}
      </div>
      ${statPills(dept)}
      <div class="report-note">Completion rate: <b>${dept.pct}%</b> of tasks assigned this period are done · On-time rate: <b>${dept.onTimePct}%</b> of completions met their due date.</div>
      <div class="panel-title" style="margin:14px 0 8px;">Completed work by HR function</div>
      ${fnBreakdownBar(dept.byFn)}
    </div>
  `;

  const memberCards = members.map(m => `
    <div class="panel report-panel member-panel" style="--role-color:${m.color}">
      <div class="report-head">
        <div class="ring-label" style="font-size:13px;font-weight:700;">
          <span class="dot" style="background:${m.color};width:9px;height:9px;border-radius:50%;display:inline-block;"></span>${esc(m.label)}
        </div>
        ${ringSvg(m.stats.pct, m.color, 0)}
      </div>
      ${statPills(m.stats)}
      <div class="report-note">On-time rate: <b>${m.stats.onTimePct}%</b></div>
      ${fnBreakdownBar(m.stats.byFn)}
    </div>
  `).join('');

  const comparisonTable = `
    <div class="panel">
      <div class="panel-title">Summary table — ${esc(range.label)}</div>
      <div class="table-scroll">
        <table class="stats-table">
          <thead>
            <tr><th style="text-align:left;">Team member</th><th>Assigned</th><th>Completed</th><th>On time</th><th>Late</th><th>Still open</th><th>Completion</th><th>On-time rate</th></tr>
          </thead>
          <tbody>
            ${members.map(m => `
              <tr>
                <td class="fn-cell"><span class="dot" style="background:${m.color};width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:6px;"></span>${esc(m.label)}</td>
                <td>${m.stats.assigned || '–'}</td>
                <td class="${m.stats.completed ? 'has-value' : ''}">${m.stats.completed || '–'}</td>
                <td>${m.stats.onTime || '–'}</td>
                <td>${m.stats.late || '–'}</td>
                <td>${m.stats.stillOpen || '–'}</td>
                <td class="has-value">${m.stats.pct}%</td>
                <td>${m.stats.onTimePct}%</td>
              </tr>
            `).join('')}
            <tr class="totals-row">
              <td>Whole department</td>
              <td>${dept.assigned}</td>
              <td>${dept.completed}</td>
              <td>${dept.onTime}</td>
              <td>${dept.late}</td>
              <td>${dept.stillOpen}</td>
              <td class="total-cell">${dept.pct}%</td>
              <td>${dept.onTimePct}%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="report-note" style="margin-top:10px;">
        <b>How to read this:</b> "Assigned" = tasks given out during ${esc(range.label)}. "Completed" = tasks finished during ${esc(range.label)} (including older tasks finished now). "Completion" = share of this period's assigned tasks already done. "On time" = finished on or before the due date.
      </div>
    </div>
  `;

  return `
    ${controls}
    <div class="print-title">HR Department Progress Report — ${esc(range.label)}</div>
    ${deptPanel}
    <div class="member-grid">${memberCards}</div>
    ${comparisonTable}
  `;
}

function ringSvg(pct, color, overdue) {
  const size = 64, stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const dash = c * (pct / 100);
  return `
    <div class="ring-wrap">
      <svg width="${size}" height="${size}" style="transform:rotate(-90deg)">
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#EDEEF1" stroke-width="${stroke}" />
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
          stroke-dasharray="${dash} ${c - dash}" stroke-linecap="round" />
      </svg>
      <div class="ring-pct">${pct}%</div>
      ${overdue > 0 ? `<div class="ring-badge">${overdue}</div>` : ''}
    </div>
  `;
}

function donutSvg(dist) {
  const size = 170, stroke = 22, r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const total = dist.reduce((s, d) => s + d.value, 0) || 1;
  let offset = 0;
  const segs = dist.map(d => {
    const len = (d.value / total) * c;
    const seg = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${d.color}" stroke-width="${stroke}"
      stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-offset}" />`;
    offset += len;
    return seg;
  }).join('');
  return `
    <svg width="${size}" height="${size}" style="transform:rotate(-90deg)">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#EEF0F3" stroke-width="${stroke}" />
      ${segs}
    </svg>
  `;
}

// ---- Event delegation -------------------------------------------------------
function bindEvents() {
  const app = document.getElementById('app');
  app.onclick = (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'view') { state.view = el.dataset.view; render(); }
    else if (action === 'filter') { state.filterFn = el.dataset.fn; render(); }
    else if (action === 'add-open') { state.showForm = true; render(); }
    else if (action === 'add-close' || action === 'modal-overlay') { state.showForm = false; render(); }
    else if (action === 'add-submit') {
      const form = {
        title: document.getElementById('f-title').value,
        function: document.getElementById('f-function').value,
        assignee: document.getElementById('f-assignee').value,
        priority: document.getElementById('f-priority').value,
        dueDate: document.getElementById('f-due').value,
      };
      addTask(form).then(() => { state.showForm = false; render(); });
    }
    else if (action === 'status') { setStatus(el.dataset.id, el.dataset.status); }
    else if (action === 'delete') { removeTask(el.dataset.id); }
    else if (action === 'identity-open') { state.showIdentityModal = true; render(); }
    else if (action === 'identity-cancel') { state.showIdentityModal = false; render(); }
    else if (action === 'identity-select') {
      state.identity = el.dataset.role;
      localStorage.setItem(IDENTITY_KEY, state.identity);
      state.showIdentityModal = false;
      markSeen(state.identity);
      requestNotificationPermission();
      render();
    }
    else if (action === 'notif-toggle') {
      state.showNotif = !state.showNotif;
      if (state.showNotif) markSeen(state.identity);
      render();
    }
    else if (action === 'period') { state.periodMode = el.dataset.mode; render(); }
    else if (action === 'report-mode') { state.reportMode = el.dataset.mode; state.reportOffset = 0; render(); }
    else if (action === 'report-prev') { state.reportOffset -= 1; render(); }
    else if (action === 'report-next') { if (state.reportOffset < 0) { state.reportOffset += 1; render(); } }
    else if (action === 'print-report') { window.print(); }
    else if (action === 'refresh') { loadTasks(true); render(); }
  };
}

// ---- Boot -------------------------------------------------------------
if (checkConfig()) {
  loadTasks(true);
  startPolling();
}
