/* ---------- Internet clock: the app trusts the online time, not the phone's clock ---------- */
const APP_VERSION = 'v87', APP_DATE = '2 Jan 2027';
const CLK = (() => {
    const D = Date, KEY = 'cheemaClock';
    let st = {}; try { st = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { }
    // a saved correction is only valid while the phone clock has not been changed since it was measured
    let off = (st.raw && D.now() - st.raw >= 0 && D.now() - st.raw < 72 * 3600e3) ? (+st.off || 0) : 0;
    class CDate extends D {
        constructor(...a) { if (a.length) super(...a); else super(D.now() + off); }
        static now() { return D.now() + off; }
    }
    window.Date = CDate;
    return {
        raw: () => D.now(), get off() { return off; }, get at() { return st.at || 0; }, get ok() { return !!st.at && D.now() - st.raw < 72 * 3600e3; },
        set(o) { off = o; st = { off: o, raw: D.now(), at: D.now() + o }; try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { } }
    };
})();

/* ---------- Cloud: Supabase login, sync and offline queue ---------- */
const CLOUD = {
    // Two routes to the same database. The app uses whichever one works on the current network
    // (the Cloudflare route works on mobile data where supabase.co is blocked; the direct route is the backup).
    urls: [(() => { try { return localStorage.getItem('cheemaCloudUrl'); } catch (e) { return null; } })() || 'https://cheema-milk.ahmad-cheemy.workers.dev', 'https://ayghheyorfnqmoqjigkk.supabase.co'],
    i: 0,
    get url() { return this.urls[this.i]; },
    key: 'sb_publishable_UsQDdstiRore0xAxFM37dg_1hdRYhjd',
    domain: 'cheema-milk.app'
};
const AUTH_KEY = 'cheemaAuth', SYNC_KEY = 'cheemaSync';
const emailOf = u => `${u}@${CLOUD.domain}`;
const jget = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
const newSync = uid => ({ uid, outbox: [], synced: { sellers: {}, buyers: {}, entries: {}, rates: {}, advances: {}, settled: {}, deliveries: {} }, failed: [], pulled: {}, migrateEmps: null, lastOk: null });
const stable = v => (v && typeof v === 'object')
    ? (Array.isArray(v) ? '[' + v.map(stable).join(',') + ']' : '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}')
    : JSON.stringify(v === undefined ? null : v);

const cloud = {
    auth: jget(AUTH_KEY),
    sync: Object.assign(newSync(null), jget(SYNC_KEY) || {}),
    error: '', flushing: false, pulling: false, expired: false, timer: null
};
cloud.role = () => (cloud.auth && cloud.auth.profile ? cloud.auth.profile.role : null);
cloud.username = () => (cloud.auth && cloud.auth.profile ? cloud.auth.profile.username : null);
['rates', 'advances', 'settled', 'deliveries'].forEach(k => { cloud.sync.synced[k] = cloud.sync.synced[k] || {}; });
const persistSync = () => jset(SYNC_KEY, cloud.sync);
const persistDb = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { } };

/* ----- HTTP ----- */
async function http(path, { method = 'GET', body, token, headers = {} } = {}) {
    const h = { apikey: CLOUD.key, 'Content-Type': 'application/json', ...headers };
    if (token) h.Authorization = 'Bearer ' + token;
    let res = null;
    for (let k = 0; k < CLOUD.urls.length && !res; k++) {
        const idx = (CLOUD.i + k) % CLOUD.urls.length;
        const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 12000);
        try {
            res = await fetch(CLOUD.urls[idx] + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
            if (idx !== CLOUD.i) CLOUD.i = idx;          // remember the route that works
        } catch (e) { res = null; }
        finally { clearTimeout(tm); }
    }
    if (!res) return { network: true, ok: false, status: 0, error: 'No connection' };
    let data = null;
    const txt = await res.text();
    try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = txt; }
    const error = res.ok ? '' : ((data && (data.message || data.msg || data.error_description || data.error)) || res.statusText || 'Request failed');
    return { ok: res.ok, status: res.status, data, error };
}

cloud.token = async function () {
    const a = cloud.auth;
    if (!a) return null;
    if (a.expires_at - Date.now() / 1000 > 60) return a.access_token;
    if (!cloud._refresh) {
        cloud._refresh = (async () => {
            const r = await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: a.refresh_token } });
            if (r.ok) {
                a.access_token = r.data.access_token; a.refresh_token = r.data.refresh_token;
                a.expires_at = r.data.expires_at || Math.floor(Date.now() / 1000) + r.data.expires_in;
                jset(AUTH_KEY, a); cloud.expired = false;
                return a.access_token;
            }
            if (!r.network && r.status >= 400 && r.status < 500) cloud.expired = true;
            return null;
        })().finally(() => { cloud._refresh = null; });
    }
    return cloud._refresh;
};

async function api(method, path, body, headers) {
    let t = await cloud.token();
    if (!t) return cloud.expired ? { auth: true, ok: false, status: 401, error: 'Session expired. Please log in again.' } : { network: true, ok: false, status: 0, error: 'No connection' };
    let r = await http(path, { method, body, token: t, headers });
    if (r.status === 401) {
        cloud.auth.expires_at = 0;
        t = await cloud.token();
        if (!t) return cloud.expired ? { auth: true, ok: false, status: 401, error: 'Session expired. Please log in again.' } : { network: true, ok: false, status: 0, error: 'No connection' };
        r = await http(path, { method, body, token: t, headers });
        if (r.status === 401) { cloud.expired = true; return { auth: true, ok: false, status: 401, error: 'Session expired. Please log in again.' }; }
    }
    return r;
}
const MIN = { Prefer: 'return=minimal' }, UPSERT = { Prefer: 'resolution=merge-duplicates,return=minimal' };

/* ----- Login ----- */
cloud.login = async function (username, password) {
    const r = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: emailOf(username), password } });
    if (r.network) return { error: 'network' };
    if (!r.ok) return { error: 'invalid' };
    const a = {
        access_token: r.data.access_token, refresh_token: r.data.refresh_token,
        expires_at: r.data.expires_at || Math.floor(Date.now() / 1000) + r.data.expires_in, user: { id: r.data.user.id }
    };
    const p = await http(`/rest/v1/profiles?id=eq.${a.user.id}&select=*`, { token: a.access_token });
    if (p.network) return { error: 'network' };
    if (!p.ok) return { error: 'noprofile', detail: `HTTP ${p.status}: ${p.error}` };
    if (!p.data || !p.data[0]) return { error: 'noprofile', detail: 'HTTP 200 but no row returned (security rule blocked it)' };
    if (p.data[0].status !== 'active') return { error: 'inactive' };
    a.profile = p.data[0];
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    a.offline = { salt, hash: await hashPw(password, salt) };
    return { auth: a };
};

// Offline login: only for the person who last logged in on this phone
cloud.offlineLogin = async function (username, password) {
    const a = cloud.auth;
    if (!a || !a.offline || !a.profile || a.profile.username !== username || a.profile.status !== 'active') return null;
    return (await hashPw(password, a.offline.salt)) === a.offline.hash ? a : null;
};

cloud.whoami = function (a) {
    const p = a.profile;
    return { role: p.role, user: p.username, name: p.name, empId: p.id, counter: !!p.counter, editPast: !!p.edit_past };
};

/* App-styled dialog (replaces the browser's plain alert/confirm/prompt boxes) */
cloud.ask = function ({ title, text, ok = 'OK', cancel = 'Cancel', input = false, placeholder = 'Temporary password (6+ characters)', minLen = 6 }) {
    return new Promise(resolve => {
        const el = document.createElement('div');
        el.className = 'cd-wrap';
        el.innerHTML = `<div class="cd-box" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><p>${esc(text).replace(/\n/g, '<br>')}</p>` +
            (input ? `<input type="password" class="cd-input" placeholder="${esc(placeholder)}" autocomplete="new-password">` : '') +
            `<small class="cd-err"></small><div class="cd-btns"><button type="button" class="cd-cancel">${esc(cancel)}</button><button type="button" class="cd-ok">${esc(ok)}</button></div></div>`;
        document.body.appendChild(el);
        const inp = el.querySelector('.cd-input'), err = el.querySelector('.cd-err');
        const end = v => { el.remove(); resolve(v); };
        el.querySelector('.cd-cancel').onclick = () => end(input ? null : false);
        el.querySelector('.cd-ok').onclick = () => {
            if (!input) return end(true);
            if (inp.value.length < minLen) { err.textContent = minLen > 1 ? `At least ${minLen} characters` : 'Enter your password'; return; }
            end(inp.value);
        };
        (inp || el.querySelector('.cd-ok')).focus();
    });
};

/* Called after a successful login. Returns an error message, or '' when ready. */
cloud.begin = async function (a) {
    const uid = a.user.id;
    if (cloud.sync.uid && cloud.sync.uid !== uid && cloud.sync.outbox.length) {
        return 'This phone still has entries that were not uploaded for another user. Log in as that user while online first.';
    }
    const first = cloud.sync.uid !== uid;
    const neverCloud = !cloud.sync.uid;   // this phone has never been connected before: old local data may exist
    cloud.auth = a; jset(AUTH_KEY, a); cloud.expired = false;
    if (first) {
        const admin = a.profile.role === 'admin';
        const sellers = db.sellers || [], buyers = db.buyers || [], entries = db.entries || [], legacy = (db.employees || []).filter(e => e.username);
        const own = entries.filter(e => e.by === a.profile.username);
        let keep = false;
        if (neverCloud && admin && sellers.length + buyers.length + entries.length > 0) {
            try { localStorage.setItem(KEY + '.beforeCloud', JSON.stringify(db)); } catch (e) { }
            keep = await cloud.ask({
                title: 'Move saved data online', ok: 'Upload data', cancel: 'Skip',
                text: `This phone has saved data: ${sellers.length} sellers, ${buyers.length} buyers, ${entries.length} entries` + (legacy.length ? `, ${legacy.length} employees` : '') +
                    '.\n\nUpload it to the online database? Do this on one phone only. A backup copy stays on this phone either way.'
            });
        } else if (neverCloud && !admin && own.length) {
            try { localStorage.setItem(KEY + '.beforeCloud', JSON.stringify(db)); } catch (e) { }
            keep = await cloud.ask({ title: 'Upload saved entries', ok: 'Upload', cancel: 'Skip', text: `You have ${own.length} saved entries on this phone. Upload them to the online database?` });
        }
        let pw = null;
        if (keep && admin && legacy.length) {
            pw = await cloud.ask({
                title: 'Employee logins', ok: 'Create logins', cancel: 'Skip', input: true,
                text: `Create online logins for ${legacy.length} employees. Enter one temporary password for all of them. They can change it after logging in.`
            });
        }
        cloud.sync = newSync(uid);
        if (keep) {
            if (!admin) db.entries = own;
            db.sellers = admin ? sellers : []; db.buyers = admin ? buyers : [];
            if (pw) cloud.sync.migrateEmps = { pw, list: legacy.map(e => ({ name: e.name, phone: e.phone, username: e.username, shift: e.shift, joined: e.joined, status: e.status || 'active', customers: e.customers || [] })) };
        } else { db.sellers = []; db.buyers = []; db.entries = []; }
        if (!(keep && admin)) { db.rates = []; db.advances = []; db.settled = {}; }
        db.employees = []; db.deliveries = [];
        delete db.admin;
        persistDb();
    }
    persistSync();
    cloud.start();
    return '';
};

cloud.logout = function () {
    persistSync();
};

/* ----- Mapping between app records and database rows ----- */
const ENTRY_KEYS = ['id', 'type', 'personId', 'sellerName', 'buyerName', 'date', 'shift', 'time', 'litres', 'fat', 'snf', 'lr', 'ts', 'rate', 'amount', 'by', 'byName'];
const rest = (o, keys) => { const x = {}; Object.keys(o).forEach(k => { if (!keys.includes(k)) x[k] = o[k]; }); return x; };

cloud.uidOf = function (by) {
    if (!by || by === 'admin') return cloud.role() === 'admin' ? cloud.auth.user.id : undefined;
    if (cloud.auth && by === cloud.username()) return cloud.auth.user.id;
    const e = (db.employees || []).find(x => x.username === by);
    return e ? e.id : undefined;
};
cloud.byOf = function (uid, name) {
    if (cloud.auth && uid === cloud.auth.user.id) return cloud.username();
    const e = (db.employees || []).find(x => x.id === uid);
    if (e) return e.username;
    return !uid || name === 'Admin' || !name ? 'admin' : 'user:' + uid;
};

const MAP = {
    entries: {
        rows(e) {
            const row = {
                id: e.id, type: e.type, person_id: e.personId, person_name: e.sellerName || e.buyerName || null,
                entry_date: e.date, shift: e.shift, entry_time: e.time || null, litres: +e.litres || 0, fat: +e.fat || 0, snf: +e.snf || 0, lr: +e.lr || 0,
                client_ts: e.ts ? (Number(e.ts) || null) : null, created_by_name: e.byName || null, extra: rest(e, ENTRY_KEYS)
            };
            return { row, price: { entry_id: e.id, rate: +e.rate || 0, amount: +e.amount || 0 } };
        },
        toApp(r, price) {
            const e = Object.assign({}, r.extra || {}, {
                id: r.id, type: r.type, personId: r.person_id, date: r.entry_date, shift: r.shift,
                litres: +r.litres, fat: +r.fat, snf: +r.snf, lr: +r.lr, rate: price ? +price.rate : 0, amount: price ? +price.amount : 0
            });
            if (r.person_name) e[r.type === 'sell' ? 'buyerName' : 'sellerName'] = r.person_name;
            if (r.entry_time) e.time = r.entry_time;
            if (r.client_ts != null) e.ts = String(r.client_ts);
            e.by = cloud.byOf(r.created_by, r.created_by_name);
            e.byName = r.created_by_name || (e.by === 'admin' ? 'Admin' : '');
            return e;
        },
        hash(m) { return stable({ row: m.row, price: m.price }); }
    },
    sellers: {
        rows(s) {
            return {
                row: { id: s.id, name: s.name, phone: s.phone || null, shift: s.shift || 'both', extra: rest(s, ['id', 'name', 'phone', 'shift', 'advance', 'weekly']) },
                account: { seller_id: s.id, advance: +s.advance || 0, weekly: +s.weekly || 0 }
            };
        },
        toApp(r, acc) {
            return Object.assign({}, r.extra || {}, { id: r.id, name: r.name, phone: r.phone || '', shift: r.shift, advance: acc ? +acc.advance : 0, weekly: acc ? +acc.weekly : 0 });
        },
        hash(m) { return stable({ row: m.row, account: m.account }); }
    },
    buyers: {
        rows(b) { return { row: { id: b.id, name: b.name, phone: b.phone || null, extra: rest(b, ['id', 'name', 'phone']) } }; },
        toApp(r) { return Object.assign({}, r.extra || {}, { id: r.id, name: r.name, phone: r.phone || '' }); },
        hash(m) { return stable({ row: m.row }); }
    }
};
const nz = v => (v === '' || v === undefined ? null : v);
MAP.rates = {
    rows(r) {
        return { row: { id: r.id, batch: nz(r.batch), person_id: r.personId, rate: +r.rate || 0, method: r.method, date_from: nz(r.from), date_to: nz(r.to), created_at: r.createdAt || new Date().toISOString(), extra: rest(r, ['id', 'batch', 'personId', 'rate', 'method', 'from', 'to', 'createdAt']) } };
    },
    toApp(r) {
        const o = Object.assign({}, r.extra || {}, { id: r.id, personId: r.person_id, rate: +r.rate, method: r.method, createdAt: r.created_at });
        if (r.batch) o.batch = r.batch; if (r.date_from) o.from = r.date_from; if (r.date_to) o.to = r.date_to;
        return o;
    },
    hash(m) { const x = Object.assign({}, m.row); x.created_at = new Date(x.created_at).getTime(); return stable({ row: x }); }
};
MAP.advances = {
    rows(a) {
        return { row: { id: a.id, type: a.type, person_id: a.personId, amount: +a.amount || 0, adv_date: a.date, note: nz(a.note), settle_key: nz(a.settleKey), created_at: a.createdAt || new Date().toISOString(), extra: rest(a, ['id', 'type', 'personId', 'amount', 'date', 'note', 'settleKey', 'createdAt']) } };
    },
    toApp(r) {
        const o = Object.assign({}, r.extra || {}, { id: r.id, type: r.type, personId: r.person_id, amount: +r.amount, date: r.adv_date, note: r.note || '', createdAt: r.created_at });
        if (r.settle_key) o.settleKey = r.settle_key;
        return o;
    },
    hash(m) { const x = Object.assign({}, m.row); x.created_at = new Date(x.created_at).getTime(); return stable({ row: x }); }
};
MAP.settled = {
    rows(s) { return { row: { week_start: s.id, at: s.at, ded: s.ded || {}, adv: s.adv || {} } }; },
    toApp(r) { return { id: r.week_start, at: r.at, ded: r.ded || {}, adv: r.adv || {} }; },
    hash(m) { const x = Object.assign({}, m.row); x.at = new Date(x.at).getTime(); return stable({ row: x }); }
};
// Employee milk deliveries (trips): one row per trip
MAP.deliveries = {
    rows(d) {
        return { row: { id: d.id, delivery_date: d.date, shift: d.shift, trip: +d.trip || 1, litres: +d.litres || 0, entry_time: nz(d.time), client_ts: d.ts ? Number(d.ts) || null : null, extra: rest(d, ['id', 'date', 'shift', 'trip', 'litres', 'time', 'ts', 'emp', 'empName', 'by']) } };
    },
    toApp(r) {
        return Object.assign({}, r.extra || {}, { id: r.id, emp: r.emp_username || 'admin', empName: r.emp_name || '', by: r.emp_username || 'admin', date: r.delivery_date, shift: r.shift, trip: +r.trip || 1, litres: +r.litres, time: r.entry_time || '', ts: r.client_ts ? String(r.client_ts) : '' });
    },
    hash(m) { return stable({ row: m.row }); }
};
const PKC = { settled: 'week_start' };
const pkOf = c => PKC[c] || 'id';
// settled is stored as an object { weekStart: {...} }; the sync code treats every collection as a list of records with an id
const getList = c => c === 'settled' ? Object.keys(db.settled || {}).map(k => Object.assign({ id: k }, db.settled[k])) : (db[c] = db[c] || []);
const setList = (c, list) => { if (c === 'settled') { const o = {}; list.forEach(r => { const x = Object.assign({}, r); delete x.id; o[r.id] = x; }); db.settled = o; } else db[c] = list; };
const appHash = (c, rec) => MAP[c].hash(MAP[c].rows(rec));

/* ----- Outbox: what still has to be uploaded ----- */
const opsOf = c => cloud.sync.outbox.filter(o => o.coll === c);
const setOp = op => {
    const ob = cloud.sync.outbox, i = ob.findIndex(o => o.coll === op.coll && o.id === op.id);
    if (i >= 0) ob.splice(i, 1);
    ob.push(op);
};
const isFailed = (c, id, h) => cloud.sync.failed.some(f => f.coll === c && f.id === id && f.h === h);

cloud.queueDiff = function () {
    if (!cloud.auth || cloud.migrating) return;
    const admin = cloud.role() === 'admin', me = cloud.username();
    const counter = !!(cloud.auth.profile && cloud.auth.profile.counter);
    const colls = admin ? ['sellers', 'buyers', 'entries', 'rates', 'advances', 'settled', 'deliveries'] : ['entries', 'deliveries'];
    let queued = false;
    colls.forEach(c => {
        if (c === 'deliveries' && cloud.noDeliveries) return;
        const synced = cloud.sync.synced[c], seen = new Set();
        getList(c).forEach(rec => {
            seen.add(rec.id);
            if (!admin && !(counter && c === 'deliveries') && rec.by !== me && synced[rec.id] === undefined) return;   // an employee may correct synced entries of his customers, never invent others
            const m = MAP[c].rows(rec), h = MAP[c].hash(m);
            if (synced[rec.id] === h) { const i = cloud.sync.outbox.findIndex(o => o.coll === c && o.id === rec.id); if (i >= 0) cloud.sync.outbox.splice(i, 1); return; }
            if (isFailed(c, rec.id, h)) return;
            if (c === 'entries') { const u = cloud.uidOf(rec.by); if (admin && u) m.row.created_by = u; }
            if (c === 'deliveries' && (admin || counter)) { const u = cloud.uidOf(rec.emp); if (u) m.row.emp_id = u; }
            setOp({ op: 'upsert', coll: c, id: rec.id, h, m });
            queued = true;
        });
        // Safety: if most of the online records are suddenly missing on this device, that is a damaged local copy,
        // not a real delete. Do not delete online; the next download brings them back. (Delete-all sets cloud.allowMass.)
        const missing = Object.keys(synced).filter(id => !seen.has(id));
        if (!cloud.allowMass && missing.length >= 3 && missing.length >= Object.keys(synced).length * 0.5) { cloud.guarded = (cloud.guarded || 0) + missing.length; return; }
        Object.keys(synced).forEach(id => {
            if (seen.has(id)) return;
            setOp({ op: 'delete', coll: c, id });
            queued = true;
        });
    });
    persistSync();
    if (queued || cloud.sync.outbox.length) cloud.kick();
    cloud.paint();
};

/* ----- Upload ----- */
let kickT = null;
cloud.kick = function () { clearTimeout(kickT); kickT = setTimeout(() => cloud.flush(), 300); };

async function sendBatch(ops) {
    const c = ops[0].coll, admin = cloud.role() === 'admin';
    if (ops[0].op === 'delete') {
        const ids = ops.map(o => `"${o.id}"`).join(',');
        const pk = pkOf(c);
        const q = encodeURIComponent(`(${ids})`);
        if (c === 'entries') return api('PATCH', `/rest/v1/entries?id=in.${q}`, { deleted: true, deleted_at: new Date().toISOString() }, MIN);
        return api('DELETE', `/rest/v1/${c}?${pk}=in.${q}`, undefined, MIN);
    }
    let r = await api('POST', `/rest/v1/${c}?on_conflict=${pkOf(c)}`, ops.map(o => o.m.row), UPSERT);
    if (!r.ok) return r;
    if (c === 'sellers') r = await api('POST', '/rest/v1/seller_accounts?on_conflict=seller_id', ops.map(o => o.m.account), UPSERT);
    else if (c === 'entries' && admin) r = await api('POST', '/rest/v1/entry_prices?on_conflict=entry_id', ops.map(o => o.m.price), UPSERT);
    return r;
}
const sig = o => o.coll + '|' + o.op + '|' + (o.m ? Object.keys(o.m.row).sort().join(',') : '');
function done(ops) {
    ops.forEach(o => {
        const i = cloud.sync.outbox.indexOf(o); if (i >= 0) cloud.sync.outbox.splice(i, 1);
        if (o.op === 'upsert') cloud.sync.synced[o.coll][o.id] = o.h; else delete cloud.sync.synced[o.coll][o.id];
        cloud.sync.failed = cloud.sync.failed.filter(f => !(f.coll === o.coll && f.id === o.id));
    });
}

cloud.flush = async function () {
    if (cloud.flushing || !cloud.auth || !navigator.onLine) return;
    cloud.flushing = true; cloud.paint();
    try {
        while (cloud.sync.outbox.length) {
            const first = cloud.sync.outbox[0], s = sig(first), batch = [];
            for (const o of cloud.sync.outbox) { if (sig(o) !== s || batch.length >= 100) break; batch.push(o); }
            let r = await sendBatch(batch);
            if (r.ok) { done(batch); cloud.error = ''; persistSync(); continue; }
            if (r.network || r.auth || r.status >= 500 || r.status === 429) { cloud.error = r.error; break; }
            const parts = batch.length > 1 ? batch.map(o => [o]) : [batch];
            let stop = false;
            for (const p of parts) {
                const rr = batch.length > 1 ? await sendBatch(p) : r;
                if (rr.ok) { done(p); continue; }
                if (rr.network || rr.auth || rr.status >= 500 || rr.status === 429) { cloud.error = rr.error; stop = true; break; }
                const o = p[0];
                cloud.sync.failed.push({ coll: o.coll, id: o.id, h: o.h || '', error: rr.error, at: new Date().toISOString() });
                const i = cloud.sync.outbox.indexOf(o); if (i >= 0) cloud.sync.outbox.splice(i, 1);
                cloud.error = rr.error;
            }
            persistSync();
            if (stop) break;
        }
        if (!cloud.sync.outbox.length) cloud.sync.lastOk = Date.now();
        persistSync();
    } finally { cloud.flushing = false; cloud.paint(); }
    if (!cloud.sync.outbox.length && cloud.sync.migrateEmps) cloud.runMigrateEmps();
};

/* ----- Download ----- */
async function fetchAll(path) {
    const rows = [];
    for (let off = 0; ; off += 1000) {
        const r = await api('GET', `${path}${path.includes('?') ? '&' : '?'}limit=1000&offset=${off}`);
        if (!r.ok) throw r;
        rows.push(...r.data);
        if (r.data.length < 1000) break;
    }
    return rows;
}
const ISO_GT = v => `&updated_at=gt.${encodeURIComponent(v)}`;

cloud.pull = async function () {
    // One-time: download all entries again (repairs a phone/browser that lost its local copy)
    try { if (localStorage.getItem('cheemaFullPull') !== 'v83') { cloud.sync.pulled.entries = null; cloud.sync.pulled.prices = null; localStorage.setItem('cheemaFullPull', 'v83'); } } catch (e) { }
    if (cloud.pulling || !cloud.auth || !navigator.onLine) return;
    cloud.pulling = true;
    try {
        const admin = cloud.role() === 'admin', me = cloud.auth.user.id, counter = !!(cloud.auth.profile && cloud.auth.profile.counter);
        const profiles = await fetchAll(admin || counter ? '/rest/v1/profiles?select=*&role=eq.employee&order=created_at' : `/rest/v1/profiles?select=*&id=eq.${me}`);
        const ec = await fetchAll('/rest/v1/employee_customers?select=*&order=employee_id');
        const sellerRows = await fetchAll('/rest/v1/sellers?select=*&order=id');
        const accRows = admin ? await fetchAll('/rest/v1/seller_accounts?select=*&order=seller_id') : [];
        const buyerRows = admin ? await fetchAll('/rest/v1/buyers?select=*&order=id') : [];
        const since = cloud.sync.pulled.entries, sincePrice = cloud.sync.pulled.prices;
        const entryRows = await fetchAll('/rest/v1/entries?select=*&order=updated_at.asc,id.asc' + (since ? ISO_GT(since) : ''));
        const priceRows = admin ? await fetchAll('/rest/v1/entry_prices?select=*&order=updated_at.asc,entry_id.asc' + (sincePrice ? ISO_GT(sincePrice) : '')) : [];

        const rateRows = admin ? await fetchAll('/rest/v1/rates?select=*&order=id') : [];
        const advRows = admin ? await fetchAll('/rest/v1/advances?select=*&order=id') : [];
        const setRows = admin ? await fetchAll('/rest/v1/settled?select=*&order=week_start') : [];
        // If the deliveries table does not exist yet (SQL 006 not run), do not let it break the whole sync
        let delRows = null;
        try { delRows = await fetchAll('/rest/v1/deliveries?select=*&order=id'); cloud.noDeliveries = false; }
        catch (r) {
            if (r && (r.status === 404 || /deliveries|relation|schema cache|does not exist/i.test(String(r.error || '')))) cloud.noDeliveries = true;
            else throw r;
        }
        let changed = false;
        const SAFE = /^[^<>"'`&\\\x00-\x1f]{1,120}$/, REFS = ['id', 'personId', 'by', 'emp', 'settleKey', 'batch'];
        db.employees = profiles.filter(p => SAFE.test(String(p.username || '')) && SAFE.test(String(p.id))).map(p => ({
            id: p.id, empId: p.emp_code, name: p.name, phone: p.phone || '', username: p.username, shift: p.shift, counter: !!p.counter, editPast: !!p.edit_past,
            customers: ec.filter(x => x.employee_id === p.id).map(x => x.seller_id), joined: p.joined || '', status: p.status, createdAt: p.created_at, updatedAt: p.updated_at
        }));
        const mine = profiles.find(x => x.id === me);
        // A switched-off (or removed) employee is signed out on the next check (see sessionCheck in script.js)
        if (!admin && (counter ? (mine && mine.status !== 'active') : (!mine || mine.status !== 'active'))) cloud.revoked = true;
        if (!admin && cloud.auth.profile && mine) { cloud.auth.profile = mine; jset(AUTH_KEY, cloud.auth); }

        const accMap = new Map(accRows.map(a => [a.seller_id, a]));
        // Security: ids and references coming from the online database are untrusted. A record whose id/reference
        // contains quotes, brackets or spaces is ignored, so it can never end up inside an HTML attribute or onclick.
        const okRec = rec => REFS.every(k => typeof rec[k] !== 'string' || rec[k] === '' || SAFE.test(rec[k]));
        cloud.info = { skipped: 0 };
        const mergeList = (c, allRows, toApp) => {
            const rows = allRows.filter(r => { try { return SAFE.test(String(r[pkOf(c)])) && okRec(toApp(r)); } catch (e) { cloud.info.skipped++; return false; } });
            cloud.info[c] = rows.length; cloud.info.skipped += allRows.length - rows.length;
            const synced = cloud.sync.synced[c], pend = new Set(opsOf(c).map(o => o.id)), server = new Map(rows.map(r => [r[pkOf(c)], r]));
            const list = getList(c).slice(), pk = pkOf(c);
            server.forEach((r, id) => {
                if (pend.has(id)) return;
                const rec = toApp(r), h = appHash(c, rec), i = list.findIndex(x => x.id === id);
                if (i < 0) { list.push(rec); changed = true; } else if (appHash(c, list[i]) !== h) { list[i] = rec; changed = true; }
                synced[id] = h;
            });
            setList(c, list.filter(rec => {
                if (server.has(rec.id) || pend.has(rec.id) || !synced[rec.id]) return true;
                delete synced[rec.id]; changed = true; return false;
            }));
        };
        mergeList('sellers', sellerRows, r => MAP.sellers.toApp(r, accMap.get(r.id)));
        if (admin) {
            mergeList('buyers', buyerRows, r => MAP.buyers.toApp(r));
            mergeList('rates', rateRows, r => MAP.rates.toApp(r));
            mergeList('advances', advRows, r => MAP.advances.toApp(r));
            mergeList('settled', setRows, r => MAP.settled.toApp(r));
        }

        if (delRows) mergeList('deliveries', delRows, r => MAP.deliveries.toApp(r));

        const synced = cloud.sync.synced.entries, pend = new Set(opsOf('entries').map(o => o.id)), priceMap = new Map(priceRows.map(p => [p.entry_id, p]));
        const byId = new Map(db.entries.map(e => [e.id, e]));
        const apply = (id, rec) => {
            const old = byId.get(id);
            if (rec === null) { if (old) { db.entries = db.entries.filter(e => e.id !== id); byId.delete(id); changed = true; } delete synced[id]; return; }
            if (!old) { db.entries.push(rec); byId.set(id, rec); changed = true; }
            else if (appHash('entries', old) !== appHash('entries', rec)) { Object.keys(old).forEach(k => delete old[k]); Object.assign(old, rec); changed = true; }
            synced[id] = appHash('entries', rec);
        };
        entryRows.forEach(r => {
            if (pend.has(r.id)) return;
            if (r.deleted) return apply(r.id, null);
            const old = byId.get(r.id), price = priceMap.get(r.id) || (old ? { rate: old.rate, amount: old.amount } : null);
            apply(r.id, MAP.entries.toApp(r, price));
        });
        const seenIds = new Set(entryRows.map(r => r.id));
        priceRows.forEach(p => {
            if (seenIds.has(p.entry_id) || pend.has(p.entry_id)) return;
            const old = byId.get(p.entry_id); if (!old) return;
            apply(p.entry_id, Object.assign({}, old, { rate: +p.rate, amount: +p.amount }));
        });
        cloud.info.entries = entryRows.length;
        if (entryRows.length) cloud.sync.pulled.entries = entryRows[entryRows.length - 1].updated_at;
        if (priceRows.length) cloud.sync.pulled.prices = priceRows[priceRows.length - 1].updated_at;

        cloud.error = '';
        persistDb(); persistSync();
        if (changed) cloud.refreshUi();
    } catch (r) {
        cloud.error = (r && r.error) || 'Could not download data';
        if (r && r.auth) cloud.expired = true;
    } finally { cloud.pulling = false; cloud.paint(); }
};

cloud.refreshUi = function () {
    const a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !a.readOnly) {
        a.addEventListener('blur', () => setTimeout(() => render(), 50), { once: true });
        return;
    }
    render();
};

/* ----- Employees (Admin) ----- */
cloud.emp = {
    async create({ name, phone, username, password, shift, joined, status, customers, counter, editPast }) {
        const email = emailOf(username);
        let id = null;
        const r = await http('/auth/v1/signup', { method: 'POST', body: { email, password } });
        if (r.network) throw new Error('No internet connection');
        if (r.ok) id = (r.data && r.data.user && r.data.user.id) || (r.data && r.data.id);
        else if (/already|registered|exists/i.test(r.error)) {
            const f = await api('POST', '/rest/v1/rpc/admin_find_user', { user_email: email });
            if (!f.ok || !f.data) throw new Error('This username is already taken');
            if ((db.employees || []).some(e => e.id === f.data)) throw new Error('This username is already taken');
            id = f.data;
            const s = await api('POST', '/rest/v1/rpc/admin_set_password', { target: id, new_password: password });
            if (!s.ok) throw new Error(s.error);
        } else throw new Error(r.error);
        if (!id) throw new Error('Could not create the login. Check that "Confirm email" is off in Supabase.');
        const code = nextEmpId();
        let p = await api('POST', '/rest/v1/profiles', Object.assign({ id, role: 'employee', name, emp_code: code, username, phone, shift, joined, status }, counter ? { counter: true } : {}, editPast ? { edit_past: true } : {}), MIN);
        if (!p.ok) throw new Error(p.error);
        if (customers.length) {
            p = await api('POST', '/rest/v1/employee_customers', customers.map(s => ({ employee_id: id, seller_id: s })), MIN);
            if (!p.ok) throw new Error(p.error);
        }
        await cloud.pull();
    },
    async update(id, { name, phone, shift, joined, status, customers, password, counter, editPast }) {
        // "counter" is only sent when it changed, so a normal edit never depends on the 007 SQL being installed
        const old = (db.employees || []).find(e => e.id === id), wasCounter = !!(old && old.counter);
        let r = await api('PATCH', `/rest/v1/profiles?id=eq.${id}`, { name, phone, shift, joined, status }, MIN);
        if (!r.ok) throw new Error(r.error);
        if (!!counter !== wasCounter) {
            r = await api('PATCH', `/rest/v1/profiles?id=eq.${id}`, { counter: !!counter }, MIN);
            if (!r.ok) throw new Error(/counter/i.test(r.error || '') ? 'Counter accounts need 007_counter.sql to be run in Supabase first' : r.error);
        }
        // same idea for "edit previous days": only sent when it changed, so a normal edit never depends on 009_edit_past.sql
        if (editPast !== undefined && !!editPast !== !!(old && old.editPast)) {
            r = await api('PATCH', `/rest/v1/profiles?id=eq.${id}`, { edit_past: !!editPast }, MIN);
            if (!r.ok) throw new Error(/edit_past/i.test(r.error || '') ? 'This option needs 009_edit_past.sql to be run in Supabase first' : r.error);
        }
        r = await api('DELETE', `/rest/v1/employee_customers?employee_id=eq.${id}`, undefined, MIN);
        if (!r.ok) throw new Error(r.error);
        if (customers.length) {
            r = await api('POST', '/rest/v1/employee_customers', customers.map(s => ({ employee_id: id, seller_id: s })), MIN);
            if (!r.ok) throw new Error(r.error);
        }
        if (password) {
            r = await api('POST', '/rest/v1/rpc/admin_set_password', { target: id, new_password: password });
            if (!r.ok) throw new Error(r.error);
        }
        await cloud.pull();
    },
    // one switch for all employees (System → "Employees can edit old entries")
    async setEditPast(on) {
        const r = await api('PATCH', '/rest/v1/profiles?role=eq.employee', { edit_past: !!on }, MIN);
        if (!r.ok) throw new Error(/edit_past/i.test(r.error || '') ? 'This option needs 009_edit_past.sql to be run in Supabase first' : r.error);
        await cloud.pull();
    },
    async setStatus(id, status) {
        const r = await api('PATCH', `/rest/v1/profiles?id=eq.${id}`, { status }, MIN);
        if (!r.ok) throw new Error(r.error);
        await cloud.pull();
    },
    async remove(id) {
        const r = await api('DELETE', `/rest/v1/profiles?id=eq.${id}`, undefined, MIN);
        if (!r.ok) throw new Error(r.error);
        await cloud.pull();
    }
};

cloud.runMigrateEmps = async function () {
    const m = cloud.sync.migrateEmps;
    if (!m || cloud.migrating || cloud.role() !== 'admin') return;
    cloud.migrating = true;
    const failed = [];
    try {
        await cloud.pull();
        for (const e of m.list) {
            if ((db.employees || []).some(x => x.username === e.username)) continue;
            const valid = new Set(db.sellers.map(s => s.id));
            try { await cloud.emp.create({ ...e, password: m.pw, customers: e.customers.filter(c => valid.has(c)) }); }
            catch (err) { if (/network|connection/i.test(err.message)) { cloud.migrating = false; return; } failed.push(`${e.username}: ${err.message}`); }
        }
        cloud.sync.migrateEmps = null; persistSync();
        toast(failed.length ? `Some employees were not created: ${failed.join('; ')}` : 'Employee logins created online ✔');
        if (!$('#modal').hidden && typeof empModal === 'function' && /Employees/.test($('#modal').textContent)) empModal();
    } finally { cloud.migrating = false; }
};

/* ----- Check the logged-in user's password (used before dangerous actions) ----- */
cloud.checkPassword = async function (pw) {
    const chk = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: emailOf(cloud.username()), password: pw } });
    if (chk.network) return { error: 'network' };
    return chk.ok ? { ok: true } : { error: 'wrong' };
};

/* ----- Own password ----- */
cloud.changePassword = async function (oldPw, newPw) {
    const chk = await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: emailOf(cloud.username()), password: oldPw } });
    if (chk.network) return { error: 'network' };
    if (!chk.ok) return { error: 'old' };
    const r = await api('PUT', '/auth/v1/user', { password: newPw });
    if (!r.ok) return { error: r.network ? 'network' : (r.error || 'failed') };
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    cloud.auth.offline = { salt, hash: await hashPw(newPw, salt) };
    jset(AUTH_KEY, cloud.auth);
    return { ok: true };
};

/* ----- Status indicator ----- */
cloud.status = function () {
    const n = cloud.sync.outbox.length, f = cloud.sync.failed.length;
    if (!cloud.auth) return { kind: 'off', text: 'Not connected' };
    if (cloud.expired) return { kind: 'err', text: 'Log in again to sync' };
    if (!navigator.onLine) return { kind: 'off', text: n ? `Offline · ${n} waiting to upload` : 'Offline' };
    if (cloud.flushing || cloud.pulling) return { kind: 'busy', text: 'Syncing…' };
    if (f) return { kind: 'err', text: `${f} item${f > 1 ? 's' : ''} could not be uploaded` };
    if (n) return { kind: 'busy', text: `${n} waiting to upload` };
    if (cloud.error) return { kind: 'err', text: cloud.error };
    return { kind: 'ok', text: 'All data synced' };
};
cloud.paint = function () {
    const d = document.getElementById('syncDot'); if (!d) return;
    const s = cloud.status(), n = cloud.sync.outbox.length;
    d.className = 'sync-dot ' + s.kind; d.title = s.text; d.setAttribute('aria-label', 'Sync status: ' + s.text);
    d.dataset.n = n && s.kind !== 'ok' ? (n > 99 ? '99+' : n) : '';
};

// Plain-English description of a failed upload, so the cause can be fixed
function failWhat(f) {
    const e = f.coll === 'entries' ? (db.entries || []).find(x => x.id === f.id) : null;
    if (!e) return f.coll;
    const p = (db.sellers || []).concat(db.buyers || []).find(x => x.id === e.personId);
    return `Entry: ${(p && p.name) || e.sellerName || e.buyerName || 'customer'} · ${e.date} · ${SHIFTS[e.shift] || e.shift} · ${e.litres} L`;
}
function failWhy(f) {
    const e = f.coll === 'entries' ? (db.entries || []).find(x => x.id === f.id) : null;
    if (/row-level security/i.test(f.error || '') && e && !(db.sellers || []).concat(db.buyers || []).some(x => x.id === e.personId))
        return 'This customer is not on this phone any more (deleted by Admin or no longer assigned to you). Ask the Admin, or discard this entry.';
    if (/row-level security/i.test(f.error || '')) return 'Not allowed for this login. Check: (1) the employee shift allows this shift (Afternoon needs "Afternoon" or "All"), (2) the customer is assigned to this employee, (3) the entry date is within the last 3 days.';
    return f.error || 'Unknown error';
}

function syncModal() {
    const s = cloud.status(), n = cloud.sync.outbox.length, f = cloud.sync.failed.length, online = navigator.onLine;
    const last = cloud.sync.lastOk ? (() => { const d = new Date(cloud.sync.lastOk), p = x => String(x).padStart(2, '0'), h = d.getHours();
        return `${p(d.getDate())} ${d.toLocaleString('en-GB', { month: 'short' })} ${d.getFullYear()} · ${p(h % 12 || 12)}:${p(d.getMinutes())} ${h >= 12 ? 'PM' : 'AM'}`; })() : 'Never';
    const head = { ok: ['✔', 'All Data Synced', 'Your data is up to date.'], busy: ['⟳', s.text, 'Please wait, this finishes by itself.'], err: ['!', f ? 'Some Data Not Synced' : 'Sync Problem', s.text], off: ['⏸', s.text, 'It will upload when the internet is back.'] }[s.kind] || ['✔', s.text, ''];
    const dbOk = cloud.auth && !cloud.expired && !cloud.error;
    const conn = (k, v, good) => `<div class="sy-row"><span>${k}</span><b class="${good === true ? 'good' : good === false ? 'bad' : ''}">${v}</b></div>`;
    const account = cloud.username() || '—', role = cloud.role();
    const device = (matchMedia('(pointer:coarse)').matches || window.innerWidth < 700) ? 'Mobile' : 'Computer';
    openModal('🔄 Sync Status', `
        <div class="sy-head ${s.kind}"><i>${head[0]}</i><div><b>${esc(head[1])}</b><small>${esc(head[2])}</small></div></div>
        <div class="sy-stats">
            <div><small>Pending Uploads</small><b>${n}</b></div>
            <div class="${f ? 'bad' : ''}"><small>Failed Syncs</small><b>${f}</b></div>
        </div>
        <div class="sy-last"><small>Last Successful Sync</small><b>${esc(last)}</b></div>
        <h4 class="sy-h">Connection Details</h4>
        ${conn('Internet', online ? 'Connected' : 'Offline', online)}
        ${conn('Cloud Database', dbOk ? 'Connected' : cloud.expired ? 'Log in again' : cloud.auth ? 'Problem' : 'Not connected', !!dbOk)}
        ${conn('Account', esc(role === 'admin' ? 'Admin' : account))}
        ${conn('Device', device)}
        ${cloud.noDeliveries ? '<p class="note">Trips are not saved online yet: run 006_deliveries.sql in the Supabase SQL Editor.</p>' : ''}
        ${f ? `<div class="sync-fail"><b>Could not upload</b>${cloud.sync.failed.slice(0, 8).map(x => `<p>${esc(failWhat(x))}<br><small>${esc(failWhy(x))}</small></p>`).join('')}
            <button class="btn" onclick="cloud.retryFailed()">Retry</button>
            <button class="btn red" onclick="cloud.discardFailed()">Discard these entries</button></div>` : ''}
        ${cloud.error ? `<p class="note">Last error: ${esc(cloud.error)}</p>` : ''}
        <button class="sy-btn" onclick="cloud.syncNow()">🔄 Sync Now</button>
        <p class="sy-foot">${f ? 'Last sync activity: some uploads failed.' : n ? 'Last sync activity: waiting to upload.' : 'Last sync activity: upload completed successfully.'}<br>Downloaded: ${cloud.info ? `${cloud.info.sellers || 0} customers, ${cloud.info.entries || 0} entries, skipped ${cloud.info.skipped || 0}` : 'nothing yet'}<br>Route: ${esc(CLOUD.url.replace('https://', ''))} · App version: ${APP_VERSION} (${APP_DATE.replace(/ 20\d\d$/, "")})</p>`);
}
cloud.syncNow = async function () { await cloud.flush(); await cloud.pull(); if (!$('#modal').hidden) syncModal(); toast(cloud.status().text); };
// Remove entries that the server will never accept (e.g. their customer was deleted)
cloud.discardFailed = async function () {
    const n = cloud.sync.failed.length;
    if (!await cloud.ask({ title: 'Discard entries?', text: `${n} entr${n === 1 ? 'y' : 'ies'} that could not be uploaded will be removed from this phone. This cannot be undone.`, ok: 'Discard', cancel: 'Keep' })) return;
    cloud.sync.failed.forEach(f => {
        if (db[f.coll]) db[f.coll] = db[f.coll].filter(x => x.id !== f.id);
        cloud.sync.outbox = cloud.sync.outbox.filter(o => !(o.coll === f.coll && o.id === f.id));
    });
    cloud.sync.failed = []; persistSync(); persistDb();
    if (typeof render === 'function') render();
    cloud.queueDiff(); toast('Discarded'); if (!$('#modal').hidden) syncModal();
};
cloud.retryFailed = function () { cloud.sync.failed = []; cloud.queueDiff(); persistSync(); cloud.syncNow(); };

/* ----- Background loop ----- */
/* ----- Chillers & charts: kept in the online table "chillers" (SQL 010) so every phone shows the same list ----- */
cloud.chSync = async function () {
    if (cloud.noChillers && Date.now() - cloud.noChillers < 60000) return;   // table missing: look again after a minute
    if (!cloud.auth || !navigator.onLine) return;
    if (cloud.chBusy) { cloud.chAgain = true; return; }   // a change came in during a sync: run once more afterwards
    cloud.chBusy = true;
    const J = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    try {
        const admin = cloud.role() === 'admin';
        const local = J('cheemaChillers', []).filter(c => c && c.id && c.name && c.chart), dirtyTag = localStorage.getItem('cheemaChillersDirty'), dirty = !!dirtyTag;
        // an id that was deleted and then added again must not be sent twice in one request (the database refuses that)
        const dels = [...new Set(J('cheemaChillersDel', []))].filter(id => !local.some(c => c.id === id));
        const get = () => fetchAll('/rest/v1/chillers?select=*&order=id');
        let rows = await get();
        // Only the Admin sends changes. The first time (online table empty) the Admin's list is uploaded.
        if (admin && (dirty || dels.length || (!rows.length && local.length))) {
            const now = new Date().toISOString();
            const body = local.map(c => ({ id: c.id, data: c, deleted: false, updated_at: now })).concat(dels.map(id => ({ id, data: {}, deleted: true, updated_at: now })));
            if (body.length) { const r = await api('POST', '/rest/v1/chillers?on_conflict=id', body, UPSERT); if (!r.ok) throw r; }
            // clear only what was really sent: a change made while this was running stays marked for the next round
            if (localStorage.getItem('cheemaChillersDirty') === dirtyTag) localStorage.removeItem('cheemaChillersDirty');
            const left = J('cheemaChillersDel', []).filter(id => !dels.includes(id));
            if (left.length) localStorage.setItem('cheemaChillersDel', JSON.stringify(left)); else localStorage.removeItem('cheemaChillersDel');
            rows = await get();
        }
        cloud.noChillers = 0; cloud.chStatus = { ok: true, at: Date.now() };
        if (!rows.length) return;                                   // nothing shared yet: keep this phone's list
        const next = rows.filter(r => !r.deleted && r.data && r.data.id).map(r => r.data);
        const key = l => JSON.stringify(l.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))));
        if (!localStorage.getItem('cheemaChillersDirty') && key(next) !== key(J('cheemaChillers', []))) {
            localStorage.setItem('cheemaChillers', JSON.stringify(next));
            if (window.CHILLER_DEFAULTS) localStorage.setItem('cheemaChillersSeeded', JSON.stringify(window.CHILLER_DEFAULTS.map(d => d.id)));
            if (window.chReload) window.chReload();
        }
    } catch (r) {
        const missing = r && (r.status === 404 || /relation|schema cache|does not exist/i.test(String(r.error || '')));
        if (missing) cloud.noChillers = Date.now();       // SQL 010 not run yet
        cloud.chStatus = { ok: false, at: Date.now(), msg: missing ? 'The online table is missing. Run 010_chillers.sql in Supabase.' : (r && r.status === 403) || /row-level|policy|permission/i.test(String(r && r.error || '')) ? 'The database refused this (only the Admin account can save chillers).' : String((r && (r.error || r.message)) || 'Could not reach the online database')};
    } finally { cloud.chBusy = false; if (cloud.chAgain) { cloud.chAgain = false; setTimeout(cloud.chSync, 50); } }
};

/* ----- Chiller Record (dips + litres): kept in the online table "chiller_log" (SQL 012). Admin only, same on every phone / laptop ----- */
cloud.chLogSync = async function () {
    if (cloud.noChLog && Date.now() - cloud.noChLog < 60000) return;
    if (!cloud.auth || !navigator.onLine || cloud.role() !== 'admin') return;
    if (cloud.clBusy) { cloud.clAgain = true; return; }
    cloud.clBusy = true;
    const J = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const put = (k, v) => { if (v.length) localStorage.setItem(k, JSON.stringify(v)); else localStorage.removeItem(k); };
    try {
        let log = J('cheemaChillerLog', []);
        if (!localStorage.getItem('cheemaChillerLogSeeded')) { localStorage.setItem('cheemaChillerLogDirty', JSON.stringify(log.map(e => e.id))); localStorage.setItem('cheemaChillerLogSeeded', '1'); }   // records made before this update are uploaded once
        const dirty = [...new Set(J('cheemaChillerLogDirty', []))], dels = [...new Set(J('cheemaChillerLogDel', []))].filter(id => !log.some(e => e.id === id));
        const now = new Date().toISOString();
        const body = log.filter(e => dirty.includes(e.id)).map(e => ({ id: e.id, data: e, deleted: false, updated_at: now }))
            .concat(dels.map(id => ({ id, data: {}, deleted: true, updated_at: now })));
        if (body.length) {
            const r = await api('POST', '/rest/v1/chiller_log?on_conflict=id', body, UPSERT); if (!r.ok) throw r;
            const sent = new Set(body.map(b => b.id));
            put('cheemaChillerLogDirty', J('cheemaChillerLogDirty', []).filter(id => !sent.has(id)));
            put('cheemaChillerLogDel', J('cheemaChillerLogDel', []).filter(id => !sent.has(id)));
        }
        const rows = await fetchAll('/rest/v1/chiller_log?select=*&order=id');
        cloud.noChLog = 0; cloud.clStatus = { ok: true, at: Date.now() };
        // merge by id: new online records come in, records deleted anywhere go away; own unsent changes are kept
        log = J('cheemaChillerLog', []);
        const stillDirty = new Set(J('cheemaChillerLogDirty', [])), stillDel = new Set(J('cheemaChillerLogDel', []));
        const have = new Map(log.map(e => [e.id, e])); let changed = false;
        rows.forEach(r => {
            if (r.deleted) { if (have.has(r.id) && !stillDirty.has(r.id)) { have.delete(r.id); changed = true; } }
            else if (r.data && r.data.id && !have.has(r.id) && !stillDel.has(r.id)) { have.set(r.id, r.data); changed = true; }
        });
        if (changed) { localStorage.setItem('cheemaChillerLog', JSON.stringify([...have.values()])); if (window.chLogReload) window.chLogReload(); }
    } catch (r) {
        const missing = r && (r.status === 404 || /relation|schema cache|does not exist/i.test(String(r.error || '')));
        if (missing) cloud.noChLog = Date.now();
        cloud.clStatus = { ok: false, at: Date.now(), msg: missing ? 'The online table is missing. Run 012_chiller_log.sql in Supabase.' : 'Record not shared online yet.' };
    } finally { cloud.clBusy = false; if (cloud.clAgain) { cloud.clAgain = false; setTimeout(cloud.chLogSync, 50); } }
};

cloud.start = function () {
    cloud.paint();
    cloud.sync.failed = [];      // give earlier rejected items another chance (a server rule may have been fixed)
    cloud.queueDiff();
    cloud.flush().then(() => cloud.pull()).then(() => cloud.chSync()).then(() => cloud.chLogSync());
    if (cloud.timer) return;
    cloud.timer = setInterval(async () => {
        if (!cloud.auth || document.hidden || !navigator.onLine) return;
        await cloud.flush(); await cloud.pull(); await cloud.chSync(); await cloud.chLogSync();
    }, 20000);
};
window.addEventListener('online', () => { cloud.paint(); if (cloud.auth) { cloud.flush().then(() => cloud.pull()); } });
window.addEventListener('offline', () => cloud.paint());
document.addEventListener('visibilitychange', () => { if (!document.hidden && cloud.auth && navigator.onLine) cloud.flush().then(() => cloud.pull()); });

// Asks the online database (or the website itself, or a public time service) what the real time is
async function clockSync() {
    if (!navigator.onLine || clockSync.busy) return CLK.ok;
    clockSync.busy = true;
    const before = new Date().toDateString();
    const done = (serverMs, t0) => { const t1 = CLK.raw(); CLK.set(serverMs + (t1 - t0) / 2 - t1); return true; };
    const sources = [
        async () => { const t0 = CLK.raw(), r = await http('/rest/v1/rpc/server_time', { method: 'POST', body: {} }); if (r.ok && typeof r.data === 'string') { const ms = Date.parse(r.data); if (ms) return done(ms, t0); } },
        async () => { if (!/^https?:$/.test(location.protocol) || /^(localhost|127\.)/.test(location.hostname)) return; const t0 = CLK.raw(), r = await fetch(location.pathname + '?t=' + t0, { method: 'HEAD', cache: 'no-store' }); const ms = Date.parse(r.headers.get('date') || ''); if (ms) return done(ms, t0); },
        async () => { const t0 = CLK.raw(), r = await fetch('https://worldtimeapi.org/api/timezone/Etc/UTC', { cache: 'no-store' }), j = await r.json(); if (j && j.unixtime) return done(j.unixtime * 1000, t0); }
    ];
    let ok = false;
    for (const s of sources) {
        const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 7000);
        try { if (await Promise.race([s(), new Promise((_, rj) => ctl.signal.addEventListener('abort', () => rj(0)))])) { ok = true; break; } } catch (e) { } finally { clearTimeout(tm); }
    }
    clockSync.busy = false;
    if (ok && new Date().toDateString() !== before) window.dispatchEvent(new Event('cheema-clock'));   // the day changed once the real time was known
    return ok;
}
cloud.clockSync = clockSync;
clockSync(); setInterval(clockSync, 300000); window.addEventListener('online', clockSync);
document.addEventListener('visibilitychange', () => { if (!document.hidden) clockSync(); });
