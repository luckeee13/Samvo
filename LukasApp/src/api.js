'use strict';
// Alla API-anrop. Varje route anger vilken behörighet som krävs, och den kontrolleras
// här på servern innan något läses eller ändras. Gränssnittet döljer bara knappar.
const crypto = require('node:crypto');
const { get, all, run, tx } = require('./db');
const auth = require('./auth');
const P = require('./permissions');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };
const now = () => new Date().toISOString();
const localDate = (d = new Date()) => d.toLocaleDateString('sv-SE');

// ---------- Validering ----------
function text(v, label, { max = 200, required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') fail(400, `${label} är ogiltigt.`);
  v = String(v).trim();
  if (required && !v) fail(400, `${label} måste fyllas i.`);
  if (v.length > max) fail(400, `${label} får vara högst ${max} tecken.`);
  return v;
}
function money(v, label, { positive = false } = {}) {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < 0 || n > 10000000) fail(400, `${label} är ogiltigt.`);
  const ore = Math.round(n * 100);
  if (positive && ore <= 0) fail(400, `${label} måste vara större än 0.`);
  return ore;
}
function integer(v, label, { min = 0, max = 1000000 } = {}) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} är ogiltigt.`);
  return n;
}
function date(v, label, { required = true } = {}) {
  if (!v && !required) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) fail(400, `${label} är ogiltigt.`);
  return v;
}
function time(v, label) {
  if (!v) return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) fail(400, `${label} är ogiltig.`);
  return v;
}
function oneOf(v, list, label) {
  if (!list.includes(v)) fail(400, `${label} är ogiltigt.`);
  return v;
}
function email(v) {
  v = text(v, 'E-postadress', { required: true, max: 200 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) fail(400, 'Ange en giltig e-postadress.');
  return v;
}
function password(v) {
  if (typeof v !== 'string' || v.length < 8) fail(400, 'Lösenordet måste vara minst 8 tecken.');
  if (v.length > 200) fail(400, 'Lösenordet är för långt.');
  return v;
}
const kr = (ore) => `${(ore / 100).toLocaleString('sv-SE', { maximumFractionDigits: 2 })} kr`;

// ---------- Begränsning av försök (inloggning, koder) ----------
const buckets = new Map();
function limit(key, max, windowMs = 15 * 60 * 1000) {
  const t = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < t) { b = { count: 0, reset: t + windowMs }; buckets.set(key, b); }
  if (++b.count > max) fail(429, 'För många försök. Vänta en stund och försök igen.');
}
setInterval(() => {
  const t = Date.now();
  for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k);
  auth.cleanupSessions();
}, 10 * 60 * 1000).unref();

// ---------- Behörigheter ----------
function effectivePerms(companyId, userId, isOwner) {
  if (isOwner) return new Set(P.KEYS);
  const set = new Set();
  const rows = all(
    'SELECT r.permissions FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND r.company_id = ?',
    userId, companyId,
  );
  for (const r of rows) for (const k of JSON.parse(r.permissions)) if (P.KEYS.includes(k)) set.add(k);
  for (const o of all('SELECT perm, allow FROM member_overrides WHERE user_id = ? AND company_id = ?', userId, companyId)) {
    if (o.allow) set.add(o.perm); else set.delete(o.perm);
  }
  return set;
}

function rolePerms(companyId, userId) {
  const set = new Set();
  const rows = all(
    'SELECT r.permissions FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND r.company_id = ?',
    userId, companyId,
  );
  for (const r of rows) for (const k of JSON.parse(r.permissions)) if (P.KEYS.includes(k)) set.add(k);
  return set;
}

// Den som inte är VD får bara dela ut behörigheter som hen själv har.
function assertGrantable(ctx, perms) {
  if (ctx.isOwner) return;
  for (const p of perms) {
    if (!ctx.perms.has(p)) fail(403, 'Du kan inte dela ut behörigheter som du inte själv har.');
  }
}

function usersWithPerm(companyId, perm) {
  const company = get('SELECT owner_id FROM companies WHERE id = ?', companyId);
  return all("SELECT user_id FROM memberships WHERE company_id = ? AND status = 'active'", companyId)
    .map((m) => m.user_id)
    .filter((uid) => effectivePerms(companyId, uid, uid === company.owner_id).has(perm));
}

function visibleAreas(ctx) {
  const areas = ['team', 'calendar', 'tasks', 'settings'];
  if (ctx.can('economy.view')) areas.push('economy');
  if (ctx.can('products.view')) areas.push('products');
  return areas;
}

// ---------- Logg och notiser ----------
function log(ctx, area, action, summary, { ref = null, oldValue, newValue } = {}) {
  run(
    'INSERT INTO activity (company_id, user_id, area, action, ref, summary, old_value, new_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ctx.company.id, ctx.user.id, area, action, ref, summary,
    oldValue === undefined ? null : JSON.stringify(oldValue),
    newValue === undefined ? null : JSON.stringify(newValue),
    now(),
  );
}

function notify(companyId, userIds, textValue, link = '', exceptUserId = null) {
  const seen = new Set();
  for (const uid of userIds) {
    if (uid === exceptUserId || seen.has(uid)) continue;
    seen.add(uid);
    run('INSERT INTO notifications (company_id, user_id, text, link, created_at) VALUES (?, ?, ?, ?, ?)', companyId, uid, textValue, link, now());
  }
}

function activeMemberIds(companyId) {
  return all("SELECT user_id FROM memberships WHERE company_id = ? AND status = 'active'", companyId).map((m) => m.user_id);
}

// ---------- Hjälpfunktioner ----------
function makeInviteCode(companyName) {
  let prefix = String(companyName).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\bUF\b/g, '').replace(/[^A-Z]/g, '').slice(0, 6);
  if (prefix.length < 3) prefix = 'POSTLY';
  for (let i = 0; i < 50; i++) {
    const code = `${prefix}-${crypto.randomInt(1000, 10000)}`;
    if (!get('SELECT 1 FROM companies WHERE invite_code = ?', code)) return code;
  }
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function seedRoles(companyId) {
  P.DEFAULT_ROLES.forEach((r, i) => {
    run('INSERT INTO roles (company_id, name, description, permissions, sort) VALUES (?, ?, ?, ?, ?)',
      companyId, r.name, r.description, JSON.stringify(r.permissions), i);
  });
}

function memberOf(ctx, userId, { status = 'active' } = {}) {
  const m = get(
    'SELECT m.*, u.name, u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.user_id = ? AND m.company_id = ?',
    userId, ctx.company.id,
  );
  if (!m || (status && m.status !== status)) fail(404, 'Medlemmen hittades inte.');
  return m;
}

function roleNames(companyId, userId) {
  return all(
    'SELECT r.name FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = ? AND r.company_id = ? ORDER BY r.sort, r.name',
    userId, companyId,
  ).map((r) => r.name);
}

function removeMembership(companyId, userId) {
  run('DELETE FROM member_roles WHERE user_id = ? AND company_id = ?', userId, companyId);
  run('DELETE FROM member_overrides WHERE user_id = ? AND company_id = ?', userId, companyId);
  run('DELETE FROM event_attendees WHERE user_id = ? AND event_id IN (SELECT id FROM events WHERE company_id = ?)', userId, companyId);
  run("UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ? AND company_id = ? AND status != 'done'", userId, companyId);
  run('DELETE FROM notifications WHERE user_id = ? AND company_id = ?', userId, companyId);
  run('DELETE FROM memberships WHERE user_id = ? AND company_id = ?', userId, companyId);
}

const fmtDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' }).replace('.', '');

// ---------- Router ----------
const routes = [];
function on(method, pattern, opts, handler) {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '(\\d+)'; })}$`);
  routes.push({ method, re, keys, opts, handler });
}

function loadContext(req) {
  const ctx = { user: null, membership: null, company: null, isOwner: false, perms: new Set() };
  ctx.can = (p) => ctx.isOwner || ctx.perms.has(p);
  const session = auth.readSession(req);
  if (!session) return ctx;
  ctx.user = get('SELECT id, email, name FROM users WHERE id = ?', session.user_id) || null;
  if (!ctx.user) return ctx;
  ctx.membership = get('SELECT * FROM memberships WHERE user_id = ?', ctx.user.id) || null;
  if (ctx.membership && ctx.membership.status === 'active') {
    ctx.company = get('SELECT * FROM companies WHERE id = ?', ctx.membership.company_id);
    ctx.isOwner = ctx.company.owner_id === ctx.user.id;
    ctx.perms = effectivePerms(ctx.company.id, ctx.user.id, ctx.isOwner);
  }
  return ctx;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '');
    if (!type.startsWith('application/json')) { reject(new HttpError(415, 'Fel format på förfrågan.')); return; }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 200 * 1024) { reject(new HttpError(413, 'Förfrågan är för stor.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw ? JSON.parse(raw) : {};
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('bad');
        resolve(body);
      } catch { reject(new HttpError(400, 'Ogiltig JSON.')); }
    });
    req.on('error', reject);
  });
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function handleApi(req, res, url) {
  try {
    const route = routes.find((r) => r.method === req.method && r.re.test(url.pathname));
    if (!route) fail(404, 'Hittades inte.');
    let body = {};
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (origin) {
        let host = '';
        try { host = new URL(origin).host; } catch { /* ogiltig origin */ }
        if (host !== req.headers.host) fail(403, 'Otillåten förfrågan.');
      }
      body = await readJson(req);
    }
    const match = url.pathname.match(route.re);
    const params = {};
    route.keys.forEach((k, i) => { params[k] = Number(match[i + 1]); });

    const ctx = loadContext(req);
    Object.assign(ctx, { req, res, body, params, query: url.searchParams, ip: req.socket.remoteAddress || '' });

    const need = route.opts.auth || 'member';
    if (need !== 'none' && !ctx.user) fail(401, 'Du är inte inloggad.');
    if (need === 'member' && !ctx.company) fail(403, 'Du har inte tillgång till ett företag ännu.');
    if (route.opts.perm && !ctx.can(route.opts.perm)) fail(403, 'Du saknar behörighet för detta.');
    if (route.opts.owner && !ctx.isOwner) fail(403, 'Bara VD kan göra detta.');

    const result = await route.handler(ctx);
    send(res, 200, result === undefined ? { ok: true } : result);
  } catch (err) {
    if (err instanceof HttpError) send(res, err.status, { error: err.message });
    else { console.error(err); send(res, 500, { error: 'Något gick fel på servern.' }); }
  }
}

// =====================================================================
// Konto och inloggning
// =====================================================================
async function findOrCreateUser(b) {
  const name = text(b.name, 'Namn', { required: true, max: 80 });
  const mail = email(b.email);
  const pw = password(b.password);
  const existing = get('SELECT * FROM users WHERE email = ?', mail);
  if (existing) {
    if (!(await auth.verifyPassword(pw, existing.password_hash))) {
      fail(409, 'E-postadressen har redan ett konto. Använd samma lösenord som förut, eller logga in.');
    }
    if (get('SELECT 1 FROM memberships WHERE user_id = ?', existing.id)) fail(409, 'Kontot är redan med i ett företag.');
    return { userId: existing.id, name: existing.name, hash: null, mail };
  }
  return { userId: null, name, hash: await auth.hashPassword(pw), mail };
}

on('POST', '/api/auth/register-company', { auth: 'none' }, async (ctx) => {
  limit(`register:${ctx.ip}`, 10);
  const companyName = text(ctx.body.companyName, 'Företagsnamn', { required: true, max: 80 });
  const u = await findOrCreateUser(ctx.body);
  const result = tx(() => {
    const userId = u.userId ?? run('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)', u.mail, u.name, u.hash, now()).id;
    const code = makeInviteCode(companyName);
    const companyId = run('INSERT INTO companies (name, kind, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?)', companyName, 'uf', userId, code, now()).id;
    run("INSERT INTO memberships (company_id, user_id, status, created_at, approved_at) VALUES (?, ?, 'active', ?, ?)", companyId, userId, now(), now());
    seedRoles(companyId);
    run('INSERT INTO activity (company_id, user_id, area, action, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      companyId, userId, 'settings', 'company.create', `Skapade företaget ${companyName}`, now());
    return { userId, code };
  });
  auth.startSession(ctx.res, result.userId);
  return { inviteCode: result.code, companyName };
});

on('POST', '/api/auth/join', { auth: 'none' }, async (ctx) => {
  limit(`join:${ctx.ip}`, 20);
  const code = text(ctx.body.code, 'Inbjudningskod', { required: true, max: 30 }).toUpperCase().replace(/\s/g, '');
  const company = get('SELECT * FROM companies WHERE invite_code = ?', code);
  if (!company) fail(404, 'Ingen företagsgrupp har den koden. Kontrollera koden med er VD.');
  const u = await findOrCreateUser(ctx.body);
  const userId = tx(() => {
    const id = u.userId ?? run('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)', u.mail, u.name, u.hash, now()).id;
    run("INSERT INTO memberships (company_id, user_id, status, created_at) VALUES (?, ?, 'pending', ?)", company.id, id, now());
    run('INSERT INTO activity (company_id, user_id, area, action, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      company.id, id, 'team', 'member.request', 'Ansökte om att gå med', now());
    notify(company.id, usersWithPerm(company.id, 'members.manage'), `${u.name} vill gå med i företaget.`, '#/team');
    return id;
  });
  auth.startSession(ctx.res, userId);
  return { status: 'pending', companyName: company.name };
});

on('POST', '/api/auth/login', { auth: 'none' }, async (ctx) => {
  const mail = email(ctx.body.email);
  limit(`login:${ctx.ip}:${mail}`, 10);
  const pw = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  const user = get('SELECT * FROM users WHERE email = ?', mail);
  const ok = user ? await auth.verifyPassword(pw, user.password_hash) : await auth.fakeVerify(pw);
  if (!ok) fail(401, 'Fel e-postadress eller lösenord.');
  auth.startSession(ctx.res, user.id);
  const m = get('SELECT status FROM memberships WHERE user_id = ?', user.id);
  return { status: m ? m.status : 'none' };
});

on('POST', '/api/auth/logout', { auth: 'none' }, (ctx) => {
  auth.endSession(ctx.req, ctx.res);
});

on('POST', '/api/auth/reset', { auth: 'none' }, async (ctx) => {
  limit(`reset:${ctx.ip}`, 10);
  const mail = email(ctx.body.email);
  const code = text(ctx.body.code, 'Återställningskod', { required: true, max: 20 }).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pw = password(ctx.body.password);
  const user = get('SELECT id FROM users WHERE email = ?', mail);
  const row = user && get('SELECT * FROM reset_codes WHERE user_id = ? AND code_hash = ? AND used = 0 AND expires_at > ?', user.id, auth.sha256(code), Date.now());
  if (!row) fail(400, 'Koden är fel eller har gått ut. Be er VD om en ny kod.');
  const hash = await auth.hashPassword(pw);
  tx(() => {
    run('UPDATE users SET password_hash = ? WHERE id = ?', hash, user.id);
    run('UPDATE reset_codes SET used = 1 WHERE user_id = ?', user.id);
    run('DELETE FROM sessions WHERE user_id = ?', user.id);
  });
});

on('POST', '/api/auth/cancel-join', { auth: 'user' }, (ctx) => {
  if (ctx.membership && ctx.membership.status === 'pending') {
    run("DELETE FROM memberships WHERE user_id = ? AND status = 'pending'", ctx.user.id);
  }
});

on('GET', '/api/me', { auth: 'user' }, (ctx) => {
  const out = {
    user: ctx.user,
    status: ctx.membership ? ctx.membership.status : 'none',
    company: null,
    isOwner: ctx.isOwner,
    permissions: [...ctx.perms],
  };
  if (ctx.membership && ctx.membership.status === 'pending') {
    out.pendingCompany = get('SELECT name FROM companies WHERE id = ?', ctx.membership.company_id).name;
  }
  if (ctx.company) {
    out.company = { id: ctx.company.id, name: ctx.company.name, kind: ctx.company.kind };
    out.roles = roleNames(ctx.company.id, ctx.user.id);
  }
  return out;
});

on('GET', '/api/meta', { auth: 'user' }, () => ({
  permissions: P.LIST,
  categories: P.ECONOMY_CATEGORIES,
  departments: P.DEPARTMENTS,
  paymentMethods: P.PAYMENT_METHODS,
  stockReasons: P.STOCK_REASONS,
}));

on('PUT', '/api/account', { auth: 'user' }, (ctx) => {
  const name = text(ctx.body.name, 'Namn', { required: true, max: 80 });
  run('UPDATE users SET name = ? WHERE id = ?', name, ctx.user.id);
});

on('POST', '/api/account/password', { auth: 'user' }, async (ctx) => {
  limit(`pw:${ctx.user.id}`, 10);
  const user = get('SELECT password_hash FROM users WHERE id = ?', ctx.user.id);
  if (!(await auth.verifyPassword(String(ctx.body.current || ''), user.password_hash))) fail(400, 'Nuvarande lösenord är fel.');
  const hash = await auth.hashPassword(password(ctx.body.next));
  run('UPDATE users SET password_hash = ? WHERE id = ?', hash, ctx.user.id);
  auth.endOtherSessions(ctx.req, ctx.user.id);
});

// =====================================================================
// Översikt
// =====================================================================
on('GET', '/api/dashboard', {}, (ctx) => {
  const cid = ctx.company.id;
  const today = localDate();
  const out = {
    company: { name: ctx.company.name },
    memberCount: get("SELECT COUNT(*) n FROM memberships WHERE company_id = ? AND status = 'active'", cid).n,
    pendingCount: ctx.can('members.manage') ? get("SELECT COUNT(*) n FROM memberships WHERE company_id = ? AND status = 'pending'", cid).n : null,
    openTasks: get("SELECT COUNT(*) n FROM tasks WHERE company_id = ? AND status != 'done'", cid).n,
    myTasks: all(
      "SELECT id, title, deadline, status, priority FROM tasks WHERE company_id = ? AND assignee_id = ? AND status != 'done' ORDER BY deadline IS NULL, deadline LIMIT 6",
      cid, ctx.user.id,
    ),
    upcoming: all(
      'SELECT id, title, kind, date, start_time, location, all_members FROM events WHERE company_id = ? AND date >= ? ORDER BY date, start_time LIMIT 5',
      cid, today,
    ),
    economy: null,
    products: null,
  };
  if (ctx.can('economy.view')) {
    const t = get(
      "SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount END), 0) inc, COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount END), 0) exp FROM transactions WHERE company_id = ?",
      cid,
    );
    out.economy = { balance: t.inc - t.exp, income: t.inc, expense: t.exp };
  }
  if (ctx.can('products.view')) {
    const p = get('SELECT COUNT(*) n, COALESCE(SUM(stock), 0) stock FROM products WHERE company_id = ?', cid);
    out.products = {
      count: p.n,
      totalStock: p.stock,
      lowStock: all('SELECT id, name, stock, low_stock FROM products WHERE company_id = ? AND stock <= low_stock ORDER BY stock LIMIT 5', cid),
    };
  }
  const areas = visibleAreas(ctx);
  out.activity = all(
    `SELECT a.summary, a.created_at, a.area, u.name user_name FROM activity a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.company_id = ? AND a.area IN (${areas.map(() => '?').join(',')}) ORDER BY a.id DESC LIMIT 8`,
    cid, ...areas,
  );
  return out;
});

// =====================================================================
// Team, roller och behörigheter
// =====================================================================
on('GET', '/api/members', {}, (ctx) => {
  const cid = ctx.company.id;
  const showPerms = ctx.can('permissions.manage');
  const rows = all(
    `SELECT m.user_id id, m.status, m.created_at, m.approved_at, u.name, u.email
     FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = ? ORDER BY m.status DESC, u.name COLLATE NOCASE`,
    cid,
  ).filter((m) => m.status === 'active' || ctx.can('members.manage'));
  for (const m of rows) {
    m.isOwner = m.id === ctx.company.owner_id;
    m.roleIds = all('SELECT role_id FROM member_roles WHERE user_id = ? AND company_id = ?', m.id, cid).map((r) => r.role_id);
    m.roles = roleNames(cid, m.id);
    if (showPerms && m.status === 'active') m.permissions = [...effectivePerms(cid, m.id, m.isOwner)];
  }
  return { members: rows };
});

on('GET', '/api/members/:id', {}, (ctx) => {
  const id = ctx.params.id;
  if (id !== ctx.user.id && !ctx.can('permissions.manage') && !ctx.can('roles.assign')) fail(403, 'Du saknar behörighet för detta.');
  const m = memberOf(ctx, id);
  const cid = ctx.company.id;
  const isOwner = id === ctx.company.owner_id;
  return {
    member: { id: m.user_id, name: m.name, email: m.email, isOwner },
    roleIds: all('SELECT role_id FROM member_roles WHERE user_id = ? AND company_id = ?', id, cid).map((r) => r.role_id),
    roles: roleNames(cid, id),
    fromRoles: [...rolePerms(cid, id)],
    overrides: Object.fromEntries(all('SELECT perm, allow FROM member_overrides WHERE user_id = ? AND company_id = ?', id, cid).map((o) => [o.perm, o.allow ? 'grant' : 'deny'])),
    effective: [...effectivePerms(cid, id, isOwner)],
  };
});

function validRoleIds(ctx, ids) {
  if (!Array.isArray(ids)) fail(400, 'Roller är ogiltiga.');
  const unique = [...new Set(ids.map(Number))];
  const roles = unique.map((id) => {
    const r = get('SELECT * FROM roles WHERE id = ? AND company_id = ?', id, ctx.company.id);
    if (!r) fail(400, 'En av rollerna finns inte.');
    return r;
  });
  return roles;
}

function setRoles(ctx, userId, roles) {
  const cid = ctx.company.id;
  const current = all('SELECT role_id FROM member_roles WHERE user_id = ? AND company_id = ?', userId, cid).map((r) => r.role_id);
  const added = roles.filter((r) => !current.includes(r.id));
  assertGrantable(ctx, added.flatMap((r) => JSON.parse(r.permissions)));
  run('DELETE FROM member_roles WHERE user_id = ? AND company_id = ?', userId, cid);
  for (const r of roles) run('INSERT INTO member_roles (company_id, user_id, role_id) VALUES (?, ?, ?)', cid, userId, r.id);
}

on('POST', '/api/members/:id/approve', { perm: 'members.manage' }, (ctx) => {
  const m = memberOf(ctx, ctx.params.id, { status: 'pending' });
  const roles = ctx.body.roleIds && ctx.body.roleIds.length ? validRoleIds(ctx, ctx.body.roleIds) : [];
  if (roles.length && !ctx.can('roles.assign')) fail(403, 'Du saknar behörighet att tilldela roller.');
  tx(() => {
    run("UPDATE memberships SET status = 'active', approved_at = ? WHERE user_id = ? AND company_id = ?", now(), m.user_id, ctx.company.id);
    setRoles(ctx, m.user_id, roles);
    log(ctx, 'team', 'member.approve', `Godkände ${m.name} som medlem${roles.length ? ` (${roles.map((r) => r.name).join(', ')})` : ''}`);
    notify(ctx.company.id, [m.user_id], `Du är nu medlem i ${ctx.company.name}.`, '#/oversikt');
    notify(ctx.company.id, activeMemberIds(ctx.company.id), `${m.name} har gått med i företaget.`, '#/team', ctx.user.id);
  });
});

on('DELETE', '/api/members/:id', { perm: 'members.manage' }, (ctx) => {
  const m = memberOf(ctx, ctx.params.id, { status: null });
  if (m.user_id === ctx.company.owner_id) fail(403, 'VD kan inte tas bort. Överlåt VD-rollen först.');
  if (m.user_id === ctx.user.id) fail(400, 'Använd Lämna företaget under Inställningar.');
  if (m.status === 'active' && !ctx.isOwner && effectivePerms(ctx.company.id, m.user_id, false).has('members.manage')) {
    fail(403, 'Bara VD kan ta bort en medlem som själv hanterar medlemmar.');
  }
  tx(() => {
    const before = roleNames(ctx.company.id, m.user_id);
    removeMembership(ctx.company.id, m.user_id);
    if (m.status === 'pending') log(ctx, 'team', 'member.reject', `Nekade förfrågan från ${m.name}`);
    else log(ctx, 'team', 'member.remove', `Tog bort ${m.name} från företaget`, { oldValue: { namn: m.name, roller: before } });
  });
});

on('PUT', '/api/members/:id/roles', { perm: 'roles.assign' }, (ctx) => {
  const m = memberOf(ctx, ctx.params.id);
  if (m.user_id === ctx.company.owner_id && !ctx.isOwner) fail(403, 'Bara VD kan ändra VD:s roller.');
  if (m.user_id === ctx.user.id && !ctx.isOwner) fail(403, 'Du kan inte ändra dina egna roller.');
  const roles = validRoleIds(ctx, ctx.body.roleIds || []);
  tx(() => {
    const before = roleNames(ctx.company.id, m.user_id);
    setRoles(ctx, m.user_id, roles);
    const after = roleNames(ctx.company.id, m.user_id);
    log(ctx, 'team', 'member.roles', `Ändrade roller för ${m.name}`, { oldValue: before, newValue: after });
    notify(ctx.company.id, [m.user_id], `Dina roller har ändrats: ${after.join(', ') || 'inga roller'}.`, '#/team', ctx.user.id);
  });
});

on('PUT', '/api/members/:id/overrides', { perm: 'permissions.manage' }, (ctx) => {
  const m = memberOf(ctx, ctx.params.id);
  if (m.user_id === ctx.company.owner_id) fail(400, 'VD har alltid full behörighet.');
  if (m.user_id === ctx.user.id) fail(403, 'Du kan inte ändra dina egna behörigheter.');
  const input = ctx.body.overrides;
  if (!input || typeof input !== 'object') fail(400, 'Behörigheter är ogiltiga.');
  const next = {};
  for (const [perm, mode] of Object.entries(input)) {
    if (!P.KEYS.includes(perm)) fail(400, 'Okänd behörighet.');
    if (mode === 'grant' || mode === 'deny') next[perm] = mode;
    else if (mode !== 'inherit' && mode !== null) fail(400, 'Ogiltigt val.');
  }
  const cid = ctx.company.id;
  const before = Object.fromEntries(all('SELECT perm, allow FROM member_overrides WHERE user_id = ? AND company_id = ?', m.user_id, cid).map((o) => [o.perm, o.allow ? 'grant' : 'deny']));
  // Den som inte är VD får bara ändra undantag för behörigheter som hen själv har.
  const touched = new Set([...Object.keys(before), ...Object.keys(next)].filter((k) => before[k] !== next[k]));
  assertGrantable(ctx, touched);
  tx(() => {
    run('DELETE FROM member_overrides WHERE user_id = ? AND company_id = ?', m.user_id, cid);
    for (const [perm, mode] of Object.entries(next)) {
      run('INSERT INTO member_overrides (company_id, user_id, perm, allow) VALUES (?, ?, ?, ?)', cid, m.user_id, perm, mode === 'grant' ? 1 : 0);
    }
    const label = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [P.LIST.find((p) => p.key === k).label, v === 'grant' ? 'tillåten' : 'nekad']));
    log(ctx, 'team', 'member.permissions', `Ändrade individuella behörigheter för ${m.name}`, { oldValue: label(before), newValue: label(next) });
    notify(cid, [m.user_id], 'Dina behörigheter har ändrats.', '#/oversikt', ctx.user.id);
  });
});

on('POST', '/api/members/:id/reset-code', { perm: 'members.manage' }, (ctx) => {
  const m = memberOf(ctx, ctx.params.id);
  if (m.user_id === ctx.user.id) fail(400, 'Byt ditt eget lösenord under Inställningar.');
  if (m.user_id === ctx.company.owner_id) fail(403, 'VD:s lösenord kan inte återställas av någon annan.');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  run('UPDATE reset_codes SET used = 1 WHERE user_id = ?', m.user_id);
  run('INSERT INTO reset_codes (user_id, code_hash, expires_at) VALUES (?, ?, ?)', m.user_id, auth.sha256(code), expiresAt);
  log(ctx, 'team', 'member.reset', `Skapade en återställningskod för ${m.name}`);
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt };
});

on('POST', '/api/members/leave', {}, (ctx) => {
  if (ctx.isOwner) fail(400, 'Överlåt VD-rollen till någon annan innan du lämnar företaget.');
  tx(() => {
    log(ctx, 'team', 'member.leave', 'Lämnade företaget');
    removeMembership(ctx.company.id, ctx.user.id);
  });
});

on('POST', '/api/company/transfer', { owner: true }, async (ctx) => {
  const targetId = integer(ctx.body.userId, 'Medlem', { min: 1, max: Number.MAX_SAFE_INTEGER });
  const user = get('SELECT password_hash FROM users WHERE id = ?', ctx.user.id);
  if (!(await auth.verifyPassword(String(ctx.body.password || ''), user.password_hash))) fail(400, 'Lösenordet är fel.');
  const m = memberOf(ctx, targetId);
  if (m.user_id === ctx.user.id) fail(400, 'Du är redan VD.');
  tx(() => {
    run('UPDATE companies SET owner_id = ? WHERE id = ?', m.user_id, ctx.company.id);
    run('DELETE FROM member_overrides WHERE user_id = ? AND company_id = ?', m.user_id, ctx.company.id);
    const vice = get("SELECT id FROM roles WHERE company_id = ? AND name = 'Vice VD'", ctx.company.id);
    if (vice) run('INSERT OR IGNORE INTO member_roles (company_id, user_id, role_id) VALUES (?, ?, ?)', ctx.company.id, ctx.user.id, vice.id);
    log(ctx, 'team', 'company.transfer', `Överlät VD-rollen till ${m.name}`, { oldValue: ctx.user.name, newValue: m.name });
    notify(ctx.company.id, activeMemberIds(ctx.company.id), `${m.name} är ny VD för ${ctx.company.name}.`, '#/team', ctx.user.id);
  });
});

// Roller
on('GET', '/api/roles', {}, (ctx) => ({
  roles: all(
    `SELECT r.*, (SELECT COUNT(*) FROM member_roles mr JOIN memberships m ON m.user_id = mr.user_id AND m.status = 'active' WHERE mr.role_id = r.id) member_count
     FROM roles r WHERE r.company_id = ? ORDER BY r.sort, r.name`,
    ctx.company.id,
  ).map((r) => ({ ...r, permissions: JSON.parse(r.permissions) })),
}));

function roleInput(ctx, excludeId = 0) {
  const name = text(ctx.body.name, 'Rollnamn', { required: true, max: 60 });
  const description = text(ctx.body.description, 'Beskrivning', { max: 300 });
  if (!Array.isArray(ctx.body.permissions)) fail(400, 'Behörigheter är ogiltiga.');
  const perms = [...new Set(ctx.body.permissions)];
  for (const p of perms) if (!P.KEYS.includes(p)) fail(400, 'Okänd behörighet.');
  if (/^vd$/i.test(name)) fail(400, 'Namnet VD är reserverat för företagets ägare.');
  if (get('SELECT 1 FROM roles WHERE company_id = ? AND name = ? COLLATE NOCASE AND id != ?', ctx.company.id, name, excludeId)) fail(409, 'Det finns redan en roll med det namnet.');
  return { name, description, perms };
}

on('POST', '/api/roles', { perm: 'roles.edit' }, (ctx) => {
  const r = roleInput(ctx);
  assertGrantable(ctx, r.perms);
  const sort = get('SELECT COALESCE(MAX(sort), 0) + 1 s FROM roles WHERE company_id = ?', ctx.company.id).s;
  tx(() => {
    run('INSERT INTO roles (company_id, name, description, permissions, sort) VALUES (?, ?, ?, ?, ?)', ctx.company.id, r.name, r.description, JSON.stringify(r.perms), sort);
    log(ctx, 'team', 'role.create', `Skapade rollen ${r.name}`, { newValue: r.perms });
  });
});

on('PUT', '/api/roles/:id', { perm: 'roles.edit' }, (ctx) => {
  const role = get('SELECT * FROM roles WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!role) fail(404, 'Rollen hittades inte.');
  const r = roleInput(ctx, role.id);
  const old = JSON.parse(role.permissions);
  const changed = [...r.perms.filter((p) => !old.includes(p)), ...old.filter((p) => !r.perms.includes(p))];
  assertGrantable(ctx, changed);
  tx(() => {
    run('UPDATE roles SET name = ?, description = ?, permissions = ? WHERE id = ?', r.name, r.description, JSON.stringify(r.perms), role.id);
    log(ctx, 'team', 'role.update', `Ändrade rollen ${r.name}`, { oldValue: { namn: role.name, behörigheter: old }, newValue: { namn: r.name, behörigheter: r.perms } });
  });
});

on('DELETE', '/api/roles/:id', { perm: 'roles.edit' }, (ctx) => {
  const role = get('SELECT * FROM roles WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!role) fail(404, 'Rollen hittades inte.');
  assertGrantable(ctx, JSON.parse(role.permissions));
  tx(() => {
    const holders = all('SELECT u.name FROM member_roles mr JOIN users u ON u.id = mr.user_id WHERE mr.role_id = ?', role.id).map((u) => u.name);
    run('DELETE FROM roles WHERE id = ?', role.id);
    log(ctx, 'team', 'role.delete', `Tog bort rollen ${role.name}`, { oldValue: { behörigheter: JSON.parse(role.permissions), medlemmar: holders } });
  });
});

// Företaget
on('GET', '/api/company', {}, (ctx) => {
  const c = ctx.company;
  const showCode = ctx.can('members.manage') || ctx.can('company.settings');
  return {
    name: c.name,
    kind: c.kind,
    createdAt: c.created_at,
    owner: get('SELECT id, name FROM users WHERE id = ?', c.owner_id),
    inviteCode: showCode ? c.invite_code : null,
  };
});

on('PUT', '/api/company', { perm: 'company.settings' }, (ctx) => {
  const name = text(ctx.body.name, 'Företagsnamn', { required: true, max: 80 });
  tx(() => {
    run('UPDATE companies SET name = ? WHERE id = ?', name, ctx.company.id);
    log(ctx, 'settings', 'company.rename', `Bytte företagsnamn till ${name}`, { oldValue: ctx.company.name, newValue: name });
  });
});

on('POST', '/api/company/invite-code', { perm: 'company.settings' }, (ctx) => {
  const code = makeInviteCode(ctx.company.name);
  tx(() => {
    run('UPDATE companies SET invite_code = ? WHERE id = ?', code, ctx.company.id);
    log(ctx, 'settings', 'company.code', 'Skapade en ny inbjudningskod. Den gamla slutade gälla.');
  });
  return { inviteCode: code };
});

// =====================================================================
// Ekonomi
// =====================================================================
on('GET', '/api/economy', { perm: 'economy.view' }, (ctx) => {
  const cid = ctx.company.id;
  const transactions = all(
    `SELECT t.id, t.kind, t.amount, t.category, t.description, t.date, t.sale_id, t.created_at, u.name created_by_name
     FROM transactions t LEFT JOIN users u ON u.id = t.created_by WHERE t.company_id = ? ORDER BY t.date DESC, t.id DESC LIMIT 1000`,
    cid,
  );
  const byCategory = all(
    'SELECT kind, category, SUM(amount) total, COUNT(*) n FROM transactions WHERE company_id = ? GROUP BY kind, category ORDER BY total DESC',
    cid,
  );
  let income = 0; let expense = 0; let revenue = 0;
  for (const c of byCategory) {
    if (c.kind === 'income') { income += c.total; if (!P.NON_REVENUE.includes(c.category)) revenue += c.total; } else expense += c.total;
  }
  const month = localDate().slice(0, 7);
  const m = get(
    "SELECT COALESCE(SUM(CASE WHEN kind = 'income' THEN amount END), 0) inc, COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount END), 0) exp FROM transactions WHERE company_id = ? AND substr(date, 1, 7) = ?",
    cid, month,
  );
  return {
    balance: income - expense,
    income,
    expense,
    result: revenue - expense,
    month: { income: m.inc, expense: m.exp },
    byCategory,
    transactions,
  };
});

on('POST', '/api/transactions', { perm: 'economy.edit' }, (ctx) => {
  const kind = oneOf(ctx.body.kind, ['income', 'expense'], 'Typ');
  const amount = money(ctx.body.amount, 'Belopp', { positive: true });
  const category = oneOf(ctx.body.category, P.ECONOMY_CATEGORIES[kind], 'Kategori');
  const description = text(ctx.body.description, 'Beskrivning', { max: 200 });
  const d = date(ctx.body.date || localDate(), 'Datum');
  tx(() => {
    const id = run('INSERT INTO transactions (company_id, kind, amount, category, description, date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ctx.company.id, kind, amount, category, description, d, ctx.user.id, now()).id;
    const word = kind === 'income' ? 'inkomst' : 'utgift';
    log(ctx, 'economy', `transaction.${kind}`, `Registrerade ${word} ${kind === 'income' ? '+' : '−'}${kr(amount)} (${category}${description ? `: ${description}` : ''})`, {
      ref: `transaction:${id}`, newValue: { typ: word, belopp: kr(amount), kategori: category, beskrivning: description, datum: d },
    });
    if (kind === 'expense') {
      notify(ctx.company.id, usersWithPerm(ctx.company.id, 'economy.view'), `${ctx.user.name} registrerade en utgift på ${kr(amount)} (${category}).`, '#/ekonomi', ctx.user.id);
    }
  });
});

on('DELETE', '/api/transactions/:id', { perm: 'economy.edit' }, (ctx) => {
  const t = get('SELECT * FROM transactions WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!t) fail(404, 'Transaktionen hittades inte.');
  tx(() => {
    run('DELETE FROM transactions WHERE id = ?', t.id);
    if (t.sale_id) run('UPDATE sales SET transaction_id = NULL WHERE id = ?', t.sale_id);
    log(ctx, 'economy', 'transaction.delete', `Tog bort ${t.kind === 'income' ? 'inkomst' : 'utgift'} ${kr(t.amount)} (${t.category})`, {
      ref: `transaction:${t.id}`,
      oldValue: { typ: t.kind === 'income' ? 'inkomst' : 'utgift', belopp: kr(t.amount), kategori: t.category, beskrivning: t.description, datum: t.date },
    });
  });
});

// =====================================================================
// Produkter, lager och försäljning
// =====================================================================
function productInput(ctx, excludeId = 0) {
  const b = ctx.body;
  const out = {
    name: text(b.name, 'Produktnamn', { required: true, max: 100 }),
    sku: text(b.sku, 'Artikelnummer', { max: 40 }).toUpperCase(),
    description: text(b.description, 'Beskrivning', { max: 1000 }),
    cost: money(b.cost === '' || b.cost == null ? 0 : b.cost, 'Inköpspris'),
    price: money(b.price === '' || b.price == null ? 0 : b.price, 'Försäljningspris'),
    low_stock: integer(b.low_stock === '' || b.low_stock == null ? 5 : b.low_stock, 'Varningsnivå', { min: 0, max: 100000 }),
  };
  if (out.sku && get('SELECT 1 FROM products WHERE company_id = ? AND sku = ? AND id != ?', ctx.company.id, out.sku, excludeId)) {
    fail(409, 'Det finns redan en produkt med det artikelnumret.');
  }
  return out;
}

function productOf(ctx, id) {
  const p = get('SELECT * FROM products WHERE id = ? AND company_id = ?', id, ctx.company.id);
  if (!p) fail(404, 'Produkten hittades inte.');
  return p;
}

const productView = (p) => ({ namn: p.name, artikelnummer: p.sku, inköpspris: kr(p.cost), försäljningspris: kr(p.price), varningsnivå: p.low_stock });

on('GET', '/api/products', { perm: 'products.view' }, (ctx) => ({
  products: all('SELECT * FROM products WHERE company_id = ? ORDER BY name COLLATE NOCASE', ctx.company.id),
  sales: all(
    `SELECT s.*, u.name created_by_name FROM sales s LEFT JOIN users u ON u.id = s.created_by
     WHERE s.company_id = ? ORDER BY s.id DESC LIMIT 50`,
    ctx.company.id,
  ),
}));

on('GET', '/api/products/:id', { perm: 'products.view' }, (ctx) => {
  const p = productOf(ctx, ctx.params.id);
  return {
    product: p,
    sales: all(
      'SELECT s.*, u.name created_by_name FROM sales s LEFT JOIN users u ON u.id = s.created_by WHERE s.product_id = ? ORDER BY s.id DESC LIMIT 100',
      p.id,
    ),
    history: all(
      `SELECT a.summary, a.old_value, a.new_value, a.created_at, u.name user_name FROM activity a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.company_id = ? AND a.ref = ? ORDER BY a.id DESC LIMIT 100`,
      ctx.company.id, `product:${p.id}`,
    ),
  };
});

on('POST', '/api/products', { perm: 'products.edit' }, (ctx) => {
  const p = productInput(ctx);
  const stock = integer(ctx.body.stock === '' || ctx.body.stock == null ? 0 : ctx.body.stock, 'Antal i lager', { min: 0, max: 1000000 });
  return tx(() => {
    const id = run('INSERT INTO products (company_id, name, sku, description, cost, price, stock, low_stock, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ctx.company.id, p.name, p.sku, p.description, p.cost, p.price, stock, p.low_stock, now()).id;
    log(ctx, 'products', 'product.create', `Lade till produkten ${p.name} (${stock} st i lager)`, { ref: `product:${id}`, newValue: { ...productView(p), lager: stock } });
    return { id };
  });
});

on('PUT', '/api/products/:id', { perm: 'products.edit' }, (ctx) => {
  const old = productOf(ctx, ctx.params.id);
  const p = productInput(ctx, old.id);
  tx(() => {
    run('UPDATE products SET name = ?, sku = ?, description = ?, cost = ?, price = ?, low_stock = ? WHERE id = ?',
      p.name, p.sku, p.description, p.cost, p.price, p.low_stock, old.id);
    log(ctx, 'products', 'product.update', `Ändrade produkten ${p.name}`, { ref: `product:${old.id}`, oldValue: productView(old), newValue: productView(p) });
  });
});

on('DELETE', '/api/products/:id', { perm: 'products.delete' }, (ctx) => {
  const p = productOf(ctx, ctx.params.id);
  tx(() => {
    run('DELETE FROM products WHERE id = ?', p.id);
    log(ctx, 'products', 'product.delete', `Tog bort produkten ${p.name}`, { ref: `product:${p.id}`, oldValue: { ...productView(p), lager: p.stock, sålda: p.sold } });
  });
});

function warnLowStock(ctx, p, newStock) {
  if (p.stock > p.low_stock && newStock <= p.low_stock) {
    notify(ctx.company.id, usersWithPerm(ctx.company.id, 'products.edit'), `Lagret för ${p.name} börjar ta slut (${newStock} st kvar).`, `#/produkter/${p.id}`);
  }
}

on('POST', '/api/products/:id/stock', { perm: 'products.edit' }, (ctx) => {
  const p = productOf(ctx, ctx.params.id);
  const change = integer(ctx.body.change, 'Ändring', { min: -1000000, max: 1000000 });
  if (change === 0) fail(400, 'Ändringen kan inte vara 0.');
  const reason = oneOf(ctx.body.reason, P.STOCK_REASONS, 'Orsak');
  const note = text(ctx.body.note, 'Kommentar', { max: 200 });
  const newStock = p.stock + change;
  if (newStock < 0) fail(400, `Lagret kan inte bli negativt. Just nu finns ${p.stock} st.`);
  tx(() => {
    run('UPDATE products SET stock = ? WHERE id = ?', newStock, p.id);
    log(ctx, 'products', 'product.stock', `${reason}: ${p.name} ${change > 0 ? '+' : '−'}${Math.abs(change)} st${note ? ` (${note})` : ''}`, {
      ref: `product:${p.id}`, oldValue: { lager: p.stock }, newValue: { lager: newStock },
    });
    warnLowStock(ctx, p, newStock);
  });
});

on('POST', '/api/sales', { perm: 'sales.register' }, (ctx) => {
  const b = ctx.body;
  const p = productOf(ctx, integer(b.productId, 'Produkt', { min: 1, max: Number.MAX_SAFE_INTEGER }));
  const qty = integer(b.qty, 'Antal', { min: 1, max: 100000 });
  if (qty > p.stock) fail(400, `Det finns bara ${p.stock} st av ${p.name} i lager.`);
  const unit = b.unitPrice === undefined || b.unitPrice === '' ? p.price : money(b.unitPrice, 'Styckpris');
  const total = unit * qty;
  const received = b.received === undefined || b.received === '' ? total : money(b.received, 'Mottagen betalning');
  const method = oneOf(b.method, P.PAYMENT_METHODS, 'Betalsätt');
  const d = date(b.date || localDate(), 'Datum');
  const toEconomy = b.toEconomy === true;
  if (toEconomy && !ctx.can('economy.edit')) {
    fail(403, 'Du saknar behörighet att registrera i ekonomin. Avmarkera rutan, så kan ekonomiansvarig lägga in betalningen.');
  }
  return tx(() => {
    const saleId = run(
      'INSERT INTO sales (company_id, product_id, product_name, qty, unit_price, total, received, method, date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ctx.company.id, p.id, p.name, qty, unit, total, received, method, d, ctx.user.id, now(),
    ).id;
    const newStock = p.stock - qty;
    run('UPDATE products SET stock = ?, sold = sold + ? WHERE id = ?', newStock, qty, p.id);
    log(ctx, 'products', 'sale.create', `Registrerade försäljning: ${qty} st ${p.name} för ${kr(total)}`, {
      ref: `product:${p.id}`, oldValue: { lager: p.stock }, newValue: { lager: newStock },
    });
    let transactionId = null;
    if (toEconomy && received > 0) {
      transactionId = run(
        "INSERT INTO transactions (company_id, kind, amount, category, description, date, sale_id, created_by, created_at) VALUES (?, 'income', ?, 'Försäljning', ?, ?, ?, ?, ?)",
        ctx.company.id, received, `${qty} st ${p.name} (${method})`, d, saleId, ctx.user.id, now(),
      ).id;
      run('UPDATE sales SET transaction_id = ? WHERE id = ?', transactionId, saleId);
      log(ctx, 'economy', 'transaction.income', `Registrerade inkomst +${kr(received)} (Försäljning: ${qty} st ${p.name})`, {
        ref: `transaction:${transactionId}`, newValue: { belopp: kr(received), betalsätt: method },
      });
    }
    warnLowStock(ctx, p, newStock);
    return { saleId, transactionId };
  });
});

// =====================================================================
// Kalender och möten
// =====================================================================
const EVENT_KINDS = ['meeting', 'activity', 'deadline', 'other'];

function eventInput(ctx) {
  const b = ctx.body;
  const out = {
    title: text(b.title, 'Rubrik', { required: true, max: 120 }),
    kind: oneOf(b.kind || 'meeting', EVENT_KINDS, 'Typ'),
    date: date(b.date, 'Datum'),
    start_time: time(b.start_time, 'Starttid'),
    end_time: time(b.end_time, 'Sluttid'),
    location: text(b.location, 'Plats', { max: 120 }),
    agenda: text(b.agenda, 'Agenda', { max: 4000 }),
    notes: text(b.notes, 'Anteckningar', { max: 10000 }),
    all_members: b.all_members === false ? 0 : 1,
  };
  if (out.start_time && out.end_time && out.end_time < out.start_time) fail(400, 'Sluttiden kan inte vara före starttiden.');
  const members = activeMemberIds(ctx.company.id);
  out.attendees = out.all_members ? [] : [...new Set((Array.isArray(b.attendees) ? b.attendees : []).map(Number))];
  for (const id of out.attendees) if (!members.includes(id)) fail(400, 'En av deltagarna är inte medlem.');
  if (!out.all_members && !out.attendees.length) fail(400, 'Välj minst en deltagare.');
  return out;
}

function eventAttendees(e) {
  return all('SELECT user_id FROM event_attendees WHERE event_id = ?', e.id).map((a) => a.user_id);
}

on('GET', '/api/events', {}, (ctx) => {
  const from = date(ctx.query.get('from') || '', 'Från', { required: false }) || '0000-01-01';
  const to = date(ctx.query.get('to') || '', 'Till', { required: false }) || '9999-12-31';
  const events = all(
    `SELECT e.*, u.name created_by_name FROM events e LEFT JOIN users u ON u.id = e.created_by
     WHERE e.company_id = ? AND e.date BETWEEN ? AND ? ORDER BY e.date, e.start_time`,
    ctx.company.id, from, to,
  );
  for (const e of events) e.attendees = eventAttendees(e);
  return { events };
});

on('GET', '/api/events/:id', {}, (ctx) => {
  const e = get('SELECT e.*, u.name created_by_name FROM events e LEFT JOIN users u ON u.id = e.created_by WHERE e.id = ? AND e.company_id = ?', ctx.params.id, ctx.company.id);
  if (!e) fail(404, 'Händelsen hittades inte.');
  e.attendees = eventAttendees(e);
  e.tasks = all('SELECT t.id, t.title, t.status, t.deadline, u.name assignee_name FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id WHERE t.event_id = ?', e.id);
  return { event: e };
});

on('POST', '/api/events', { perm: 'calendar.edit' }, (ctx) => {
  const e = eventInput(ctx);
  return tx(() => {
    const id = run(
      'INSERT INTO events (company_id, title, kind, date, start_time, end_time, location, agenda, notes, all_members, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ctx.company.id, e.title, e.kind, e.date, e.start_time, e.end_time, e.location, e.agenda, e.notes, e.all_members, ctx.user.id, now(),
    ).id;
    for (const uid of e.attendees) run('INSERT INTO event_attendees (event_id, user_id) VALUES (?, ?)', id, uid);
    log(ctx, 'calendar', 'event.create', `Bokade ${e.title} ${fmtDay(e.date)}${e.start_time ? ` kl. ${e.start_time}` : ''}`, { ref: `event:${id}` });
    const who = e.all_members ? activeMemberIds(ctx.company.id) : e.attendees;
    notify(ctx.company.id, who, `Nytt i kalendern: ${e.title}, ${fmtDay(e.date)}${e.start_time ? ` kl. ${e.start_time}` : ''}.`, `#/kalender?event=${id}`, ctx.user.id);
    return { id };
  });
});

on('PUT', '/api/events/:id', { perm: 'calendar.edit' }, (ctx) => {
  const old = get('SELECT * FROM events WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!old) fail(404, 'Händelsen hittades inte.');
  const e = eventInput(ctx);
  tx(() => {
    run('UPDATE events SET title = ?, kind = ?, date = ?, start_time = ?, end_time = ?, location = ?, agenda = ?, notes = ?, all_members = ? WHERE id = ?',
      e.title, e.kind, e.date, e.start_time, e.end_time, e.location, e.agenda, e.notes, e.all_members, old.id);
    run('DELETE FROM event_attendees WHERE event_id = ?', old.id);
    for (const uid of e.attendees) run('INSERT INTO event_attendees (event_id, user_id) VALUES (?, ?)', old.id, uid);
    const pick = (x) => ({ rubrik: x.title, datum: x.date, tid: x.start_time || '', plats: x.location });
    const notesChanged = old.notes !== e.notes;
    log(ctx, 'calendar', 'event.update', notesChanged ? `Uppdaterade anteckningarna för ${e.title}` : `Ändrade ${e.title}`, {
      ref: `event:${old.id}`, oldValue: pick(old), newValue: pick(e),
    });
    if (old.date !== e.date || old.start_time !== e.start_time) {
      const who = e.all_members ? activeMemberIds(ctx.company.id) : e.attendees;
      notify(ctx.company.id, who, `${e.title} är flyttad till ${fmtDay(e.date)}${e.start_time ? ` kl. ${e.start_time}` : ''}.`, `#/kalender?event=${old.id}`, ctx.user.id);
    }
  });
});

on('DELETE', '/api/events/:id', { perm: 'calendar.edit' }, (ctx) => {
  const e = get('SELECT * FROM events WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!e) fail(404, 'Händelsen hittades inte.');
  tx(() => {
    run('DELETE FROM events WHERE id = ?', e.id);
    log(ctx, 'calendar', 'event.delete', `Ställde in ${e.title} ${fmtDay(e.date)}`, { ref: `event:${e.id}`, oldValue: { rubrik: e.title, datum: e.date, agenda: e.agenda, anteckningar: e.notes } });
  });
});

// =====================================================================
// Uppgifter
// =====================================================================
const TASK_STATUS = ['todo', 'doing', 'done'];
const STATUS_LABEL = { todo: 'Ej påbörjad', doing: 'Pågående', done: 'Klar' };
const PRIORITIES = ['low', 'normal', 'high'];

on('GET', '/api/tasks', {}, (ctx) => ({
  tasks: all(
    `SELECT t.*, u.name assignee_name, c.name created_by_name, e.title event_title
     FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN users c ON c.id = t.created_by LEFT JOIN events e ON e.id = t.event_id
     WHERE t.company_id = ? ORDER BY t.status = 'done', t.deadline IS NULL, t.deadline, t.id DESC`,
    ctx.company.id,
  ),
}));

function taskInput(ctx) {
  const b = ctx.body;
  const out = {
    title: text(b.title, 'Rubrik', { required: true, max: 150 }),
    description: text(b.description, 'Beskrivning', { max: 4000 }),
    department: oneOf(b.department || 'Övrigt', P.DEPARTMENTS, 'Avdelning'),
    deadline: date(b.deadline, 'Deadline', { required: false }),
    priority: oneOf(b.priority || 'normal', PRIORITIES, 'Prioritet'),
    status: oneOf(b.status || 'todo', TASK_STATUS, 'Status'),
    assignee_id: b.assignee_id ? Number(b.assignee_id) : null,
    event_id: b.event_id ? Number(b.event_id) : null,
  };
  if (out.assignee_id && !activeMemberIds(ctx.company.id).includes(out.assignee_id)) fail(400, 'Ansvarig måste vara medlem i företaget.');
  if (out.event_id && !get('SELECT 1 FROM events WHERE id = ? AND company_id = ?', out.event_id, ctx.company.id)) fail(400, 'Mötet finns inte.');
  return out;
}

const userName = (id) => (id ? (get('SELECT name FROM users WHERE id = ?', id) || {}).name || '' : '');

on('POST', '/api/tasks', { perm: 'tasks.manage' }, (ctx) => {
  const t = taskInput(ctx);
  return tx(() => {
    const id = run(
      'INSERT INTO tasks (company_id, title, description, assignee_id, department, deadline, priority, status, event_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ctx.company.id, t.title, t.description, t.assignee_id, t.department, t.deadline, t.priority, t.status, t.event_id, ctx.user.id, now(), now(),
    ).id;
    log(ctx, 'tasks', 'task.create', `Skapade uppgiften ${t.title}${t.assignee_id ? ` åt ${userName(t.assignee_id)}` : ''}`, { ref: `task:${id}` });
    if (t.assignee_id) notify(ctx.company.id, [t.assignee_id], `Du har fått en ny uppgift: ${t.title}${t.deadline ? ` (deadline ${fmtDay(t.deadline)})` : ''}.`, '#/uppgifter', ctx.user.id);
    return { id };
  });
});

on('PUT', '/api/tasks/:id', {}, (ctx) => {
  const old = get('SELECT * FROM tasks WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!old) fail(404, 'Uppgiften hittades inte.');
  const manage = ctx.can('tasks.manage');
  if (!manage) {
    // Utan tasks.manage får man bara ändra status på sina egna uppgifter.
    if (old.assignee_id !== ctx.user.id) fail(403, 'Du kan bara ändra status på dina egna uppgifter.');
    const status = oneOf(ctx.body.status, TASK_STATUS, 'Status');
    if (status === old.status) return;
    tx(() => {
      run('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?', status, now(), old.id);
      log(ctx, 'tasks', 'task.status', `Markerade ${old.title} som ${STATUS_LABEL[status].toLowerCase()}`, { ref: `task:${old.id}`, oldValue: STATUS_LABEL[old.status], newValue: STATUS_LABEL[status] });
    });
    return;
  }
  const t = ctx.body.statusOnly ? { ...old, status: oneOf(ctx.body.status, TASK_STATUS, 'Status') } : taskInput(ctx);
  tx(() => {
    run('UPDATE tasks SET title = ?, description = ?, assignee_id = ?, department = ?, deadline = ?, priority = ?, status = ?, event_id = ?, deadline_notified = ?, updated_at = ? WHERE id = ?',
      t.title, t.description, t.assignee_id, t.department, t.deadline, t.priority, t.status, t.event_id,
      t.deadline === old.deadline && t.assignee_id === old.assignee_id ? old.deadline_notified : 0, now(), old.id);
    const pick = (x) => ({ rubrik: x.title, ansvarig: userName(x.assignee_id), deadline: x.deadline || '', status: STATUS_LABEL[x.status] });
    const summary = old.status !== t.status && ctx.body.statusOnly
      ? `Markerade ${old.title} som ${STATUS_LABEL[t.status].toLowerCase()}`
      : `Ändrade uppgiften ${t.title}`;
    log(ctx, 'tasks', 'task.update', summary, { ref: `task:${old.id}`, oldValue: pick(old), newValue: pick(t) });
    if (t.assignee_id && t.assignee_id !== old.assignee_id) {
      notify(ctx.company.id, [t.assignee_id], `Du har fått en ny uppgift: ${t.title}.`, '#/uppgifter', ctx.user.id);
    }
  });
});

on('DELETE', '/api/tasks/:id', { perm: 'tasks.manage' }, (ctx) => {
  const t = get('SELECT * FROM tasks WHERE id = ? AND company_id = ?', ctx.params.id, ctx.company.id);
  if (!t) fail(404, 'Uppgiften hittades inte.');
  tx(() => {
    run('DELETE FROM tasks WHERE id = ?', t.id);
    log(ctx, 'tasks', 'task.delete', `Tog bort uppgiften ${t.title}`, { ref: `task:${t.id}`, oldValue: { rubrik: t.title, beskrivning: t.description, status: STATUS_LABEL[t.status] } });
  });
});

// =====================================================================
// Aktivitetslogg och notiser
// =====================================================================
on('GET', '/api/activity', { perm: 'log.view' }, (ctx) => {
  let areas = visibleAreas(ctx);
  const area = ctx.query.get('area');
  if (area) areas = areas.filter((a) => a === area);
  if (!areas.length) return { activity: [] };
  return {
    activity: all(
      `SELECT a.id, a.area, a.action, a.summary, a.old_value, a.new_value, a.created_at, u.name user_name
       FROM activity a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.company_id = ? AND a.area IN (${areas.map(() => '?').join(',')}) ORDER BY a.id DESC LIMIT 300`,
      ctx.company.id, ...areas,
    ),
  };
});

on('GET', '/api/notifications', {}, (ctx) => {
  const cid = ctx.company.id;
  const tomorrow = localDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const due = all(
    "SELECT id, title, deadline FROM tasks WHERE company_id = ? AND assignee_id = ? AND status != 'done' AND deadline IS NOT NULL AND deadline <= ? AND deadline_notified = 0",
    cid, ctx.user.id, tomorrow,
  );
  if (due.length) {
    tx(() => {
      for (const t of due) {
        const passed = t.deadline < localDate();
        notify(cid, [ctx.user.id], passed ? `Deadline har passerat: ${t.title} (${fmtDay(t.deadline)}).` : `Deadline närmar sig: ${t.title} (${fmtDay(t.deadline)}).`, '#/uppgifter');
        run('UPDATE tasks SET deadline_notified = 1 WHERE id = ?', t.id);
      }
    });
  }
  return {
    notifications: all('SELECT id, text, link, read, created_at FROM notifications WHERE user_id = ? AND company_id = ? ORDER BY id DESC LIMIT 40', ctx.user.id, cid),
    unread: get('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND company_id = ? AND read = 0', ctx.user.id, cid).n,
  };
});

on('POST', '/api/notifications/read', {}, (ctx) => {
  run('UPDATE notifications SET read = 1 WHERE user_id = ? AND company_id = ?', ctx.user.id, ctx.company.id);
});

// =====================================================================
// Felrapporter och klagomål (från sidfoten, öppet för alla)
// =====================================================================
const mailer = require('./mailer');
const REPORT_KINDS = ['Fel på sidan', 'Klagomål', 'Förslag', 'Annat'];

on('POST', '/api/reports', { auth: 'none' }, (ctx) => {
  limit(`report:${ctx.ip}`, 6, 60 * 60 * 1000);
  // Fältet "website" är osynligt för människor. Fylls det i är det en bot.
  if (ctx.body.website) return { ok: true };
  const kind = oneOf(ctx.body.kind, REPORT_KINDS, 'Typ');
  const page = text(ctx.body.page, 'Sida', { max: 120 });
  const message = text(ctx.body.message, 'Beskrivning', { required: true, max: 4000 });
  if (message.length < 10) fail(400, 'Beskriv gärna lite mer, minst 10 tecken.');
  const replyTo = ctx.body.email ? email(ctx.body.email) : '';
  const who = ctx.user ? `${ctx.user.name} (${ctx.user.email})` : 'Inte inloggad';
  const company = ctx.company ? ctx.company.name : '';

  const id = run(
    'INSERT INTO reports (kind, page, message, email, user_id, company_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    kind, page, message, replyTo, ctx.user ? ctx.user.id : null, ctx.company ? ctx.company.id : null, now(),
  ).id;

  const textBody = [
    `Vi har fått in ett nytt ärende på Samvo som behöver fixas.`,
    '',
    `Typ: ${kind}`,
    `Gäller: ${page || 'Inte angivet'}`,
    `Från: ${who}${company ? `, företaget ${company}` : ''}`,
    `Svara till: ${replyTo || 'Ingen e-post angiven'}`,
    `Tid: ${new Date().toLocaleString('sv-SE')}`,
    `Ärendenummer: ${id}`,
    '',
    'Beskrivning:',
    message,
  ].join('\n');

  mailer.sendMail({
    to: mailer.REPORT_TO(),
    subject: `Samvo: ${kind.toLowerCase()} att fixa (ärende ${id})`,
    text: textBody,
    replyTo,
  }).then((sent) => {
    if (sent) run('UPDATE reports SET emailed = 1 WHERE id = ?', id);
    else console.log(`Ärende ${id} sparat. E-post är inte inställd (se .env.example).`);
  }).catch((err) => console.error(`Ärende ${id} sparat, men mejlet kunde inte skickas:`, err.message));

  return { id };
});

module.exports = { handleApi };
