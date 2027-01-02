// ---- Other apps (shown in the Dashboard header). Change links / names / logos here only. ----
// adminOnly: true = hidden for employees. This app (Milk App, https://milk-collection.ahmad-cheemy.workers.dev) is not listed.
// logo = small SVG drawn in the app's own colour; bg = soft square behind it.
const OTHER_APPS = [
    { name: 'Cheema Stock', note: 'Wanda stock & sales', bg: '#e3edfd', adminOnly: false, url: 'https://cheema-stock.ahmad-cheemy.workers.dev',
      logo: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#1d5fd1" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 7h12l1.5 13h-15z"/><path d="M9 7c0-2.5 1-4 3-4s3 1.5 3 4"/><path d="M9 13h6"/></svg>' },
    { name: 'Cheema Khata', note: 'Weekly accounts', bg: '#fdeed6', adminOnly: true, url: 'https://cheema-khata.ahmad-cheemy.workers.dev',
      logo: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#b45f06" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 12.5l2.3 2.3 4.2-4.6"/><path d="M8.5 7.5h7"/></svg>' }
];
function renderOtherApps() {
    const box = document.getElementById('otherApps'); if (!box) return;
    box.innerHTML = OTHER_APPS.map(a =>
        `<a class="oa-card${a.adminOnly ? ' adm-only' : ''}" href="${a.url}" target="_blank" rel="noopener" title="${a.name} — opens in a new tab" aria-label="${a.name}, ${a.note} (opens outside)"><i style="background:${a.bg}">${a.logo}</i><span><b>${a.name}</b><small>${a.note}</small></span><em aria-hidden="true">↗</em></a>`).join('');
}
document.addEventListener('DOMContentLoaded', renderOtherApps);
if (document.readyState !== 'loading') renderOtherApps();

/* ---------- Helpers ---------- */
const $ = s => document.querySelector(s);
const KEY = 'cheemaMilkDB';
// Security: ids/references are placed inside HTML attributes and onclick handlers. Drop any record whose id
// or reference has odd characters (quotes, brackets, spaces). Used for saved data and for restored backups.
const SAFE_ID = /^[^<>"'`&\\\x00-\x1f]{1,120}$/;
function cleanDb(d) {
    const ok = r => r && typeof r === 'object' && ['id', 'personId', 'by', 'emp', 'settleKey', 'batch'].every(k => r[k] === undefined || r[k] === null || r[k] === '' || (typeof r[k] === 'string' && SAFE_ID.test(r[k])));
    ['sellers', 'buyers', 'entries', 'rates', 'advances', 'deliveries'].forEach(k => { if (Array.isArray(d[k])) d[k] = d[k].filter(ok); });
    if (Array.isArray(d.employees)) d.employees = d.employees.filter(e => e && SAFE_ID.test(String(e.id || '')) && SAFE_ID.test(String(e.username || '')));
    if (d.settled && typeof d.settled === 'object') Object.keys(d.settled).forEach(k => { if (!SAFE_ID.test(k)) delete d.settled[k]; });
    return d;
}
let db = load();
let view = { mode: 'today', offset: 0 };
let session = null;

function load() {
    try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.entries) { try { return cleanDb(d); } catch (e) { return d; } } } catch (e) { }
    return { sellers: [], buyers: [], entries: [], settings: { tsRate: 13 }, dark: false };
}
function save() { localStorage.setItem(KEY, JSON.stringify(db)); if (typeof cloud !== "undefined" && cloud.queueDiff) cloud.queueDiff(); }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const pad = n => String(n).padStart(2, '0');
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const money = n => 'Rs. ' + Math.round(n).toLocaleString('en-PK');
const lit = n => (Math.round(n * 100) / 100).toLocaleString('en-PK') + ' L';
const longDate = d => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayStr = () => fmt(new Date());
const nowShift = () => (new Date().getHours() < 12 ? 'morning' : 'evening');
const sum = (arr, f) => arr.reduce((a, e) => a + f(e), 0);
const TS_RATE = 13;
const rateFor = (fat, snf) => (Number(fat) + Number(snf)) * TS_RATE;

/* ---------- Role helpers (Admin sees everything, Employee only own work, litres only) ---------- */
const SHIFT_SETS = { both: ['morning', 'evening'], morning: ['morning'], evening: ['evening'], afternoon: ['afternoon'], all: ['morning', 'afternoon', 'evening'] };
const isEmp = () => !!session && session.role === 'employee';
const curEmp = () => (isEmp() ? (db.employees || []).find(e => e.username === session.user) || null : null);
// Counter / shop staff: an employee login that sees all customers and can enter trips for every employee
const isCounter = () => isEmp() && !!(session.counter || (curEmp() || {}).counter);
const empShifts = () => { const e = curEmp(); if (isCounter()) return SHIFT_SETS.all; return e ? (SHIFT_SETS[e.shift] || SHIFT_SETS.both) : ['morning', 'evening']; };
// A deleted customer is not removed: he is marked with the last day (endedOn) and stays in the weeks up to that day, so old data keeps its name.
// scopeSellers()            -> customers who are active now
// scopeSellers(from, to)    -> also the ones who left on/after `from` (the days being shown are from..to)
// Customers deleted by older versions (milk entries still exist, the customer does not) come back as read-only "ghosts" from their entries.
let ghostKey = '', ghostList = [];
function ghostSellers() {
    const key = db.entries.length + '|' + db.sellers.length + '|' + db.buyers.length;
    if (key === ghostKey) return ghostList;
    const known = new Set(db.sellers.map(s => s.id).concat(db.buyers.map(b => b.id))), g = new Map();
    db.entries.forEach(e => {
        if (e.type !== 'buy' || !e.personId || known.has(e.personId)) return;
        const x = g.get(e.personId) || { id: e.personId, name: e.sellerName || 'Deleted customer', shift: 'both', type: 'normal', advance: 0, ghost: true, startOn: e.date, endedOn: e.date };
        if (e.date < x.startOn) x.startOn = e.date; if (e.date > x.endedOn) x.endedOn = e.date;
        if (Number(e.fat) > 0 || Number(e.lr) > 0) x.type = 'ts';
        g.set(e.personId, x);
    });
    ghostKey = key; ghostList = [...g.values()]; return ghostList;
}
const scopeBase = () => { const e = curEmp(); return (!isEmp() || isCounter()) ? db.sellers : db.sellers.filter(s => e && (e.customers || []).includes(s.id)); };
const scopeSellers = (from, to) => {
    const live = scopeBase().filter(s => !s.endedOn || (from && s.endedOn >= from));
    if (!from || (isEmp() && !isCounter())) return live;
    return live.concat(ghostSellers().filter(s => s.endedOn >= from && (!to || s.startOn <= to)));
};
const liveSellers = () => db.sellers.filter(s => !s.endedOn);
const endTag = s => s && s.endedOn ? ` <small class="ended-tag" title="Deleted on ${shortDate(s.endedOn)}">· left ${parse(s.endedOn).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</small>` : '';
const inScope = pid => !isEmp() || scopeBase().some(s => s.id === pid);
// Employees see only their own purchase entries; the Admin and counter accounts see everything
const scopeEntries = list => {
    if (!isEmp()) return list;
    if (isCounter()) return list.filter(e => e.type === 'buy');
    // An employee sees only the milk he entered himself (two employees with the same customer never see each other's entries)
    return list.filter(e => e.type === 'buy' && e.by === session.user);
};
const stamp = () => ({ by: session ? session.user : 'admin', byName: session ? session.name : 'Admin' });
// Admin option (Edit Employee → "Allow editing previous days"): the employee may also correct the last 3 days
const empPast = () => isEmp() && !!((cloud.auth && cloud.auth.profile && cloud.auth.profile.edit_past) || (curEmp() || {}).editPast);
const dayOk = d => d === todayStr() || (empPast() && d < todayStr() && d >= fmt(addDays(new Date(), -3)));
const canEditEntry = e => !isEmp() || (e.by === session.user && dayOk(e.date));

function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2000);
}

/* ---------- Week logic (Monday evening -> next Monday morning) ---------- */
function weekStart(ds, shift) {
    const d = parse(ds);
    const dow = (d.getDay() + 6) % 7;
    let s = addDays(d, -dow);
    if (dow === 0 && shift === 'morning') s = addDays(s, -7);
    return fmt(s);
}

function getRange(v = view) {
    const today = todayStr();
    if (v.mode === 'today') {
        const off = Math.min(0, v.offset || 0), day = addDays(new Date(), off), ds = fmt(day);
        const prefix = off === 0 ? 'Today' : off === -1 ? 'Yesterday' : day.toLocaleDateString('en-GB', { weekday: 'long' });
        return { label: prefix + ' · ' + longDate(day), short: off === 0 ? 'Today' : off === -1 ? 'Yesterday' : shortDate(ds), test: e => e.date === ds };
    }
    if (v.mode === 'month') {
        const n = new Date(), ym = `${n.getFullYear()}-${pad(n.getMonth() + 1)}`;
        return { label: 'This Month · ' + n.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }), short: 'This month', test: e => e.date.startsWith(ym) };
    }
    const base = parse(weekStart(today, nowShift()));
    const start = addDays(base, v.offset * 7), end = addDays(start, 7);
    return {
        label: `Monday evening – Monday morning · ${longDate(start)} – ${longDate(end)}`,
        short: 'Selected week', start, test: e => weekStart(e.date, e.shift) === fmt(start)
    };
}

/* ---------- Dashboard render ---------- */
function render() {
    const r = getRange();
    const rows = liveList(scopeEntries(db.entries)).filter(r.test);
    const buy = rows.filter(e => e.type === 'buy'), sell = rows.filter(e => e.type === 'sell');

    $('#todayDate').textContent = new Date().toDateString();
    $('#rangeLabel').textContent = r.label;
    document.querySelectorAll('.selLabel').forEach(x => x.textContent = r.short);
    ['prevWeek', 'nextWeek', 'curWeek', 'thisMonth', 'todayBtn'].forEach(id => $('#' + id).classList.remove('active'));
    $('#dayNav').hidden = view.mode !== 'today';
    $('#nextDay').disabled = view.mode === 'today' && (view.offset || 0) >= 0;
    $('#' + (view.mode === 'month' ? 'thisMonth' : view.mode === 'today' ? 'todayBtn' : view.offset === 0 ? 'curWeek' : view.offset < 0 ? 'prevWeek' : 'nextWeek')).classList.add('active');

    const total = sum(buy, e => e.litres);
    $('#heroTotal').textContent = lit(total);
    $('#heroSub').textContent = 'Milk collected · ' + r.short.toLowerCase();
    $('#stCustomers').textContent = isEmp() ? scopeSellers().length : liveSellers().length;
    $('#stCustLbl').textContent = isEmp() ? 'My Customers' : 'Total Customers';
    $('#stMorning').textContent = lit(sum(buy.filter(e => e.shift === 'morning'), e => e.litres));
    $('#stEvening').textContent = lit(sum(buy.filter(e => e.shift === 'evening'), e => e.litres));
    const afL = sum(buy.filter(e => e.shift === 'afternoon'), e => e.litres);
    $('#stAfWrap').hidden = !afL; $('#stAfternoon').textContent = lit(afL);
    const soldL = sum(sell, e => e.litres);
    $('#stSold').textContent = lit(soldL);
    const pur = sum(buy, entryAmount), sal = sum(sell, entryAmount), pl = sal - pur, gain = soldL - total;
    $('#stPurchase').textContent = money(pur);
    $('#stSale').textContent = money(sal);
    $('#stProfit').textContent = (pl < 0 ? '− ' : '') + money(Math.abs(pl));
    $('#plLbl').textContent = pl > 0 ? '📈 Net Profit' : pl < 0 ? '📉 Net Loss' : 'Net Result';
    $('#plCard').classList.toggle('gain', pl > 0); $('#plCard').classList.toggle('loss', pl < 0);
    $('#plSub').textContent = r.short + ' · Sale − Purchase';
    const unrated = buy.filter(e => !(entryAmount(e) > 0)).length;
    $('#plNote').hidden = !unrated;
    $('#plNote').textContent = unrated ? `⚠️ ${unrated} purchase ${unrated === 1 ? 'entry has' : 'entries have'} no rate set, so the profit figure may be inaccurate.` : '';
    $('#gainLbl').textContent = gain > 0.005 ? 'Milk Gain' : gain < -0.005 ? 'Milk Loss' : 'Milk Gain / Loss';
    $('#stBalance').textContent = lit(Math.abs(gain));
    $('#gainCard').classList.toggle('gain', gain > 0.005); $('#gainCard').classList.toggle('loss', gain < -0.005);
    $('#stEntries').textContent = rows.length;

    renderChart(r);
    renderEntries();
    renderDlvPanel();
    refreshSellBuyers();
    refreshRateCustomers();
    renderPay();
    tcRender();
    salesRender();
}

function renderChart(r) {
    $('#chartTitle').textContent = isEmp() ? '📊 Milk Collected' : '📊 Collected vs Sold';
    const days = [];
    const startDate = r.start ? r.start : addDays(new Date(), -6);
    for (let i = 0; i < 7; i++) days.push(addDays(startDate, i));
    const all = liveList(scopeEntries(db.entries));
    const inn = days.map(d => sum(all.filter(e => e.type === 'buy' && e.date === fmt(d)), e => e.litres));
    const out = isEmp() ? days.map(() => 0) : days.map(d => sum(all.filter(e => e.type === 'sell' && e.date === fmt(d)), e => e.litres));
    const max = Math.max(...inn, ...out, 1), h = v => (v ? Math.max(v / max * 100, 4) : 0);
    const today = todayStr();
    $('#chart').innerHTML = days.map((d, i) => `
        <div class="cht-col${fmt(d) === today ? ' today' : ''}">
            <div class="cht-bars">
                <i class="b-in" style="height:${h(inn[i])}%" title="Collected ${lit(inn[i])}"><b>${inn[i] ? Math.round(inn[i]) : ''}</b></i>
                ${isEmp() ? '' : `<i class="b-out" style="height:${h(out[i])}%" title="Sold ${lit(out[i])}"><b>${out[i] ? Math.round(out[i]) : ''}</b></i>`}
            </div>
            <span>${d.toLocaleDateString('en-GB', { weekday: 'short' })}<small>${d.getDate()}</small></span>
        </div>`).join('');
}

function personName(e) {
    const list = e.type === 'buy' ? db.sellers : db.buyers;
    const p = list.find(x => x.id === e.personId);
    return p ? p.name : '(deleted)';
}

// For an entry where the Admin replaced the employees' figure: show what the employee wrote and what it was changed to
function entryChange(e) {
    if (!e.ovr || (isEmp() && !isCounter())) return '';
    const emp = db.entries.filter(x => x.type === e.type && x.personId === e.personId && x.date === e.date && x.shift === e.shift && !x.ovr && visE(x));
    if (!emp.length) return '';
    const a = Math.round(sum(emp, x => x.litres) * 100) / 100, b = Math.round(Number(e.litres) * 100) / 100;
    return a === b ? '' : `<small class="by-tag chg-tag">Changed: ${a} L → ${b} L</small>`;
}
function renderEntries() {
    const q = $('#searchBox').value.trim().toLowerCase();
    const stamp = e => e.date + ' ' + String(e.time || '').padStart(5, '0') + ' ' + String(e.ts || '').padStart(15, '0');
    const rows = liveList(scopeEntries(db.entries)).slice().sort((a, b) => stamp(b).localeCompare(stamp(a)))
        .filter(e => !q || personName(e).toLowerCase().includes(q)).slice(0, 20);
    const tLbl = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); if (!m) return ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };
    const dLbl = d => { const p = parse(d); return p ? p.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : d; };
    const sLbl = { morning: '🌅 Morning', afternoon: '☀️ Afternoon', evening: '🌇 Evening' };
    $('#entriesBody').innerHTML = rows.length ? rows.map(e => `
        <tr><td>${dLbl(e.date)}${tLbl(e.time) ? `<small class="by-tag">${tLbl(e.time)}</small>` : ''}</td><td>${esc(personName(e))}${isEmp() ? (e.by === 'admin' ? '<small class="by-tag">by Admin</small>' : '') : (e.by && e.by !== 'admin' ? `<small class="by-tag">by ${esc(e.byName || e.by)}</small>` : '')}</td>
        <td class="adm-only"><span class="badge ${e.type}">${e.type === 'buy' ? 'Buy' : 'Sell'}</span></td>
        <td>${sLbl[e.shift] || e.shift || ''}</td><td>${lit(e.litres)}${entryChange(e)}</td>
        <td>${canEditEntry(e) ? `<button class="del" title="Delete entry" onclick="delEntry('${e.id}')">✕</button>` : ''}</td></tr>`).join('')
        : `<tr><td colspan="6" style="text-align:center">${q ? 'No entries match your search' : 'No entries yet'}</td></tr>`;
}

function delEntry(id) {
    const en = db.entries.find(e => e.id === id);
    if (!en) return;
    if (!canEditEntry(en)) return toast(empPast() ? 'You can only delete your own entries from the last 3 days' : 'You can only delete your own entries from today');
    if (!confirm('Delete this entry?')) return;
    db.entries = db.entries.filter(e => e.id !== id); save(); render(); toast('Entry deleted');
}

/* ---------- Menu / modal ---------- */
function toggleMenu() { $('#sidebar').classList.toggle('active'); $('#backdrop').classList.toggle('show'); }
function closeAll() { $('#sidebar').classList.remove('active'); $('#backdrop').classList.remove('show'); }
function openModal(title, html) {
    closeAll();
    $('#modalTitle').textContent = title; $('#modalBody').innerHTML = html;
    $('#modal').classList.add('show'); $('#overlay').classList.add('show');
}
function closeModal() { $('#modal').classList.remove('show'); $('#overlay').classList.remove('show'); }


const actions = {
    dashboard() { closeAll(); closeModal(); showDashboard(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
    seller() { peopleModal('seller'); },
    buyer() { peopleModal('buyer'); },
    logout() { closeAll(); logout(); }, system: openSettingsPage, payment: openPayPage, print: printModal, backup: backupModal,
    buy() { buyMilkModal(); }, sell() { openSellPage(); }, manual() { openManualPage(); },
    rate: rateModal, rates: openRatePage, ts: openTsPage, chiller: openChillerPage, delivery: openDeliveryModal
};
document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    ev.preventDefault();
    const run = actions[el.dataset.action];
    if (run) run();
});

/* ---------- Seller / Buyer ---------- */
function peopleModal(kind) {
    if (kind === 'seller') return sellerModal();
    openModal('🛒 Sellers', `
        <label>Name</label><input id="pName" placeholder="Name">
        <label>Row No. <small>(optional, position in the list)</small></label><input id="pRow" type="number" inputmode="numeric" min="1" max="1000" placeholder="e.g. 1">
        <button class="btn" onclick="addPerson()">➕ Save</button>
        <div id="buyerListBox">${buyerListHtml()}</div>`);
}
function buyerRowCheck(raw) {
    const t = String(raw).trim();
    if (!t) return { row: null };
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > 1000) return { error: 'Enter a row number between 1 and 1000' };
    return { row: n };
}
// Add a seller (buyer of milk) from the Sellers screen
function addPerson() {
    const name = $('#pName').value.trim();
    if (!name) return toast('Enter a name');
    const p = { id: uid(), name };
    const r = buyerRowCheck($('#pRow').value);
    if (r.error) return toast(r.error);
    p.rowWanted = r.row;
    const want = p.rowWanted; delete p.rowWanted; db.buyers.push(p); rowInsert('buyer', p, want);
    save(); render(); peopleModal('buyer'); toast('Saved ✔');
}
function delPerson(kind, id) {
    if (kind === 'seller') {
        const s = db.sellers.find(p => p.id === id); if (!s) return;
        if (db.entries.some(e => e.personId === id)) {
            if (!confirm(`Delete ${s.name}?\n\nHis old milk records stay in the old weeks. He is removed from ${shortDate(todayStr())} onwards (today's records stay too).`)) return;
            s.endedOn = todayStr(); delete s.excelRow;
            rowsNormalize(); save(); render(); peopleModal(kind); toast('Customer deleted. Old records are kept.');
            return;
        }
        if (!confirm('Delete this customer?')) return;
    } else if (!confirm('Delete this record?')) return;
    if (kind === 'seller') db.sellers = db.sellers.filter(p => p.id !== id); else db.buyers = db.buyers.filter(p => p.id !== id);
    rowsNormalize();
    save(); render(); peopleModal(kind);
}

/* ---------- Buy / Sell / Manual entry ---------- */
/* ---------- Rate list & TS calculator ---------- */
function rateModal() {
    const snfs = [8, 8.5, 9], fats = [3.5, 4, 4.5, 5, 5.5, 6, 7];
    openModal('📈 Rate List', `
        <p class="note"><b>TS rate: Rs. ${TS_RATE} per TS point (fixed)</b><br>Formula: Rate/L = (Fat + SNF) × ${TS_RATE}</p>
        <div class="table-wrap" style="margin-top:12px"><table><tr><th>Fat \\ SNF</th>${snfs.map(s => `<th>${s}</th>`).join('')}</tr>
        ${fats.map(f => `<tr><td><b>${f}</b></td>${snfs.map(s => `<td>${Math.round(rateFor(f, s))}</td>`).join('')}</tr>`).join('')}</table></div>`);
}

/* ---------- Reports: PDF / Excel / Print ---------- */
const rp = { type: 'buy', period: 'week', from: '', to: '', mode: 'detail' };
const RP_PERIODS = { today: 'Today', yesterday: 'Yesterday', week: 'This Week', lastweek: 'Last Week', month: 'This Month', custom: 'Custom Range' };
const RP_TYPES = { buy: 'Milk Collection (Buy)', sell: 'Milk Sales (Sell)', all: 'Both – Collection & Sales' };
const isNative = () => !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const n2 = v => (Math.round(v * 100) / 100);

function rpRange() {
    const p = rp.period;
    if (p === 'today') return getRange({ mode: 'today', offset: 0 });
    if (p === 'yesterday') return getRange({ mode: 'today', offset: -1 });
    if (p === 'month') return getRange({ mode: 'month', offset: 0 });
    if (p === 'lastweek') return getRange({ mode: 'week', offset: -1 });
    if (p === 'custom') {
        const f = rp.from || todayStr(), t = rp.to || todayStr(), lo = f <= t ? f : t, hi = f <= t ? t : f;
        return { label: `${lo} to ${hi}`, test: e => e.date >= lo && e.date <= hi };
    }
    return getRange({ mode: 'week', offset: 0 });
}

// One table model feeds the preview, PDF, Excel and Print outputs
function rpModel() {
    const r = rpRange(), all = rp.type === 'all';
    const typeName = t => (t === 'buy' ? 'Collection' : 'Sale');
    const who = rp.type === 'buy' ? 'Customer' : rp.type === 'sell' ? 'Seller' : 'Name';
    const shiftName = s => (s === 'morning' ? 'Morning' : s === 'evening' ? 'Evening' : s || '');
    const rows = liveList(db.entries).filter(e => r.test(e) && (all || e.type === rp.type))
        .sort((a, b) => a.date.localeCompare(b.date) || (a.shift === b.shift ? 0 : a.shift === 'morning' ? -1 : 1) || personName(a).localeCompare(personName(b)));
    const ts = e => saleTs(e);
    const title = rp.type === 'buy' ? 'Milk Collection Report' : rp.type === 'sell' ? 'Milk Sales Report' : 'Milk Collection & Sales Report';
    let cols, data, labelCol, typeCol = all ? 0 : -1;

    if (rp.mode === 'summary') {
        const g = new Map();
        rows.forEach(e => {
            const k = e.type + '|' + personName(e);
            if (!g.has(k)) g.set(k, { type: e.type, name: personName(e), n: 0, l: 0, t: 0, a: 0 });
            const x = g.get(k); x.n++; x.l += +e.litres || 0; x.t += ts(e); x.a += entryAmount(e);
        });
        cols = [...(all ? [{ h: 'Type', w: 10 }] : []), { h: who, w: 26 }, { h: 'Entries', w: 9, n: 0, sum: true },
            { h: 'Litres', w: 11, n: 2, sum: true }, { h: 'TS', w: 11, n: 2, sum: true }, { h: 'Amount (Rs)', w: 14, n: 2, sum: true }];
        data = [...g.values()].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
            .map(x => [...(all ? [typeName(x.type)] : []), x.name, x.n, n2(x.l), n2(x.t), n2(x.a)]);
        labelCol = all ? 1 : 0;
    } else {
        cols = [...(all ? [{ h: 'Type', w: 10 }] : []), { h: 'Date', w: 11 }, { h: who, w: 22 }, { h: 'Shift', w: 9 },
            { h: 'Litres', w: 9, n: 2, sum: true }, { h: 'Fat', w: 6, n: 1 }, { h: 'SNF', w: 6, n: 1 }, { h: 'LR', w: 6, n: 1 },
            { h: 'TS', w: 9, n: 2, sum: true }, { h: 'Rate (Rs)', w: 10, n: 2 }, { h: 'Amount (Rs)', w: 13, n: 2, sum: true }];
        data = rows.map(e => [...(all ? [typeName(e.type)] : []), e.date, personName(e), shiftName(e.shift), n2(+e.litres || 0),
            e.fat > 0 ? +e.fat : '', e.snf > 0 ? +e.snf : '', e.lr > 0 ? +e.lr : '', n2(ts(e)), n2(entryRate(e)), n2(entryAmount(e))]);
        labelCol = all ? 2 : 1;
    }
    const sumIdx = cols.map((c, i) => (c.sum ? i : -1)).filter(i => i >= 0);
    const groups = all ? [['Collection', 'Collection'], ['Sales', 'Sale']] : [['TOTAL', null]];
    const totals = groups.map(([label, tn]) => {
        const vals = {};
        sumIdx.forEach(i => { vals[i] = n2(data.reduce((a, row, ri) => a + ((!tn || row[typeCol] === tn) ? (+row[i] || 0) : 0), 0)); });
        return { label: all ? 'TOTAL ' + label.toUpperCase() : label, vals, count: data.filter(row => !tn || row[typeCol] === tn).length };
    });
    const sub = [`Period: ${r.label}`, `Layout: ${rp.mode === 'summary' ? 'Summary by ' + who.toLowerCase() : 'Detailed entries'}`,
        `Generated: ${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`];
    const fileBase = `cheema-milk-${rp.type === 'buy' ? 'collection' : rp.type === 'sell' ? 'sales' : 'collection-sales'}-${rp.mode}-${todayStr()}`;
    return { title, sub, cols, data, totals, labelCol, typeCol, fileBase, sheet: rp.type === 'buy' ? 'Collection' : rp.type === 'sell' ? 'Sales' : 'Report' };
}

const rpFmt = (v, c) => (typeof v === 'number' ? v.toLocaleString('en-US', { minimumFractionDigits: c.n || 0, maximumFractionDigits: c.n || 0 }) : v);

function printModal() {
    const m = rpModel(), has = m.data.length > 0, LIM = 60;
    const stat = (label, t) => `<div class="rp-stats">${label ? `<b>${label}</b>` : ''}
        <div><span>Entries</span><strong>${t.count}</strong></div>
        ${m.cols.map((c, i) => (c.sum && c.h !== 'Entries' ? `<div><span>${esc(c.h.replace(' (Rs)', ''))}</span><strong>${rpFmt(t.vals[i], c)}</strong></div>` : '')).join('')}</div>`;
    openModal('📄 Reports – PDF / Excel / Print', `
        <div class="rp-form">
            <label>Report</label>
            <select onchange="rpSet('type',this.value)">${Object.entries(RP_TYPES).map(([k, v]) => `<option value="${k}" ${rp.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
            <label>Period</label>
            <select onchange="rpSet('period',this.value)">${Object.entries(RP_PERIODS).map(([k, v]) => `<option value="${k}" ${rp.period === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
            ${rp.period === 'custom' ? `<div class="rp-dates">
                <div><label>From</label><input type="date" value="${rp.from || todayStr()}" onchange="rpSet('from',this.value)"></div>
                <div><label>To</label><input type="date" value="${rp.to || todayStr()}" onchange="rpSet('to',this.value)"></div></div>` : ''}
            <label>Layout</label>
            <select onchange="rpSet('mode',this.value)">
                <option value="detail" ${rp.mode === 'detail' ? 'selected' : ''}>Detailed – every entry</option>
                <option value="summary" ${rp.mode === 'summary' ? 'selected' : ''}>Summary – one line per ${rp.type === 'sell' ? 'seller' : 'customer'}</option></select>
        </div>
        <p class="note">${esc(m.sub[0])}</p>
        ${m.totals.map(t => stat(rp.type === 'all' ? t.label.replace('TOTAL ', '') : '', t)).join('')}
        <div class="table-wrap"><table><tr>${m.cols.map(c => `<th>${esc(c.h)}</th>`).join('')}</tr>
        ${m.data.slice(0, LIM).map(r => `<tr>${r.map((v, i) => `<td>${esc(String(rpFmt(v, m.cols[i])))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${m.cols.length}">No entries in this period</td></tr>`}</table></div>
        ${m.data.length > LIM ? `<p class="note">Showing the first ${LIM} of ${m.data.length} rows. PDF, Excel and Print include all rows.</p>` : ''}
        <div class="rp-btns">
            <button class="btn" ${has ? '' : 'disabled'} onclick="rpPdf()">📄 Download PDF</button>
            <button class="btn green" ${has ? '' : 'disabled'} onclick="rpExcel()">📊 Download Excel (.xlsx)</button>
            ${isNative() ? '' : `<button class="btn" ${has ? '' : 'disabled'} onclick="rpPrint()">🖨️ Print</button>`}
        </div>`);
}
function rpSet(k, v) { rp[k] = v; printModal(); }

/* ---------- Print ---------- */
function rpPrint() {
    const m = rpModel();
    let el = document.getElementById('printArea');
    if (!el) { el = document.createElement('div'); el.id = 'printArea'; document.body.appendChild(el); }
    const numCls = i => (m.cols[i].n !== undefined ? ' class="num"' : '');
    el.innerHTML = `<div class="pa-head"><h1>🥛 Cheema Milk Collection</h1><h2>${esc(m.title)}</h2>${m.sub.map(s => `<p>${esc(s)}</p>`).join('')}</div>
        <table><thead><tr>${m.cols.map((c, i) => `<th${numCls(i)}>${esc(c.h)}</th>`).join('')}</tr></thead>
        <tbody>${m.data.map(r => `<tr>${r.map((v, i) => `<td${numCls(i)}>${esc(String(rpFmt(v, m.cols[i])))}</td>`).join('')}</tr>`).join('')}
        ${m.totals.map(t => `<tr class="tot">${m.cols.map((c, i) => `<td${numCls(i)}>${i === m.labelCol ? esc(t.label) : (t.vals[i] !== undefined ? rpFmt(t.vals[i], c) : '')}</td>`).join('')}</tr>`).join('')}</tbody></table>
        <div class="pa-sign"><span>Prepared by: ____________</span><span>Checked by: ____________</span></div>`;
    document.body.classList.add('printing-report');
    const done = () => { document.body.classList.remove('printing-report'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => { window.print(); setTimeout(done, 4000); }, 80);
}

/* ---------- Excel (.xlsx) ---------- */
const CRC_T = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipStore(files) {
    const enc = new TextEncoder(), u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
    const out = [], cen = []; let off = 0;
    files.forEach(f => {
        const nm = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data), sz = data.length;
        const lh = [0x50, 0x4b, 3, 4, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0)];
        out.push(Uint8Array.from(lh), nm, data);
        cen.push(Uint8Array.from([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz),
            ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
        off += lh.length + nm.length + sz;
    });
    const cs = cen.reduce((a, b) => a + b.length, 0);
    const end = Uint8Array.from([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cs), ...u32(off), ...u16(0)]);
    const parts = [...out, ...cen, end], res = new Uint8Array(parts.reduce((a, b) => a + b.length, 0));
    let p = 0; parts.forEach(b => { res.set(b, p); p += b.length; });
    return res;
}
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colLetter = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };

function buildXlsx(m) {
    const nc = m.cols.length, rowsXml = [];
    let r = 1;
    const txt = (ref, v, s) => `<c r="${ref}" t="inlineStr" s="${s}"><is><t>${xmlEsc(v)}</t></is></c>`;
    const numStyle = (c, tot) => (c.n === 2 ? (tot ? 8 : 3) : c.n === 1 ? 5 : (tot ? 9 : 4));
    rowsXml.push(`<row r="${r}" ht="24" customHeight="1">${txt('A' + r, '🥛 Cheema Milk Collection – ' + m.title, 6)}</row>`); r++;
    m.sub.forEach(s => { rowsXml.push(`<row r="${r}">${txt('A' + r, s, 0)}</row>`); r++; });
    r++;
    const headRow = r;
    rowsXml.push(`<row r="${r}" ht="20" customHeight="1">${m.cols.map((c, i) => txt(colLetter(i) + r, c.h, 1)).join('')}</row>`); r++;
    const first = r;
    m.data.forEach(row => {
        rowsXml.push(`<row r="${r}">${row.map((v, i) => {
            const ref = colLetter(i) + r, c = m.cols[i];
            if (typeof v === 'number') return `<c r="${ref}" s="${numStyle(c, false)}"><v>${v}</v></c>`;
            return v === '' ? `<c r="${ref}" s="2"/>` : txt(ref, v, 2);
        }).join('')}</row>`); r++;
    });
    const last = r - 1; r++;
    m.totals.forEach(t => {
        rowsXml.push(`<row r="${r}" ht="20" customHeight="1">${m.cols.map((c, i) => {
            const ref = colLetter(i) + r;
            if (i === m.labelCol) return txt(ref, t.label, 7);
            if (t.vals[i] !== undefined) {
                const f = m.totals.length === 1 && last >= first ? `<f>SUM(${colLetter(i)}${first}:${colLetter(i)}${last})</f>` : '';
                return `<c r="${ref}" s="${numStyle(c, true)}">${f}<v>${t.vals[i]}</v></c>`;
            }
            return `<c r="${ref}" s="7"/>`;
        }).join('')}</row>`); r++;
    });
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${m.cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.w + 3}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rowsXml.join('')}</sheetData><mergeCells count="1"><mergeCell ref="A1:${colLetter(nc - 1)}1"/></mergeCells>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`;
    const border = '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>';
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF075B38"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF075B38"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F5E9"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${border}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="10">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="4" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="3" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs></styleSheet>`;
    return zipStore([
        { name: '[Content_Types].xml', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
        { name: '_rels/.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
        { name: 'xl/workbook.xml', text: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEsc(m.sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
        { name: 'xl/_rels/workbook.xml.rels', text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
        { name: 'xl/styles.xml', text: styles },
        { name: 'xl/worksheets/sheet1.xml', text: sheet }
    ]);
}
function rpExcel() {
    const m = rpModel(); if (!m.data.length) return toast('No entries to export');
    download(m.fileBase + '.xlsx', buildXlsx(m), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Excel file ready');
}

/* ---------- PDF (A4 landscape) ---------- */
function buildPdf(m) {
    const W = 842, H = 595, M = 34, RH = 15, usable = W - 2 * M;
    const tot = m.cols.reduce((a, c) => a + c.w, 0), cw = m.cols.map(c => c.w / tot * usable);
    const esc1 = s => String(s).replace(/[^\x20-\x7E\xA0-\xFF]/g, '?').replace(/([\\()])/g, '\\$1');
    const wch = ch => (/[0-9]/.test(ch) ? .556 : /[.,: ]/.test(ch) ? .278 : /[A-Z]/.test(ch) ? .667 : /[ilj|']/.test(ch) ? .24 : .5);
    const tw = (s, z) => [...String(s)].reduce((a, ch) => a + wch(ch), 0) * z;
    const fit = (s, w, z) => { s = String(s); if (tw(s, z) <= w) return s; while (s.length > 1 && tw(s + '..', z) > w) s = s.slice(0, -1); return s + '..'; };
    const items = m.data.map(r => ({ r })).concat([{ gap: true }], m.totals.map(t => ({ t })));
    const bottom = M + 24, pages = [];
    let cur = null, y;
    const newPage = first => { cur = []; pages.push(cur); y = H - M - (first ? 70 : 0) - RH; };
    newPage(true);
    items.forEach(it => { if (y - RH - RH < bottom && !it.gap) newPage(false); if (it.gap) { y -= 6; return; } cur.push({ it, y: y - RH }); y -= RH; });
    const green = '0.027 0.357 0.220';
    const pageStream = (p, idx) => {
        const s = [];
        const text = (x, yy, str, z, bold, col) => s.push(`BT ${col || '0 g'} /F${bold ? 2 : 1} ${z} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${esc1(str)}) Tj ET`);
        if (idx === 0) {
            text(M, H - M - 14, 'Cheema Milk Collection', 18, true, green + ' rg');
            text(M, H - M - 33, m.title, 12, true);
            m.sub.forEach((l, i) => text(M, H - M - 46 - i * 10, l, 8.5, false, '0.35 g'));
        }
        const hy = (idx === 0 ? H - M - 70 : H - M) - RH;
        s.push(`${green} rg ${M} ${hy} ${usable} ${RH} re f`);
        let x = M;
        m.cols.forEach((c, i) => { const t = fit(c.h, cw[i] - 6, 8.5); text(c.n !== undefined ? x + cw[i] - 3 - tw(t, 8.5) : x + 3, hy + 4.5, t, 8.5, true, '1 g'); x += cw[i]; });
        p.forEach(({ it, y: yy }, k) => {
            if (it.t) s.push(`0.91 0.96 0.91 rg ${M} ${yy} ${usable} ${RH} re f`);
            else if (k % 2) s.push(`0.965 0.975 0.97 rg ${M} ${yy} ${usable} ${RH} re f`);
            s.push(`0.8 G 0.4 w ${M} ${yy} m ${M + usable} ${yy} l S`);
            let xx = M;
            m.cols.forEach((c, i) => {
                let v = it.t ? (i === m.labelCol ? it.t.label : it.t.vals[i] !== undefined ? rpFmt(it.t.vals[i], c) : '') : rpFmt(it.r[i], c);
                v = fit(v, cw[i] - 6, 8.5);
                text(c.n !== undefined ? xx + cw[i] - 3 - tw(v, 8.5) : xx + 3, yy + 4.5, v, 8.5, !!it.t);
                xx += cw[i];
            });
        });
        text(M, M - 4, 'Cheema Milk Collection', 7.5, false, '0.5 g');
        const pg = `Page ${idx + 1} of ${pages.length}`; text(W - M - tw(pg, 7.5), M - 4, pg, 7.5, false, '0.5 g');
        return s.join('\n');
    };
    const objs = [];
    objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    const kids = [];
    pages.forEach((p, i) => {
        const st = pageStream(p, i), cid = 5 + i * 2, pid = 6 + i * 2;
        objs[cid] = `<< /Length ${st.length} >>\nstream\n${st}\nendstream`;
        objs[pid] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`;
        kids.push(pid + ' 0 R');
    });
    objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
    let out = '%PDF-1.4\n'; const off = [];
    for (let i = 1; i < objs.length; i++) { off[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
    const xr = out.length;
    out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
        `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`;
    return Uint8Array.from(out, c => c.charCodeAt(0) & 255);
}
function rpPdf() {
    const m = rpModel(); if (!m.data.length) return toast('No entries to export');
    download(m.fileBase + '.pdf', buildPdf(m), 'application/pdf');
    toast('PDF ready');
}

// Saves a file: Share sheet in the Android app, normal download in a browser. `data` is text or bytes.
async function download(name, data, type) {
    try {
        const cap = window.Capacitor, P = cap && cap.Plugins;
        if (isNative() && P && P.Filesystem && P.Share) {
            let opt = { path: name, directory: 'CACHE' };
            if (typeof data === 'string') { opt.data = data; opt.encoding = 'utf8'; }
            else { let b = ''; for (let i = 0; i < data.length; i += 8192) b += String.fromCharCode.apply(null, data.subarray(i, i + 8192)); opt.data = btoa(b); }
            const r = await P.Filesystem.writeFile(opt);
            await P.Share.share({ title: name, url: r.uri, dialogTitle: 'Save or send file' });
            return;
        }
    } catch (e) { if (e && /cancel/i.test(String(e.message || e))) return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- Backup ---------- */
function backupModal() {
    if (isEmp()) return toast('This option is available to the Admin only');
    openModal('💾 Backup', `
        <button class="btn" onclick="exportBackup()">⬇️ Backup (save / share file)</button>
        <label style="margin-top:18px">Backup Restore</label>
        <input type="file" id="restoreFile" accept=".json" onchange="restoreBackup(this)">
        <p class="note">Restoring replaces all current data.</p>`);
}
function exportBackup() { if (isEmp()) return; download(`cheema-milk-backup-${todayStr()}.json`, JSON.stringify(db), 'application/json'); toast('Backup ready'); }
function restoreBackup(inp) {
    if (isEmp()) return;
    const f = inp.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
        try {
            const d = JSON.parse(rd.result);
            if (!d.entries || !d.sellers) throw 0;
            if (confirm('Replace the current data? This also changes the online data.')) { db = cleanDb(d); save(); render(); closeModal(); toast('Restored ✔'); }
        } catch (e) { toast('Invalid backup file'); }
    };
    rd.readAsText(f);
}

/* ---------- Settings page ---------- */
const stOpen = { general: true, perm: true, sec: true, sync: true, about: false };   // which sections are open
function openSettingsPage() {
    closeAll(); closeModal(); showPage('settingsPage'); renderSettings(); window.scrollTo(0, 0);
}
function stToggle(k, el) { stOpen[k] = el.open; }
function stRow(icon, title, desc, ctl, click) {
    return `<div class="st-row${click ? ' tap' : ''}"${click ? ` onclick="${click}"` : ''}><i class="st-ic">${icon}</i><div class="st-tx"><b>${title}</b><small>${desc || ''}</small></div><div class="st-ct">${ctl || ''}</div></div>`;
}
const stSwitch = (id, on, fn, label) => `<button class="sys-switch" id="${id}" role="switch" aria-checked="${on}" aria-label="${label}" onclick="event.stopPropagation();${fn}"><i></i></button>`;
function stSec(k, icon, title, sub, body) {
    return `<details class="st-sec" ${stOpen[k] ? 'open' : ''} ontoggle="stToggle('${k}', this)"><summary><i class="st-ic">${icon}</i><div><b>${title}</b><small>${sub}</small></div><span class="st-chev">⌃</span></summary><div class="st-body">${body}</div></details>`;
}
function clockInfo() {
    const now = new Date(), off = CLK.off, ok = CLK.ok;
    const t = now.toLocaleString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
    const sk = Math.abs(off), skew = sk < 90e3 ? '' : sk < 3600e3 ? `${Math.round(sk / 60e3)} minutes` : sk < 86400e3 ? `${Math.round(sk / 3600e3)} hours` : `${Math.round(sk / 86400e3)} days`;
    const dir = off > 0 ? 'behind' : 'ahead';
    return { t, ok, warn: ok && skew ? `⚠ This phone's clock is ${skew} ${dir}. The app ignores it and uses the internet date.` : '', text: ok ? (navigator.onLine ? '✔ Date and time come from the internet' : '✔ Offline: using the last internet time (still correct)') : '⚠ Could not reach the internet clock. Using the phone clock for now.' };
}
function renderSettings() {
    const el = $('#settingsPage'); if (!el) return;
    const admin = !session || session.role === 'admin', s = cloud.status(), n = cloud.sync.outbox.length, f = cloud.sync.failed.length;
    const ck = clockInfo(), last = cloud.sync.lastOk ? new Date(cloud.sync.lastOk).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : 'Never';
    const chev = '<span class="st-go">›</span>';
    const general = stRow('🌙', 'Dark Mode', 'Switch between light and dark theme', stSwitch('darkSwitch', !!db.dark, 'toggleDark()', 'Dark mode'))
        + stRow('🕒', 'Date &amp; Time', `${esc(ck.t)}<br><span class="${ck.ok ? 'st-good' : 'st-bad'}">${ck.text}</span>${ck.warn ? `<br><span class="st-bad">${esc(ck.warn)}</span>` : ''}`, '<button class="st-btn" onclick="event.stopPropagation();stClock(this)">🔄 Sync clock</button>');
    const perm = stRow('✏️', 'Edit old entries', 'ON: employees can correct their own entries of the last 3 days.<br>OFF (safer): today only.', stSwitch('pastSwitch', empPastAll(), 'togglePast()', 'Employees can edit old entries'))
        + `<p class="st-note">Employees can always add and edit their own entries for today, only for their own shift and customers.</p>`;
    const sec = stRow('🔑', 'Change Password', 'Update your login password', chev, 'changePwModal()')
        + stRow('👆', 'Fingerprint / Face unlock', '<span id="bioDesc">Checking…</span>', stSwitch('bioSwitch', !!bioCfg(), 'toggleBio()', 'Fingerprint or face unlock'))
        + stRow('⏱️', 'Automatic sign-out', 'You are signed out 24 hours after signing in.', '')
        + stRow('🚪', 'Logout', 'Sign out on this phone', chev, 'logout()');
    const syncBody = `<div class="st-stats"><div><small>Connection</small><b class="${s.kind === 'ok' ? 'st-good' : s.kind === 'err' ? 'st-bad' : ''}">${esc(s.kind === 'ok' ? 'Connected' : s.kind === 'busy' ? 'Syncing…' : s.kind === 'off' ? 'Offline' : 'Problem')}</b></div><div><small>Last Successful Sync</small><b>${esc(last)}</b></div><div><small>Pending Uploads</small><b>${n}</b></div><div class="${f ? 'st-badbox' : ''}"><small>Failed Syncs</small><b>${f}</b></div></div>
        <div class="st-btns"><button class="sy-btn" onclick="stSync(this)">🔄 Sync Now</button><button class="st-btn wide" onclick="syncModal()">📋 Sync details</button></div>`;
    const abLast = (() => { try { const l = JSON.parse(localStorage.getItem(AB_KEY)); return l && l.date ? `Last backup: ${esc(l.date)}` : 'No backup made yet'; } catch (e) { return ''; } })();
    const abRow = admin && !isNative() ? stRow('💾', 'Daily backup on this computer', `ON: once a day, when you open the site here, a backup file is saved to Downloads. Works only in this browser.<br><span class="st-note" style="margin:0">${abLast}</span>`, stSwitch('abSwitch', abOn(), 'toggleAutoBackup()', 'Daily backup on this computer')) : '';
    const about = `<div class="st-about"><div><small>App Name</small><b>Cheema Milk Collection</b></div><div><small>Version</small><b>${APP_VERSION}</b></div><div><small>Last Update</small><b>${APP_DATE}</b></div><div><small>Logged in as</small><b>${esc(admin ? 'Admin' : (session && session.name) || cloud.username() || '—')}</b></div></div>
        ${admin ? `<p class="st-note">Entries: ${db.entries.length} · Customers: ${db.sellers.length} · Sellers: ${db.buyers.length}</p>` : ''}`;
    el.innerHTML = `<div class="sm-top"><button type="button" class="sm-back" onclick="showDashboard()">← Back</button><div><h2>⚙️ Settings</h2><p class="st-sub">Manage your milk collection app</p></div></div>`
        + stSec('general', '⚙️', 'General Settings', 'Theme, date and time', general)
        + (admin ? stSec('perm', '👥', 'Employee Permissions', 'Manage what employees can do', perm) : '')
        + stSec('sec', '🛡️', 'Security', 'Keep your application secure', sec)
        + stSec('sync', '🔄', 'Sync &amp; Database', 'Online connection and uploads', syncBody + abRow)
        + stSec('about', 'ℹ️', 'About Application', 'Application information', about)
        + (admin ? `<div class="st-danger"><div><b>⚠ Danger Zone</b><small>These actions cannot be undone. Please be careful.</small></div><button class="st-btn red" onclick="clearAll()">🗑️ Delete All Data</button></div>` : '');
    bioSettingsInfo();
}
async function stClock(btn) { btn.disabled = true; btn.textContent = 'Checking…'; const ok = await cloud.clockSync(); renderSettings(); toast(ok ? 'Clock synced with the internet' : 'Could not reach the internet clock'); }
async function stSync(btn) { btn.disabled = true; btn.textContent = 'Syncing…'; try { await cloud.syncNow(); } finally { renderSettings(); } }
window.addEventListener('cheema-clock', () => { if (typeof session !== 'undefined' && session && !$('#dashPage').hidden) render(); });
// Admin switch (System): lets ALL employees edit their own entries of the last 3 days. Stored on each employee's profile, so every phone gets it.
const empPastAll = () => { const l = db.employees || []; return l.length > 0 && l.every(e => e.editPast); };
let pastBusy = false;
async function togglePast() {
    if (pastBusy) return;
    if (!navigator.onLine) return toast('Internet is needed to change this option');
    const to = !empPastAll();
    pastBusy = true;
    try {
        await cloud.emp.setEditPast(to);
        const b = $('#pastSwitch'); if (b) b.setAttribute('aria-checked', empPastAll());
        toast(to ? 'ON: employees can edit the last 3 days' : 'OFF: employees can edit today only');
    } catch (err) {
        toast(err.message || 'Could not change the option');
    } finally { pastBusy = false; }
}
function applyDark() { document.body.classList.toggle('dark', !!db.dark); }
function toggleDark() {
    db.dark = !db.dark; save(); applyDark();
    const b = $('#darkSwitch'); if (b) b.setAttribute('aria-checked', !!db.dark);
}
async function clearAll() {
    if (isEmp()) return toast('This option is available to the Admin only');
    const go = await cloud.ask({ title: 'Delete all data?', text: 'This deletes all customers, sellers and entries from this phone AND the online database. Login accounts are kept. This cannot be undone.', ok: 'Continue', cancel: 'Cancel' });
    if (!go) return;
    const pw = await cloud.ask({ title: 'Confirm with your password', text: 'Enter your admin password to delete all data.', ok: 'Delete everything', cancel: 'Cancel', input: true, placeholder: 'Admin password', minLen: 1 });
    if (!pw) return;
    const r = await cloud.checkPassword(pw);
    if (r.error === 'network') return toast('Internet is needed to confirm the password');
    if (r.error) return toast('Wrong password. Nothing was deleted.');
    cloud.allowMass = true; db = { ...db, sellers: [], buyers: [], entries: [], rates: [], advances: [], settled: {}, deliveries: [] }; save(); cloud.allowMass = false; render(); closeModal(); toast('All data deleted');
}

/* ---------- Add New Seller form ---------- */
const SHIFTS = {
    both: 'Both (Morning + Evening)',
    morning: 'Morning',
    evening: 'Evening',
    afternoon: 'Afternoon only',
    all: 'Morning + Evening + Afternoon'
};

function sellerModal() {
    openModal('👤 Add New Customer', `
        <div class="form-hero"><span>🧑‍🌾</span><div><b>Register a New Customer</b><p>Farmer details and milk shift</p></div></div>
        <form id="sellerForm" class="seller-form" onsubmit="return addSeller(event)" novalidate>
            <div class="field">
                <label for="sName">Customer Name <i>*</i></label>
                <input id="sName" placeholder="Farmer's name" autocomplete="off" oninput="clearErr('sName')">
                <small class="err" id="eName"></small>
            </div>
            <div class="field">
                <label for="sShift">Milk Collection Shift <i>*</i></label>
                <select id="sShift" onchange="clearErr('sShift')">
                    <option value="">-- Select shift --</option>
                    ${Object.entries(SHIFTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
                </select>
                <small class="err" id="eShift"></small>
            </div>
            <div class="field">
                <label for="sType">Payment Type <i>*</i></label>
                <select id="sType" onchange="clearErr('sType')">
                    <option value="normal">Normal — litres × rate</option>
                    <option value="ts">TS — Fat + LR, amount = TS × rate</option>
                </select>
                <small class="note">Milk for TS customers is added from Buy Milk together with Fat and LR.</small>
                <small class="err" id="eType"></small>
            </div>
            <div class="field">
                <label for="sXlRow">Row No. <small>(optional, position in the list)</small></label>
                <input id="sXlRow" type="number" inputmode="numeric" min="1" max="1000" placeholder="e.g. 30" autocomplete="off" oninput="clearErr('sXlRow')">
                <small class="err" id="eXlRow"></small>
            </div>
            <button type="submit" class="btn">➕ Add Customer</button>
        </form>
        <div id="sellerListBox">${sellerListHtml()}</div>`);
}

// Row numbers decide the order of customers (Normal and TS lists) and sellers in the Weekly Sheet.
// Every list is always numbered 1..n, so a customer's Row No. is simply his position in his list.
function xlRowCheck(raw) {
    const t = String(raw).trim();
    if (!t) return { row: null };
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > 1000) return { error: 'Enter a row number between 1 and 1000' };
    return { row: n };
}
const rowOrder = (a, b) => (Number(a.excelRow) || 1e9) - (Number(b.excelRow) || 1e9);
const rowGroup = grp => (grp === 'buyer' ? db.buyers.slice() : liveSellers().filter(x => (x.type === 'ts') === (grp === 'ts'))).sort(rowOrder);
function rowsNormalize() {
    let changed = false;
    ['normal', 'ts', 'buyer'].forEach(g => rowGroup(g).forEach((x, i) => { if (Number(x.excelRow) !== i + 1) { x.excelRow = i + 1; changed = true; } }));
    if (changed) save();
}
// put a new item (already in db) at position `pos` of its list, or at the end
function rowInsert(grp, item, pos) {
    const list = rowGroup(grp).filter(x => x !== item);
    list.splice(pos >= 1 ? Math.min(pos, list.length + 1) - 1 : list.length, 0, item);
    list.forEach((x, i) => { x.excelRow = i + 1; });
}
// typing a number in the Row No. box moves the item to that position; the others shift up or down
function moveRowTo(grp, id, input) {
    const list = rowGroup(grp), i = list.findIndex(x => x.id === id); if (i < 0) return;
    const n = parseInt(input.value, 10);
    if (!(n >= 1)) { input.value = i + 1; return toast('Enter a row number between 1 and ' + list.length); }
    const to = Math.min(n, list.length);
    if (to === i + 1) { input.value = i + 1; return; }
    const [it] = list.splice(i, 1); list.splice(to - 1, 0, it);
    list.forEach((x, k) => { x.excelRow = k + 1; });
    save(); refreshRowLists(); toast(`Moved to row ${to} ✔`);
}
function refreshRowLists() {
    const sb = $('#sellerListBox'), bb = $('#buyerListBox');
    if (sb) sb.innerHTML = sellerListHtml();
    if (bb) bb.innerHTML = buyerListHtml();
}
const dragCell = name => `<td class="dg-cell"><span class="dg-h" title="Hold and drag to change the order" aria-label="Drag to reorder ${esc(name)}" onpointerdown="sellerDragStart(event)">☰</span></td>`;
const rowBox = (grp, p) => `<td><input class="xl-row" type="number" inputmode="numeric" min="1" max="1000" value="${p.excelRow || ''}" aria-label="Row number for ${esc(p.name)}" onchange="moveRowTo('${grp}','${p.id}', this)"></td>`;
// Edit the name of a customer / seller that is already saved
function renameModal(kind, id) {
    const p = (kind === 'seller' ? db.sellers : db.buyers).find(x => x.id === id); if (!p) return;
    const back = kind === 'seller' ? 'sellerModal()' : "peopleModal('buyer')";
    const full = kind === 'seller';
    openModal(full ? '✏️ Edit Customer' : '✏️ Edit Seller', `
        <form onsubmit="return renamePerson(event,'${kind}','${id}')" novalidate>
            <div class="field"><label for="rnName">${full ? 'Customer' : 'Seller'} Name <i>*</i></label>
                <input id="rnName" value="${esc(p.name)}" autocomplete="off" oninput="$('#eRnName').textContent=''"><small class="err" id="eRnName"></small></div>
            ${full ? `
            <div class="field"><label for="rnShift">Milk Collection Shift <i>*</i></label>
                <select id="rnShift">${Object.entries(SHIFTS).map(([k, v]) => `<option value="${k}"${(p.shift || 'both') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
            <div class="field"><label for="rnType">Payment Type <i>*</i></label>
                <select id="rnType" onchange="$('#eRnType').textContent=''">
                    <option value="normal"${p.type === 'ts' ? '' : ' selected'}>Normal — litres × rate</option>
                    <option value="ts"${p.type === 'ts' ? ' selected' : ''}>TS — Fat + LR, amount = TS × rate</option>
                </select><small class="err" id="eRnType"></small></div>
            <div class="field"><label for="rnRow">Row No. <small>(position in the list)</small></label>
                <input id="rnRow" type="number" inputmode="numeric" min="1" max="1000" value="${p.excelRow || ''}" autocomplete="off" oninput="$('#eRnRow').textContent=''"><small class="err" id="eRnRow"></small></div>` : ''}
            <div class="sm-actions"><button type="button" class="btn ghost" onclick="${back}">Cancel</button><button type="submit" class="btn green">💾 Save</button></div>
        </form>`);
    const i = $('#rnName'); if (i) { i.focus(); i.select(); }
}
function renamePerson(ev, kind, id) {
    ev.preventDefault();
    const p = (kind === 'seller' ? db.sellers : db.buyers).find(x => x.id === id); if (!p) return false;
    const name = $('#rnName').value.trim().replace(/\s+/g, ' ');
    if (name.length < 2) { $('#eRnName').textContent = 'Name is required'; return false; }
    let changed = name !== p.name;
    if (kind === 'seller') {
        const shift = $('#rnShift').value, type = $('#rnType').value === 'ts' ? 'ts' : 'normal';
        const xl = xlRowCheck($('#rnRow').value);
        if (xl.error) { $('#eRnRow').textContent = xl.error; return false; }
        const oldType = p.type === 'ts' ? 'ts' : 'normal';
        if (type !== oldType && type === 'ts') {
            const own = db.entries.filter(e => e.type === 'buy' && e.personId === id).length;
            if (own) { $('#eRnType').textContent = 'Cannot switch to TS: this customer already has ' + own + ' milk ' + (own === 1 ? 'entry' : 'entries') + '.'; return false; }
        }
        if (shift !== (p.shift || 'both')) { p.shift = shift; changed = true; }
        if (type !== oldType) { p.type = type; delete p.excelRow; rowInsert(type, p, xl.row); changed = true; }
        else if (xl.row && xl.row !== Number(p.excelRow)) { rowInsert(type, p, xl.row); changed = true; }
        p.name = name;
        rowsNormalize();
    } else p.name = name;
    if (changed) { save(); render(); toast('Saved ✔'); }
    if (kind === 'seller') sellerModal(); else peopleModal('buyer');
    return false;
}
function sellerListHtml() {
    rowsNormalize();
    const table = (grp, list, none) => `<div class="table-wrap"><table>
        <thead><tr><th></th><th>Name</th><th>Shift</th><th>Type</th><th>Row No.</th><th></th></tr></thead><tbody data-grp="${grp}">
        ${list.map(s => `<tr data-sid="${s.id}">${dragCell(s.name)}<td>${esc(s.name)}</td><td>${esc(SHIFTS[s.shift] || '-')}</td>
            <td><button type="button" class="badge ${s.type === 'ts' ? 'sell' : 'buy'}" style="border:0;cursor:pointer" title="Click to change the payment type" onclick="setSellerType('${s.id}','${s.type === 'ts' ? 'normal' : 'ts'}')">${s.type === 'ts' ? 'TS' : 'Normal'}</button></td>
            ${rowBox(grp, s)}
            <td class="act-cell"><button class="ed" title="Edit customer" onclick="renameModal('seller','${s.id}')">✏️</button><button class="del" onclick="delPerson('seller','${s.id}')">✕</button></td></tr>`).join('') || `<tr><td colspan="6">${none}</td></tr>`}
        </tbody></table></div>`;
    const normal = rowGroup('normal'), ts = rowGroup('ts');
    return `<h4 class="list-title">Saved Customers (${liveSellers().length})</h4>
        <h5 class="list-sub">Normal Customers (${normal.length})</h5>${table('normal', normal, 'No customers yet')}
        <h5 class="list-sub">TS Customers (${ts.length})</h5>${table('ts', ts, 'No TS customers')}`;
}
function buyerListHtml() {
    rowsNormalize();
    const list = rowGroup('buyer');
    return `<h4 class="list-title">Saved Sellers (${list.length})</h4><div class="table-wrap"><table>
        <thead><tr><th></th><th>Name</th><th>Row No.</th><th></th></tr></thead><tbody data-grp="buyer">
        ${list.map(p => `<tr data-sid="${p.id}">${dragCell(p.name)}<td>${esc(p.name)}</td>${rowBox('buyer', p)}<td class="act-cell"><button class="ed" title="Edit name" onclick="renameModal('buyer','${p.id}')">✏️</button><button class="del" onclick="delPerson('buyer','${p.id}')">✕</button></td></tr>`).join('') || '<tr><td colspan="4">No sellers yet</td></tr>'}
        </tbody></table></div>`;
}


// Drag & drop order: hold the ☰ handle, move up or down and release. The row follows the finger; the list is
// re-ordered and renumbered only when you let go (moving rows while dragging would cancel the touch).
function sellerDragStart(ev) {
    if (isEmp() || (ev.button !== undefined && ev.button > 0)) return;
    ev.preventDefault();
    const handle = ev.currentTarget, row = handle.closest('tr'), body = row.parentNode;
    let scroller = body;
    while (scroller && scroller !== document.body) {
        const o = getComputedStyle(scroller).overflowY;
        if ((o === 'auto' || o === 'scroll') && scroller.scrollHeight > scroller.clientHeight) break;
        scroller = scroller.parentElement;
    }
    if (!scroller || scroller === document.body) scroller = null;
    const scrolled = () => (scroller ? scroller.scrollTop : window.scrollY);
    const startY = ev.clientY, scroll0 = scrolled();
    let y = startY, drop = null, before = true;
    row.classList.add('dragging');
    const marks = () => body.querySelectorAll('.dg-before,.dg-after').forEach(r => r.classList.remove('dg-before', 'dg-after'));
    const place = () => {
        row.style.transform = `translateY(${y - startY + (scrolled() - scroll0)}px)`;
        marks(); drop = null;
        const list = [...body.querySelectorAll('tr[data-sid]')].filter(r => r !== row);
        if (!list.length) return;
        for (const r of list) { const b = r.getBoundingClientRect(); if (y < b.top + b.height / 2) { drop = r; before = true; break; } }
        if (!drop) { drop = list[list.length - 1]; before = false; }
        drop.classList.add(before ? 'dg-before' : 'dg-after');
    };
    const tick = setInterval(() => {
        const r = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
        if (y < r.top + 60) (scroller || window).scrollBy(0, -12);
        else if (y > r.bottom - 60) (scroller || window).scrollBy(0, 12);
        place();
    }, 30);
    const move = e => { y = e.clientY; if (e.cancelable) e.preventDefault(); place(); };
    const end = () => {
        clearInterval(tick);
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', end);
        document.removeEventListener('pointercancel', end);
        marks(); row.classList.remove('dragging'); row.style.transform = '';
        if (drop && drop.parentNode === body) body.insertBefore(row, before ? drop : drop.nextSibling);
        sellerApplyOrder(body);
    };
    document.addEventListener('pointermove', move, { passive: false });
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
    place();
}

// After a drop: the list is renumbered 1..n in the new order (the others move up or down)
function sellerApplyOrder(body) {
    const pool = body.dataset.grp === 'buyer' ? db.buyers : db.sellers;
    let changed = false;
    [...body.querySelectorAll('tr[data-sid]')].forEach((r, i) => {
        const x = pool.find(p => p.id === r.dataset.sid), inp = r.querySelector('.xl-row');
        if (x && Number(x.excelRow) !== i + 1) { x.excelRow = i + 1; changed = true; }
        if (inp) inp.value = i + 1;
    });
    if (changed) { save(); toast('Order saved ✔'); }
}

// Switch a saved customer between Normal (litres × rate) and TS (Fat + LR, TS × rate)
function setSellerType(id, type) {
    const s = db.sellers.find(x => x.id === id); if (!s) return;
    const to = type === 'ts' ? 'ts' : 'normal';
    if ((s.type === 'ts' ? 'ts' : 'normal') === to) return;
    if (to === 'ts') {
        const own = db.entries.filter(e => e.type === 'buy' && e.personId === id);
        if (own.length) {
            return toast('This customer cannot be switched to TS because it already has ' + own.length + ' milk ' + (own.length === 1 ? 'entry' : 'entries') + '. Delete those entries first.');
        }
    }
    s.type = to; delete s.excelRow; rowsNormalize();
    save(); render(); sellerModal();
    toast(`${s.name} is now ${to === 'ts' ? 'TS' : 'Normal'}`);
}

function clearErr(id) {
    const el = $('#' + id); if (el) el.classList.remove('invalid');
    const err = $('#e' + id.slice(1)); if (err) err.textContent = '';
}
function setErr(id, msg) {
    $('#' + id).classList.add('invalid');
    $('#e' + id.slice(1)).textContent = msg;
}
function addSeller(ev) {
    ev.preventDefault();
    const name = $('#sName').value.trim().replace(/\s+/g, ' ');
    const shift = $('#sShift').value;
    const type = $('#sType').value === 'ts' ? 'ts' : 'normal';
    let ok = true;

    if (name.length < 2) { setErr('sName', 'Customer name is required'); ok = false; }
    if (!shift) { setErr('sShift', 'Select the milk collection shift'); ok = false; }
    const xl = xlRowCheck($('#sXlRow').value);
    if (xl.error) { setErr('sXlRow', xl.error); ok = false; }
    if (!ok) return false;

    const seller = { id: uid(), name, shift, type, advance: 0 };
    db.sellers.push(seller);
    rowInsert(type, seller, xl.row);
    save(); render(); sellerModal(); toast('Customer added ✔');
    return false;
}

/* ---------- Buy Milk (Milk Collection Entry) ---------- */
const SHIFT_OPTIONS = {
    both: ['morning', 'evening'],
    morning: ['morning'],
    evening: ['evening'],
    afternoon: ['afternoon'],
    all: ['morning', 'evening', 'afternoon']
};
const SHIFT_NAMES = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };

// Sellers the current user may collect from (employees: assigned customers matching their shift)
const buySellers = () => scopeSellers().filter(s => !isEmp() || buyShiftList(s).length);
// Shifts offered for a customer: the customer's own shifts, plus Afternoon for anyone allowed to collect it
const buyShiftList = s => {
    const base = (SHIFT_OPTIONS[SHIFT_OPTIONS[s.shift] ? s.shift : 'both']).filter(k => !isEmp() || empShifts().includes(k));
    if (!base.includes('afternoon') && (!isEmp() || empShifts().includes('afternoon'))) base.push('afternoon');
    return base;
};

function buyMilkModal() {
    if (!buySellers().length) {
        return openModal('🥛 Buy Milk', isEmp()
            ? `<p>No customers are assigned to you for your shift yet. Please contact the Admin.</p>`
            : `<p>Please add a customer first.</p><button class="btn" onclick="actions.seller()">➕ Add Customer</button>`);
    }
    openModal('🥛 Buy Milk', `
        <div class="form-hero"><span>🥛</span><div><b>Milk Collection Entry</b><p>Select a customer and enter the quantity</p></div></div>
        <form id="buyForm" class="seller-form" onsubmit="return saveBuyMilk(event)" novalidate>
            <div class="field">
                <label for="bSeller">Select Customer <i>*</i></label>
                <select id="bSeller" onchange="onBuySeller()">
                    <option value="">-- Select customer --</option>
                    ${buySellers().map(s => `<option value="${s.id}">${esc(s.name)}${s.type === 'ts' ? ' · TS' : ''}</option>`).join('')}
                </select>
                <small class="note" id="bShiftInfo"></small>
                <small class="err" id="eSeller"></small>
            </div>
            <div class="field">
                <label for="bShift">Shift <i>*</i></label>
                <select id="bShift" disabled onchange="clearErr('bShift')">
                    <option value="">-- Select a customer first --</option>
                </select>
                <small class="err" id="eShift"></small>
            </div>
            <div class="field">
                <label for="bLit">Milk (Liters) <i>*</i></label>
                <input id="bLit" type="number" step="0.01" min="0" inputmode="decimal" placeholder="e.g. 12.5" oninput="onBuyCalc()">
                <small class="err" id="eLit"></small>
            </div>
            <div id="bTsBox" hidden>
                <h4 class="sm-legend">Fat &amp; LR</h4>
                <div class="row2">
                    <div class="field">
                        <label for="bFat">Fat <i>*</i></label>
                        <input id="bFat" type="number" step="0.01" min="0" inputmode="decimal" placeholder="e.g. 4.5" oninput="onBuyCalc()">
                        <small class="err" id="eFat"></small>
                    </div>
                    <div class="field">
                        <label for="bLR">LR <i>*</i></label>
                        <input id="bLR" type="number" step="0.01" min="0" inputmode="decimal" placeholder="e.g. 0.5" oninput="onBuyCalc()">
                        <small class="err" id="eLR"></small>
                    </div>
                </div>
                <div class="row2">
                    <div class="field">
                        <label for="bSnf">SNF</label>
                        <input id="bSnf" type="text" readonly placeholder="—">
                    </div>
                    <div class="field">
                        <label for="bTs">TS</label>
                        <input id="bTs" type="text" readonly placeholder="—">
                    </div>
                </div>
                <small class="note" id="bTsRate"></small>
            </div>
            <button type="submit" class="btn">✔ Save Entry</button>
        </form>`);
}

function onBuySeller() {
    clearErr('bSeller'); clearErr('bFat'); clearErr('bLR');
    const s = buySellers().find(x => x.id === $('#bSeller').value);
    const sel = $('#bShift');
    if (!s) {
        sel.disabled = true;
        sel.innerHTML = '<option value="">-- Select a customer first --</option>';
        $('#bShiftInfo').textContent = '';
        $('#bTsBox').hidden = true;
        return;
    }
    const hasShift = !!SHIFT_OPTIONS[s.shift];
    const key = hasShift ? s.shift : 'both';
    const list = buyShiftList(s);
    $('#bShiftInfo').textContent = 'Saved shift: ' + SHIFTS[key] + (hasShift ? '' : ' (default)') + (s.type === 'ts' ? ' · TS customer: Fat & LR needed' : '');
    const pre = list.includes(nowShift()) ? nowShift() : (list.length === 1 ? list[0] : '');
    sel.disabled = false;
    sel.innerHTML = (list.length > 1 ? '<option value="">-- Select shift --</option>' : '') +
        list.map(k => `<option value="${k}" ${k === pre ? 'selected' : ''}>${SHIFT_NAMES[k]}</option>`).join('');
    $('#bTsBox').hidden = s.type !== 'ts';
    onBuyCalc();
    clearErr('bShift');
}

// Live SNF / TS / rate line for a TS customer
function onBuyCalc() {
    const s = buySellers().find(x => x.id === $('#bSeller').value);
    const box = $('#bTsBox');
    if (!s || s.type !== 'ts' || !box || box.hidden) return;
    const vol = parseFloat($('#bLit').value), fat = parseFloat($('#bFat').value), lr = parseFloat($('#bLR').value);
    const has = fat > 0 && lr > 0;
    $('#bSnf').value = has ? smTwo(smSnfOf(fat, lr)) : '';
    const ts = (has && vol > 0) ? tsOf(fat, lr, vol) : null;
    $('#bTs').value = ts === null ? '' : smTwo(ts);
    const rate = applicableRate(s.id, todayStr(), $('#bShift') ? $('#bShift').value : nowShift());
    $('#bTsRate').textContent = rate
        ? `Rate: Rs. ${rate} per TS · Amount: Rs. ${ts === null ? 0 : smTwo(ts * rate)}`
        : '⚠ No rate set for this customer. Set it in Rate Management (per TS).';
}

function saveBuyMilk(ev) {
    ev.preventDefault();
    const s = buySellers().find(x => x.id === $('#bSeller').value);
    const shift = $('#bShift').value;
    const litres = parseFloat($('#bLit').value);
    const ts = s && s.type === 'ts';
    const fat = ts ? parseFloat($('#bFat').value) : 0;
    const lr = ts ? parseFloat($('#bLR').value) : 0;
    let ok = true;
    if (!s) { setErr('bSeller', 'Select a customer'); ok = false; }
    if (!shift) { setErr('bShift', 'Select a shift'); ok = false; }
    if (!(litres > 0)) { setErr('bLit', 'Enter a valid quantity in litres (greater than 0)'); ok = false; }
    if (ts && !(fat > 0)) { setErr('bFat', 'Enter the fat'); ok = false; }
    if (ts && !(lr > 0)) { setErr('bLR', 'Enter the LR'); ok = false; }
    if (!ok) return false;

    const now = new Date();
    const row = {
        id: uid(), ts: String(now.getTime()), type: 'buy',
        personId: s.id, sellerName: s.name, shift,
        litres: Math.round(litres * 100) / 100,
        date: fmt(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, createdAt: now.toISOString(),
        fat: 0, snf: 0, lr: 0, rate: 0, amount: 0, ...stamp()
    };
    if (ts) {
        row.fat = fat;
        row.lr = lr;
        row.snf = Math.round(smSnfOf(fat, lr) * 100) / 100;
        row.totalSolids = tsOf(fat, lr, row.litres);
    }
    db.entries.push(row);
    save(); render(); buyMilkModal();
    toast(`${s.name} · ${lit(litres)} saved ✔` + (ts ? ` · TS ${smTwo(row.totalSolids)}` : ''));
    return false;
}

/* ---------- Manual Entry page (date-wise register) ---------- */
const manual = { date: todayStr(), week: false, morning: true, evening: true, ws: weekStart(todayStr(), nowShift()) };
const MSH = { morning: '🌅 Morning', evening: '🌇 Evening' };

const activeShifts = () => ['morning', 'evening'].filter(s => manual[s]);
// TS customers are entered from Buy Milk (Fat + LR), so the litres register does not list them
const manualSellers = (from, to) => scopeSellers(from, to).filter(s => s.type !== 'ts');
// The 7-day register follows the Weekly Sheet: Monday evening -> next Monday morning (ws = the Monday the week starts on)
function manualCols() {
    const act = activeShifts();
    if (!manual.week) return act.map(s => ({ d: manual.date, s }));
    const st = parse(manual.ws), at = i => fmt(addDays(st, i)), cols = [{ d: at(0), s: 'evening' }];
    for (let i = 1; i < 7; i++) cols.push({ d: at(i), s: 'morning' }, { d: at(i), s: 'evening' });
    cols.push({ d: at(7), s: 'morning' });
    return cols.filter(c => act.includes(c.s));
}
const manualDays = () => [...new Set(manualCols().map(c => c.d))];
const shortDate = ds => !ds ? '' : parse(ds).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

function openManualPage() {
    closeAll(); closeModal();
    manual.date = todayStr(); manual.week = false; manual.ws = weekStart(todayStr(), nowShift());
    showPage('manualPage');
    renderManual(); window.scrollTo(0, 0);
}
const PAGES = ['dashPage', 'manualPage', 'sellPage', 'ratePage', 'tsPage', 'payPage', 'chillerPage', 'settingsPage'];
function showPage(id) { PAGES.forEach(p => { $('#' + p).hidden = p !== id; }); }
function showDashboard() { view = { mode: 'today', offset: 0 }; showPage('dashPage'); render(); }

function manualMove(dir) {
    if (manual.week) manual.ws = fmt(addDays(parse(manual.ws), dir * 7));
    else manual.date = fmt(addDays(parse(manual.date), dir));
    renderManual();
}
function manualCurrent() { manual.date = todayStr(); manual.ws = weekStart(todayStr(), nowShift()); renderManual(); }
function manualToggleWeek() {
    manual.week = !manual.week;
    if (manual.week) manual.ws = weekStart(manual.date, manual.date === todayStr() ? nowShift() : 'evening');
    renderManual();
}
function manualShift(s) {
    const other = s === 'morning' ? 'evening' : 'morning';
    if (manual[s] && !manual[other]) return toast('Keep at least one shift selected');
    manual[s] = !manual[s]; renderManual();
}

/* data helpers (uses db.entries, type 'buy') */
// A plain employee sees only the milk he entered himself; the Admin and counter accounts see everyone's
const visE = e => !isEmp() || isCounter() || e.by === session.user;
const cellEntriesAll = (pid, d, s) => db.entries.filter(e => e.type === 'buy' && e.personId === pid && e.date === d && e.shift === s && visE(e));
// Admin / counter: where the Admin entered his own final figure (ovr) for a box, the employees' entries in that box are not counted
// (the employees keep seeing exactly what they wrote)
const liveCell = m => ((isEmp() && !isCounter()) || !m.some(e => e.ovr) ? m : m.filter(e => e.ovr));
const cellEntries = (pid, d, s) => liveCell(cellEntriesAll(pid, d, s));
const cellKeyOf = e => `${e.personId}|${e.date}|${e.shift}`;
function liveList(list) {
    if ((isEmp() && !isCounter()) || !list.some(e => e.ovr)) return list;
    const ov = new Set(list.filter(e => e.ovr && e.type === 'buy').map(cellKeyOf));
    return list.filter(e => e.ovr || e.type !== 'buy' || !ov.has(cellKeyOf(e)));
}
// Admin / counter: purple only when TWO OR MORE EMPLOYEES put milk (more than 0) in the same box.
// Zero entries and the Admin's own figure never count.
const multiCell = (pid, d, s) => {
    if (isEmp() && !isCounter()) return null;
    const m = cellEntries(pid, d, s).filter(e => e.by && e.by !== 'admin' && !e.ovr && Number(e.litres) > 0);
    return new Set(m.map(e => e.by)).size > 1 ? m.map(e => `${e.byName || e.by} ${Math.round(e.litres * 100) / 100} L`).join(' + ') : null;
};
// Admin / counter: orange when the Admin changed what an employee wrote in this box (his own figure replaces theirs).
// A box the employees left empty, or where the Admin's figure is the same as theirs, is never marked.
// Admin wrote his own figure in a box and an employee also wrote milk for the same box: both are counted, so the box is marked red
const dblCell = (pid, d, s) => {
    if (isEmp() && !isCounter()) return null;
    const all = cellEntriesAll(pid, d, s);
    if (all.some(e => e.ovr)) return null;                       // the Admin already set the final figure
    const adm = all.filter(e => e.by === 'admin' && Number(e.litres) > 0), emp = all.filter(e => e.by && e.by !== 'admin' && Number(e.litres) > 0);
    if (!adm.length || !emp.length) return null;
    const a = Math.round(sum(adm, e => e.litres) * 100) / 100, b = Math.round(sum(emp, e => e.litres) * 100) / 100;
    return `Admin wrote ${a} L and an employee also wrote ${b} L. Both are counted (${Math.round((a + b) * 100) / 100} L). Check this box.`;
};
const adminChange = (pid, d, s) => {
    if (isEmp() && !isCounter()) return null;
    const me = session ? session.user : 'admin', all = cellEntriesAll(pid, d, s);
    const ov = all.filter(e => e.ovr), emp = all.filter(e => !e.ovr && e.by !== me);
    if (!ov.length || !emp.length) return null;
    const a = Math.round(sum(emp, e => e.litres) * 100) / 100, b = Math.round(sum(ov, e => e.litres) * 100) / 100;
    return a === b ? null : `Employee wrote ${a} L, changed to ${b} L`;
};
function cellValue(pid, d, s) {
    const m = cellEntries(pid, d, s);
    return m.length ? String(Math.round(sum(m, e => e.litres) * 100) / 100) : '';
}
const colShifts = s => s === 'evening' ? ['evening', 'afternoon'] : [s];
const sumCell = (d, s, ts) => sum(liveList(db.entries).filter(e => e.type === 'buy' && e.date === d && colShifts(s).includes(e.shift) && inScope(e.personId) && visE(e) && isTsSeller(e.personId) === !!ts), e => e.litres);
// Employees may edit only today's entries, for their own shift and assigned customers
const canEditCell = (pid, d, s) => {
    const p = db.sellers.find(x => x.id === pid);
    if (!p || (p.endedOn && d > p.endedOn)) return false;       // a customer who has left gets no new milk after his last day
    return !isEmp() || (dayOk(d) && empShifts().includes(s) && inScope(pid));
};

function cleanNum(s) {
    let t = s.replace(/[^0-9.]/g, '');
    const i = t.indexOf('.');
    if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '');
    const m = t.match(/^\d*(\.\d{0,2})?/);
    return (m ? m[0] : t).slice(0, 8);
}

// fromSheet: called from the Weekly Sheet, where TS customers are shown too
function saveCell(pid, date, shift, raw, fromSheet) {
    const p = db.sellers.find(x => x.id === pid); if (!p) return;
    // The manual register has no Fat / LR, so TS customers are only entered from Buy Milk.
    // From the Weekly Sheet an existing TS entry may still be corrected (Fat / LR stay as saved).
    if (p.type === 'ts' && !fromSheet) return;
    if (!canEditCell(pid, date, shift)) return;
    const v = parseFloat(raw);
    const all = cellEntries(pid, date, shift), me = session ? session.user : 'admin';
    if (!isEmp()) {
        // Admin: the figure he types is the FINAL value of the box. Employees' entries stay as they wrote them, but are no longer counted here.
        const everyone = cellEntriesAll(pid, date, shift), emps = everyone.filter(e => e.by !== me && !e.ovr), mine = everyone.filter(e => e.by === me || e.ovr);
        if (emps.length) {
            if (raw === '' || isNaN(v)) { if (mine.length) db.entries = db.entries.filter(e => !mine.includes(e)); }   // cleared: the employees' figures count again
            else if (!mine.length && Math.abs(v - sum(emps, e => e.litres)) < 0.005) return;                        // same as the employees' total: nothing to override
            else if (mine.length) {
                const o = mine[0]; o.litres = v; o.ovr = true; o.amount = p.type === 'ts' ? 0 : v * (o.rate || 0);
                if (p.type === 'ts') wkRecalcTs(o);
                const extra = mine.slice(1); if (extra.length) db.entries = db.entries.filter(e => !extra.includes(e));
            } else {
                const now = new Date();
                db.entries.push({
                    id: uid(), ts: String(now.getTime()), type: 'buy', personId: pid, sellerName: p.name, shift, litres: v, ovr: true,
                    date, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, createdAt: now.toISOString(),
                    fat: 0, snf: 0, lr: 0, rate: 0, amount: 0, ...stamp()
                });
            }
            save(); return;
        }
    }
    const others = all.filter(e => e.by !== me), m = all.filter(e => e.by === me || !others.length);
    if (others.length) {
        // Milk from other people (employees) is already in this box: the number typed is the TOTAL, so only my own part changes
        const total = (raw === '' || isNaN(v)) ? 0 : v, need = Math.round((total - sum(others, e => e.litres)) * 100) / 100;
        if (need < 0) { toast(`Others already entered ${Math.round(sum(others, e => e.litres) * 100) / 100} L here. The total cannot be lower.`); return; }
        if (need === 0 || raw === '') { if (m.length) db.entries = db.entries.filter(e => !m.includes(e)); }
        else if (m.length) { m[0].litres = need; if (p.type === 'ts') wkRecalcTs(m[0]); else m[0].amount = need * (m[0].rate || 0); }
        else {
            const now = new Date();
            db.entries.push({
                id: uid(), ts: String(now.getTime()), type: 'buy', personId: pid, sellerName: p.name, shift, litres: need,
                date, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, createdAt: now.toISOString(),
                fat: 0, snf: 0, lr: 0, rate: 0, amount: 0, ...stamp()
            });
        }
    } else if (raw === '' || isNaN(v)) {
        if (m.length) db.entries = db.entries.filter(e => !m.includes(e));
    } else if (m.length) {
        m[0].litres = v; m[0].amount = p.type === 'ts' ? 0 : v * (m[0].rate || 0);
        if (p.type === 'ts') wkRecalcTs(m[0]);
        const extra = m.slice(1);
        if (extra.length) db.entries = db.entries.filter(e => !extra.includes(e));
    } else {
        const now = new Date();
        db.entries.push({
            id: uid(), ts: String(now.getTime()), type: 'buy', personId: pid, sellerName: p.name, shift, litres: v,
            date, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, createdAt: now.toISOString(),
            fat: 0, snf: 0, lr: 0, rate: 0, amount: 0, ...stamp()
        });
    }
    save();
}

// Manual Entry: the row of the box you are typing in is highlighted (its serial number and name), so you always see whose milk it is
function mpMark(inp) {
    document.querySelectorAll('#manualPage tr.mp-cur').forEach(r => r.classList.remove('mp-cur'));
    const tr = inp && inp.closest('tr'); if (tr) tr.classList.add('mp-cur');
}
document.addEventListener('focusin', ev => { const i = ev.target.closest && ev.target.closest('#manualPage input.mp-in'); if (i) mpMark(i); });
// Weekly Sheet: the row you are typing in (serial + name) gets a light colour, like Manual Entry
function wkMark(inp) {
    document.querySelectorAll('#weekPage tr.wk-cur').forEach(r => r.classList.remove('wk-cur'));
    let tr = inp && inp.closest('tr'); if (!tr) return;
    tr.classList.add('wk-cur');
    if (/wk-b-(fat|lr|ts)\b/.test(tr.className)) {      // TS customer: Fat / LR rows also colour the customer's name row
        let p = tr.previousElementSibling;
        while (p && !p.classList.contains('wk-b-name')) p = p.previousElementSibling;
        if (p) p.classList.add('wk-cur');
    }
}
document.addEventListener('focusin', ev => { const i = ev.target.closest && ev.target.closest('#weekPage input.wk-in'); if (i) wkMark(i); });
document.addEventListener('focusout', ev => { if (ev.target.closest && ev.target.closest('#weekPage input.wk-in')) wkMark(null); });
document.addEventListener('focusout', ev => { if (ev.target.closest && ev.target.closest('#manualPage input.mp-in')) mpMark(null); });
function cellInput(pid, d, s, kind) {
    kind = kind || 'lit';
    const v = kind === 'lit' ? cellValue(pid, d, s) : (() => { const m = cellEntries(pid, d, s); return m.length ? wkNumOrEmpty(m[0][kind]) : ''; })();
    const ch = kind === 'lit' ? adminChange(pid, d, s) : null, dbl = ch || kind !== 'lit' ? null : dblCell(pid, d, s), mc = ch || dbl ? null : (kind === 'lit' ? multiCell(pid, d, s) : null);
    return `<input class="mp-in${ch ? ' mp-chg' : dbl ? ' mp-dbl' : mc ? ' mp-multi' : ''}"${ch || dbl || mc ? ` title="${esc(ch || dbl || mc)}"` : ''} inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="—" value="${v}" ${canEditCell(pid, d, s) ? '' : 'readonly tabindex="-1"'}
        data-pid="${pid}" data-date="${d}" data-shift="${s}" data-kind="${kind}" data-col="${s === 'afternoon' ? 'evening' : s}" oninput="onCellInput(this)" onchange="onCellChange(this)" onfocus="this.select()">`;
}
// Keyboard "Next / Enter": save this cell and jump to the next customer in the same column
document.addEventListener('keydown', ev => {
    const el = ev.target;
    if (ev.key !== 'Enter' || !el.classList || !el.classList.contains('mp-in')) return;
    ev.preventDefault();
    clearTimeout(el._t);
    el.value = cleanNum(el.value); if (el.value === '.') el.value = '';
    if (!el.readOnly) commitCell(el);
    const all = [...document.querySelectorAll('#manualPage .mp-in')]
        .filter(x => x.dataset.date === el.dataset.date && x.dataset.col === el.dataset.col && !x.readOnly);
    const nxt = all[all.indexOf(el) + 1];
    if (nxt) { nxt.focus(); nxt.select(); nxt.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    else { el.blur(); toast('Last customer ✔'); }
});
// Arrow keys move between the boxes of the Manual register as well
document.addEventListener('keydown', ev => {
    const el = ev.target;
    if (!/^Arrow(Up|Down|Left|Right)$/.test(ev.key) || !el.classList || !el.classList.contains('mp-in')) return;
    const td = el.closest('td'), tr = td && td.parentNode; if (!tr) return;
    let nxt = null;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        const list = [...tr.querySelectorAll('.mp-in')].filter(x => !x.readOnly), i = list.indexOf(el);
        nxt = ev.key === 'ArrowRight' ? list[i + 1] : list[i - 1];
    } else {
        const next = r => (ev.key === 'ArrowDown' ? r.nextElementSibling : r.previousElementSibling);
        for (let row = next(tr); row && !nxt; row = next(row)) {
            const x = row.cells[td.cellIndex] && row.cells[td.cellIndex].querySelector('.mp-in');
            if (x && !x.readOnly) nxt = x;
        }
    }
    if (!nxt) return;
    ev.preventDefault();
    clearTimeout(el._t);
    el.value = cleanNum(el.value); if (el.value === '.') el.value = '';
    if (!el.readOnly) commitCell(el);
    nxt.focus(); nxt.select(); nxt.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
function onCellInput(el) {
    const c = cleanNum(el.value); if (c !== el.value) el.value = c;
    clearTimeout(el._t);
    if (c !== '' && c !== '.') el._t = setTimeout(() => commitCell(el), 700);
}
function onCellChange(el) {
    clearTimeout(el._t);
    el.value = cleanNum(el.value); if (el.value === '.') el.value = '';
    commitCell(el);
}
function commitCell(el) {
    const { pid, date, shift, kind } = el.dataset;
    if (kind === 'slit' || kind === 'sfat' || kind === 'slr') {
        if (isEmp()) return;
        if (kind === 'slit') { wkSaveSaleLitres(pid, date, shift, el.value); save(); if (!wkSaleList(pid, date, shift).length) document.querySelectorAll('#manualPage .mp-in[data-kind=sfat],#manualPage .mp-in[data-kind=slr]').forEach(x => { if (x.dataset.pid === pid && x.dataset.date === date && x.dataset.shift === shift) x.value = ''; }); }
        else if (wkSetField(wkSaleList(pid, date, shift), kind === 'sfat' ? 'fat' : 'lr', el.value, 'sale')) save();
        else if (el.value !== '') el.value = '';
    } else if (kind === 'fat' || kind === 'lr') {
        if (canEditCell(pid, date, shift) && wkSetField(cellEntries(pid, date, shift), kind, el.value, 'milk')) save();
        else if (el.value !== '') el.value = '';
    } else {
        const had = cellEntries(pid, date, shift).length;
        saveCell(pid, date, shift, el.value, true);
        const p = db.sellers.find(x => x.id === pid);
        if (p && p.type === 'ts') {
            if (!cellEntries(pid, date, shift).length) document.querySelectorAll('#manualPage .mp-in[data-kind=fat],#manualPage .mp-in[data-kind=lr]').forEach(x => { if (x.dataset.pid === pid && x.dataset.date === date && x.dataset.shift === shift) x.value = ''; });
            else if (!had) toast('Now enter the Fat and LR for this entry');
        }
    }
    el.classList.add('saved'); setTimeout(() => el.classList.remove('saved'), 1200);
    updateManualTotals(); render();
    const st = $('#mpStatus'); if (st) { st.textContent = 'Saved ✔'; setTimeout(() => { st.textContent = 'Auto-save is on'; }, 1500); }
}

function updateManualTotals() {
    const cols = manualCols();
    document.querySelectorAll('#manualPage [data-tot]').forEach(td => {
        const [d, s, g] = td.dataset.tot.split('|'); td.textContent = lit(sumCell(d, s, g === '1'));
    });
    document.querySelectorAll('#manualPage [data-rowtot]').forEach(td => {
        td.textContent = lit(sum(cols.flatMap(c => colShifts(c.s).map(s => cellEntries(td.dataset.rowtot, c.d, s))).flat(), e => e.litres));
    });
    document.querySelectorAll('#manualPage [data-grand]').forEach(g => {
        const ts = g.dataset.grand === '1';
        g.textContent = lit(sum(cols, c => sumCell(c.d, c.s, ts)));
    });
    document.querySelectorAll('#manualPage [data-stot]').forEach(td => {
        const [d, s] = td.dataset.stot.split('|'); td.textContent = lit(sum(db.entries.filter(e => e.type === 'sell' && e.date === d && e.shift === s), e => e.litres));
    });
    document.querySelectorAll('#manualPage [data-srowtot]').forEach(td => {
        td.textContent = lit(sum(cols.flatMap(c => wkSaleList(td.dataset.srowtot, c.d, c.s)), e => e.litres));
    });
    document.querySelectorAll('#manualPage [data-sgrand]').forEach(g => {
        g.textContent = lit(sum(cols.flatMap(c => db.entries.filter(e => e.type === 'sell' && e.date === c.d && e.shift === c.s)), e => e.litres));
    });
}

function renderManual() {
    const cols = manualCols(), days = manualDays(), shifts = activeShifts(), today = todayStr();
    const isCurrent = manual.week ? manual.ws === weekStart(today, nowShift()) : manual.date === today;
    const title = manual.week
        ? `7-Day Register · Mon evening ${shortDate(manual.ws)} – Mon morning ${shortDate(fmt(addDays(parse(manual.ws), 7)))}`
        : parse(manual.date).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

    const mFrom = manual.week ? manual.ws : manual.date, mTo = manual.week ? fmt(addDays(parse(manual.ws), 7)) : manual.date;
    const sellers = manualSellers(mFrom, mTo);
    const tsList = scopeSellers(mFrom, mTo).filter(p => p.type === 'ts');
    const week = manual.week, evOn = shifts.includes('evening');
    const dl = d => parse(d).toLocaleDateString('en-GB', { weekday: 'short' }) + '<br>' + parse(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    const canAft = !isEmp() || empShifts().includes('afternoon');
    // A customer gets a second "Afternoon" row when the shift allows it (or afternoon milk already exists)
    const hasAft = p => evOn && ((canAft && (p.shift === 'afternoon' || p.shift === 'all')) || days.some(d => cellEntries(p.id, d, 'afternoon').length));
    const blk = '<td class="mp-blk"></td>';
    // one row of cells for a customer (litres / fat / LR); `aft` = the afternoon row: Morning is blocked, milk goes in the Evening column
    const cells = (p, kind, aft) => cols.map(c => (aft && c.s === 'morning') ? blk : `<td>${cellInput(p.id, c.d, aft ? 'afternoon' : c.s, kind)}</td>`).join('');
    const sn = (c, extra) => week ? `<td class="s1">${c}</td>` : `<td>${c}</td>`;
    const nameTd = (txt, cls) => `<td class="mp-name ${week ? 's2 ' : ''}${cls || ''}">${txt}</td>`;
    const rowTot = p => `<td class="mp-rt" data-rowtot="${p.id}"></td>`;
    const head = () => week
        ? `<thead><tr><th rowspan="2" class="s1">#</th><th rowspan="2" class="s2">Customer</th>
            ${days.map(d => `<th colspan="${cols.filter(c => c.d === d).length}" class="${d === today ? 'today' : ''}">${dl(d)}</th>`).join('')}<th rowspan="2">Total</th></tr>
            <tr>${cols.map(c => `<th class="${c.d === today ? 'today' : ''}">${c.s === 'morning' ? 'M' : 'E'}</th>`).join('')}</tr></thead>`
        : `<thead><tr><th style="width:44px">#</th><th style="text-align:left">Customer Name</th>${shifts.map(s => `<th>${MSH[s]}</th>`).join('')}</tr></thead>`;
    const foot = g => week
        ? `<tfoot><tr><td class="s1"></td><td class="mp-name s2">Total</td>${cols.map(c => `<td data-tot="${c.d}|${c.s}|${g}"></td>`).join('')}<td data-grand="${g}"></td></tr></tfoot>`
        : `<tfoot><tr><td></td><td class="mp-name">Total</td>${shifts.map(s => `<td data-tot="${manual.date}|${s}|${g}"></td>`).join('')}</tr></tfoot>`;
    const tail = p => week ? rowTot(p) : '';

    // normal customers
    const normalRows = sellers.map((p, i) => {
        let h = `<tr>${sn(i + 1)}${nameTd(esc(p.name) + endTag(p))}${cells(p, 'lit')}${tail(p)}</tr>`;
        if (hasAft(p)) h += `<tr class="mp-aft">${sn('')}${nameTd(esc(p.name) + ' · دوپہر', 'mp-aftname')}${cells(p, 'lit', true)}${week ? '<td></td>' : ''}</tr>`;
        return h;
    }).join('');
    // TS customers: litres + Fat + LR for every shift
    const tsRows = tsList.map((p, i) => {
        const set = aft => `<tr class="${aft ? 'mp-aft' : 'mp-tsn'}">${sn(aft ? '' : sellers.length + i + 1)}${nameTd(esc(p.name) + (aft ? ' · دوپہر' : endTag(p)), aft ? 'mp-aftname' : '')}${cells(p, 'lit', aft)}${week ? (aft ? '<td></td>' : rowTot(p)) : ''}</tr>
            <tr class="mp-sub">${sn('')}${nameTd('Fat', 'mp-sublbl')}${cells(p, 'fat', aft)}${week ? '<td></td>' : ''}</tr>
            <tr class="mp-sub">${sn('')}${nameTd('LR', 'mp-sublbl')}${cells(p, 'lr', aft)}${week ? '<td></td>' : ''}</tr>`;
        return set(false) + (hasAft(p) ? set(true) : '');
    }).join('');
    // Sale to sellers (Admin only): litres, Fat and LR per shift, like the Weekly Sheet's blue section
    const saleIn = (b, kind, c) => `<input class="mp-in" inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="—" value="${(() => { const m = wkSaleList(b.id, c.d, c.s); return !m.length ? '' : kind === 'slit' ? wkNumOrEmpty(sum(m, e => e.litres)) : wkNumOrEmpty(m[0][kind === 'sfat' ? 'fat' : 'lr']); })()}"
        data-pid="${b.id}" data-date="${c.d}" data-shift="${c.s}" data-kind="${kind}" data-col="${c.s}" oninput="onCellInput(this)" onchange="onCellChange(this)" onfocus="this.select()">`;
    const buyersSorted = db.buyers.slice().sort((a, b) => (Number(a.excelRow) || 1e9) - (Number(b.excelRow) || 1e9) || String(a.name).localeCompare(String(b.name)));
    const saleRows = buyersSorted.map((b, i) => {
        const r = (kind, label, cls, last) => `<tr class="${cls}">${sn(kind === 'slit' ? i + 1 : '')}${nameTd(label, kind === 'slit' ? 'mp-sale-name' : 'mp-sublbl')}${cols.map(c => `<td>${saleIn(b, kind, c)}</td>`).join('')}${week ? (kind === 'slit' ? `<td class="mp-rt" data-srowtot="${b.id}"></td>` : '<td></td>') : ''}</tr>`;
        return r('slit', esc(b.name), 'mp-saler') + r('sfat', 'Fat', 'mp-sub mp-saler') + r('slr', 'LR', 'mp-sub mp-saler');
    }).join('');
    const saleFoot = week
        ? `<tfoot><tr><td class="s1"></td><td class="mp-name s2">Total</td>${cols.map(c => `<td data-stot="${c.d}|${c.s}"></td>`).join('')}<td data-sgrand="1"></td></tr></tfoot>`
        : `<tfoot><tr><td></td><td class="mp-name">Total</td>${cols.map(c => `<td data-stot="${c.d}|${c.s}"></td>`).join('')}</tr></tfoot>`;
    const saleTable = isEmp() ? '' : (db.buyers.length
        ? `<h3 class="mp-sec mp-sec-sale">🛒 Sellers (Sale) <small>litres · Fat · LR</small></h3><table class="mp-table mp-sale${week ? ' mp-reg' : ''}">${head().replace('Customer Name', 'Seller Name').replace('>Customer<', '>Seller<')}<tbody>${saleRows}</tbody>${saleFoot}</table>`
        : `<h3 class="mp-sec mp-sec-sale">🛒 Sellers (Sale)</h3><p style="padding:6px 4px 14px">No sellers yet. <button class="btn" onclick="actions.buyer()">➕ Add Seller</button></p>`);
    const empty = scopeSellers(mFrom, mTo).length === 0;
    const normalTable = sellers.length ? `<table class="mp-table${week ? ' mp-reg' : ''}">${head()}<tbody>${normalRows}</tbody>${foot(0)}</table>` : '';
    const tsTable = tsList.length ? `<h3 class="mp-sec">⚗️ TS Customers <small>litres · Fat · LR</small></h3><table class="mp-table mp-ts${week ? ' mp-reg' : ''}">${head()}<tbody>${tsRows}</tbody>${foot(1)}</table>` : '';
    let table;
    if (empty) {
        table = isEmp() ? `<p style="padding:18px">No customers are assigned to you yet. Please contact the Admin.</p>`
            : `<p style="padding:18px">Please add a customer first.</p><button class="btn" onclick="actions.seller()">➕ Add Customer</button>`;
    } else table = normalTable + tsTable;
    table += saleTable;

    $('#manualPage').innerHTML = `
        <div class="mp-top"><button class="mp-back" onclick="showDashboard()">← Dashboard</button><h2>✍️ Manual Entry</h2></div>
        <div class="mp-hero">
            <div class="mp-date">📅 ${title}</div>
            <div class="mp-nav">
                <button onclick="manualMove(-1)">← Previous</button>
                <button class="${isCurrent ? 'on' : ''}" onclick="manualCurrent()">Current</button>
                <button onclick="manualMove(1)">Forward →</button>
                <button class="${manual.week ? 'on' : ''}" onclick="manualToggleWeek()">7-Day Register</button>
            </div>
            <div class="mp-shifts">
                <button class="${manual.morning ? 'on' : ''}" onclick="manualShift('morning')">🌅 Morning</button>
                <button class="${manual.evening ? 'on' : ''}" onclick="manualShift('evening')">🌇 Evening</button>
            </div>
            <div class="mp-status" id="mpStatus">Auto-save is on</div>
            ${isEmp() ? `<div class="mp-status">${empPast() ? 'You can edit your own shift entries for today and the last 3 days. Older days are view-only.' : 'You can edit today\'s entries for your own shift. Other days are view-only.'}</div>` : ''}
        </div>
        <div class="mp-card">${table}</div>`;
    updateManualTotals();
}

/* ---------- Sell Milk page ---------- */
let smEditing = null;     
let smLoaded = false;     
let smRateManual = false; 
const SM_FIELDS = ['Buyer', 'Volume', 'Fat', 'LR', 'Rate', 'Date', 'Shift'];

const smNum = id => { const v = parseFloat($('#' + id).value); return isNaN(v) ? 0 : v; };
const smR2 = n => Math.round(n * 100) / 100;
const smTwo = n => smR2(n).toFixed(2);

function smErr(name, msg) {
    const el = $('#sm' + name), er = $('#smErr' + name);
    if (el) el.classList.add('invalid');
    if (er) er.textContent = msg;
}
function smClear(name) {
    const el = $('#sm' + name), er = $('#smErr' + name);
    if (el) el.classList.remove('invalid');
    if (er) er.textContent = '';
}

function openSellPage() {
    closeAll(); closeModal();
    showPage('sellPage');
    refreshSellBuyers(); smReset(false); window.scrollTo(0, 0);
}

function refreshSellBuyers() {
    const sel = $('#smBuyer'); if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">-- Select seller --</option>' +
        db.buyers.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
    sel.value = db.buyers.some(b => b.id === cur) ? cur : '';
    $('#smNoBuyer').hidden = db.buyers.length > 0;
    if (sel.value !== cur) smContext();
}

function smReset(keepDateShift) {
    ['smBuyer', 'smVolume', 'smFat', 'smLR', 'smRate'].forEach(id => { $('#' + id).value = ''; });
    if (!keepDateShift) { $('#smDate').value = todayStr(); $('#smShift').value = nowShift(); }
    SM_FIELDS.forEach(smClear);
    smRateManual = false; smLoaded = false; smEditing = null;
    smContext();
}

// On buyer / date / shift change: load the saved sale, if any
function smContext() {
    const b = $('#smBuyer').value, d = $('#smDate').value, s = $('#smShift').value;
    const ex = (b && d) ? db.entries.find(e => e.type === 'sell' && e.personId === b && e.date === d && e.shift === s) : null;
    if (ex) {
        $('#smVolume').value = ex.litres;
        $('#smFat').value = ex.fat || '';
        $('#smLR').value = ex.lr || '';
        $('#smRate').value = ex.rate > 0 ? ex.rate : '';
        smRateManual = ex.rate > 0; smLoaded = true;
        ['Volume', 'Fat', 'LR', 'Rate'].forEach(smClear);
    } else if (smLoaded) {
        ['smVolume', 'smFat', 'smLR', 'smRate'].forEach(id => { $('#' + id).value = ''; });
        smRateManual = false; smLoaded = false;
    }
    smEditing = ex ? ex.id : null;
    $('#smUpdate').disabled = !smEditing;
    $('#smStatus').textContent = smEditing
        ? '✏️ A sale is already saved for this seller/date/shift — you can update it'
        : '🆕 New sale';
    smCalc(false);
}

// SNF and TS use the TS Calculator formulas; Amount = TS × Rate (Rate Management, 0 until set)
const smSnfOf = (fat, lr) => (0.22 * fat) + 0.72 + (0.25 * lr);
function smCalc(resetRate) {
    const vol = smNum('smVolume'), fat = smNum('smFat'), lr = smNum('smLR');
    const b = $('#smBuyer').value, has = fat > 0 && lr > 0;
    $('#smSnf').value = has ? smTwo(smSnfOf(fat, lr)) : '';
    const ts = (has && vol > 0) ? tsOf(fat, lr, vol) : null;
    $('#smTs').value = ts === null ? '' : smTwo(ts);
    if (resetRate) smRateManual = false;
    if (!smRateManual) $('#smRate').value = b ? smTwo(applicableRate(b, $('#smDate').value) || 0) : '';
    const rate = smNum('smRate');
    $('#smAmount').value = (b && ts !== null) ? smTwo(ts * rate) : '';
    const hint = $('#smRateHint');
    if (hint) hint.textContent = !b ? '' : (!smRateManual && rate === 0)
        ? '⚠ No rate set for this seller on this date. Set it in Rate Management.'
        : '';
}

function smCollect() {
    SM_FIELDS.forEach(smClear);
    const b = $('#smBuyer').value, d = $('#smDate').value, s = $('#smShift').value;
    const vol = smNum('smVolume'), fat = smNum('smFat'), lr = smNum('smLR'), rate = smNum('smRate');
    let ok = true;
    if (!b || !db.buyers.some(x => x.id === b)) { smErr('Buyer', 'Select a seller'); ok = false; }
    if (!(vol > 0)) { smErr('Volume', 'Enter the volume'); ok = false; }
    if (!(fat > 0)) { smErr('Fat', 'Enter the fat'); ok = false; }
    if (!(lr > 0)) { smErr('LR', 'Enter the LR'); ok = false; }
    if (!d) { smErr('Date', 'Select a date'); ok = false; }
    if (!ok) { toast('Please complete the required fields'); return null; }
    return { b, d, s, vol, fat, lr, rate, snf: smSnfOf(fat, lr), ts: tsOf(fat, lr, vol), manual: smRateManual && rate > 0 };
}

function smSave() {
    if (smEditing) return toast('This sale is already saved — use the Update button');
    const v = smCollect(); if (!v) return;
    const buyer = db.buyers.find(x => x.id === v.b), now = new Date();
    db.entries.push({
        id: uid(), ts: String(now.getTime()), type: 'sell', personId: v.b, buyerName: buyer.name,
        date: v.d, shift: v.s, litres: smR2(v.vol), fat: v.fat, lr: v.lr,
        snf: smR2(v.snf), totalSolids: v.ts,
        rate: v.manual ? v.rate : 0, amount: v.manual ? smR2(v.ts * v.rate) : 0,
        time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, createdAt: now.toISOString()
    });
    save(); render();
    toast(`${buyer.name} · ${lit(v.vol)} sale saved ✔` + (entryRate(db.entries[db.entries.length - 1]) > 0 ? '' : ' (rate not set yet)'));
    smReset(true);
}

function smUpdate() {
    if (!smEditing) return toast('First select the seller, date and shift of a saved sale');
    const v = smCollect(); if (!v) return;
    const e = db.entries.find(x => x.id === smEditing);
    if (!e) return smContext();
    Object.assign(e, {
        litres: smR2(v.vol), fat: v.fat, lr: v.lr, snf: smR2(v.snf), totalSolids: v.ts,
        rate: v.manual ? v.rate : 0, amount: v.manual ? smR2(v.ts * v.rate) : 0, updatedAt: new Date().toISOString()
    });
    save(); render(); smContext(); toast('Sale updated ✔');
}

function initSellPage() {
    $('#smDate').value = todayStr(); $('#smShift').value = nowShift();
    ['smBuyer', 'smDate', 'smShift'].forEach(id => ['change', 'input'].forEach(ev => $('#' + id).addEventListener(ev, smContext)));
    ['smFat', 'smLR'].forEach(id => $('#' + id).addEventListener('input', () => smCalc(true)));
    $('#smVolume').addEventListener('input', () => smCalc(false));
    $('#smRateLink').addEventListener('click', () => { actions.rates(); rmSetParty('buyer'); });
    SM_FIELDS.forEach(n => {
        const el = $('#sm' + n);
        ['input', 'change'].forEach(ev => el.addEventListener(ev, () => smClear(n)));
    });
    $('#smSave').addEventListener('click', smSave);
    $('#smUpdate').addEventListener('click', smUpdate);
    $('#sellForm').addEventListener('submit', ev => ev.preventDefault());
}

/* ---------- Rate Management (customer-wise rate history) ---------- */
// db.rates = [{ id, batch, personId, rate, method, from, to, createdAt }]; history is append-only
const rateStore = () => (db.rates = db.rates || []);
const RM_METHODS = { range: 'Date Range', single: 'Single Date', daily: 'Daily', permanent: 'Permanent' };

let rmParty = 'seller'; // 'seller' = purchase rates, 'buyer' = sale rates
const rmPeople = () => rmParty === 'buyer' ? db.buyers : liveSellers();

function rmSetParty(p) {
    rmParty = p;
    const buyer = p === 'buyer';
    $('#rmTabSeller').classList.toggle('on', !buyer);
    $('#rmTabBuyer').classList.toggle('on', buyer);
    $('#rmLegend').textContent = buyer ? 'Select Sellers' : 'Select Customers';
    $('#rmRateLbl').textContent = buyer ? 'Rate per TS (Rs.)' : 'Rate per Liter (Rs.)';
    $('#rmHeroText').textContent = buyer ? 'Set the selling rate for sellers' : 'Set the purchase rate for customers';
    $('#rmNoCustText').textContent = buyer ? 'No sellers saved yet.' : 'No customers saved yet.';
    const link = $('#rmAddLink');
    link.dataset.action = buyer ? 'buyer' : 'seller';
    link.textContent = buyer ? '+ Add Seller' : '+ Add Customer';
    $('#rmList').innerHTML = '';
    rmClear('Cust');
    refreshRateCustomers();
}

const rmLatest = list => list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

// Rate applicable on a date (null if none). Priority: Single/Daily > Date Range > Permanent; newest wins within a group
// Week key of a rate row: rates set from the Weekly Sheet belong to one week (Monday evening → next Monday morning).
// Older sheet rates were saved as a Monday → Monday range of 7 days; they are read the same way.
const rateWeek = r => r.week || (r.method === 'range' && r.from && r.to && Math.round((parse(r.to) - parse(r.from)) / 86400000) === 7 && parse(r.from).getDay() === 1 ? r.from : '');
// Rate for a customer on a day. The shift matters on Mondays: Monday morning still belongs to the week that is closing.
// 1) a rate for that one day  2) the week's rate  3) a date range from Rate Management
// 4) otherwise the latest rate that was set before (a week's rate or a permanent one) carries on to the next weeks
function applicableRate(pid, date, shift) {
    const rows = rateStore().filter(r => r.personId === pid);
    const wk = weekStart(date, shift || 'evening');
    const day = rows.filter(r => (r.method === 'single' || r.method === 'daily') && r.from === date);
    if (day.length) return rmLatest(day).rate;
    const weeks = rows.filter(r => rateWeek(r));
    const mine = weeks.filter(r => rateWeek(r) === wk);
    if (mine.length) return rmLatest(mine).rate;
    const rng = rows.filter(r => r.method === 'range' && !rateWeek(r) && r.from <= date && date <= r.to);
    if (rng.length) return rmLatest(rng).rate;
    const past = rows.filter(r => (r.method === 'permanent' && r.from <= date) || (rateWeek(r) && rateWeek(r) < wk)).map(r => ({ r, k: rateWeek(r) || r.from }));
    if (past.length) {
        const best = past.map(x => x.k).sort().pop();
        return rmLatest(past.filter(x => x.k === best).map(x => x.r)).rate;
    }
    return null;
}

// Rate of an entry: its own saved rate, otherwise the Rate Management rate for its date (0 if none)
const entryRate = e => e.rate > 0 ? e.rate : (applicableRate(e.personId, e.date, e.shift) || 0);
// Total solids: SNF = (0.22 × Fat) + 0.72 + (0.25 × LR); TS = ((SNF + Fat) × Litres) ÷ 13
const tsOf = (fat, lr, litres) => Math.round((((0.22 * fat) + 0.72 + (0.25 * lr) + fat) * litres / 13) * 100) / 100;
const saleTs = e => (e.fat > 0 && e.lr > 0 && e.litres > 0) ? tsOf(e.fat, e.lr, e.litres) : 0;
// A customer is Normal (litres × rate) or TS (Fat + LR entered, amount = TS × rate)
const sellerType = pid => { const s = (db.sellers || []).find(x => x.id === pid); return s && s.type === 'ts' ? 'ts' : 'normal'; };
const isTsSeller = pid => sellerType(pid) === 'ts';
const buyTs = e => (e.type === 'buy' && e.fat > 0 && e.lr > 0 && e.litres > 0) ? tsOf(e.fat, e.lr, e.litres) : 0;
// Entry amount: a TS customer's purchase is TS × rate, everything else litres × rate (sales: TS × rate)
const entryAmount = e => {
    if (e.type === 'buy' && isTsSeller(e.personId)) {
        const t = buyTs(e);
        return t > 0 ? Math.round(t * entryRate(e) * 100) / 100 : 0;
    }
    return e.amount > 0 ? e.amount : Math.round((e.type === 'sell' ? saleTs(e) : e.litres) * entryRate(e) * 100) / 100;
};
const custAmount = entryAmount;

function rmErr(name, msg) {
    const el = $('#rm' + name), er = $('#rmErr' + name);
    if (el) el.classList.add('invalid');
    if (er) er.textContent = msg;
}
function rmClear(name) {
    const el = $('#rm' + name), er = $('#rmErr' + name);
    if (el) el.classList.remove('invalid');
    if (er) er.textContent = '';
}

function openRatePage() {
    closeAll(); closeModal();
    showPage('ratePage');
    $('#rmRate').value = '';
    $('#rmMethod').value = 'range';
    $('#rmFrom').value = $('#rmTo').value = $('#rmDate').value = todayStr();
    $('#rmDone').hidden = true;
    $('#rmCurrent').textContent = `TS rate: Rs. ${TS_RATE} / point`;
    ['Rate', 'From', 'To', 'Date', 'Cust'].forEach(rmClear);
    $('#rmList').querySelectorAll('.rm-cb').forEach(c => { c.checked = false; });
    rmSetParty('seller'); rmMethod(); rmHistory(); window.scrollTo(0, 0);
}

function rmMethod() {
    const m = $('#rmMethod').value;
    $('#rmRangeBox').hidden = m !== 'range';
    $('#rmSingleBox').hidden = m !== 'single';
    $('#rmMethodHint').textContent = {
        range: 'Applies from the From date to the To date, inclusive',
        single: 'Applies on the selected date only',
        daily: `Applies today only (${shortDate(todayStr())})`,
        permanent: 'Applies from today until a new rate is set'
    }[m];
    ['From', 'To', 'Date'].forEach(rmClear);
}

// Customer checklist; the current selection is preserved
function refreshRateCustomers() {
    const box = $('#rmList'); if (!box) return;
    const checked = new Set([...box.querySelectorAll('.rm-cb:checked')].map(x => x.value));
    const today = todayStr();
    box.innerHTML = rmPeople().map(s => {
        const r = applicableRate(s.id, today);
        const ts = rmParty === 'seller' && s.type === 'ts';
        return `<label class="rm-check"><input type="checkbox" class="rm-cb" value="${s.id}" ${checked.has(s.id) ? 'checked' : ''}>
            <span class="rm-name">${esc(s.name)}${ts ? '<span class="wk-ts">TS</span>' : ''}</span><em class="rm-cur">${r ? 'Rs. ' + r + (ts ? '/TS' : '') : '—'}</em></label>`;
    }).join('');
    $('#rmNoCust').hidden = rmPeople().length > 0;
    rmSync();
}

function rmSync() {
    const cbs = [...document.querySelectorAll('#rmList .rm-cb')], n = cbs.filter(c => c.checked).length;
    $('#rmAll').checked = cbs.length > 0 && n === cbs.length;
    $('#rmCount').textContent = `${n} / ${cbs.length} ${rmParty === 'buyer' ? 'sellers' : 'customers'} selected`;
}

function rmHistory() {
    const rows = rateStore().slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
    const period = r => r.method === 'range' ? `${shortDate(r.from)} – ${shortDate(r.to)}`
        : r.method === 'permanent' ? `From ${shortDate(r.from)}` : shortDate(r.from);
    $('#rmHistory').innerHTML = rows.length ? rows.map(r => {
        const p = [...db.sellers, ...db.buyers].find(x => x.id === r.personId);
        const tag = r.party === 'buyer' ? 'Seller' : 'Customer';
        return `<tr><td>${p ? esc(p.name) : '(deleted)'}<small class="rm-tag">${tag}</small></td><td><b>Rs. ${r.rate}</b></td><td>${RM_METHODS[r.method] || r.method}</td>
            <td>${period(r)}</td><td>${new Date(r.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</td></tr>`;
    }).join('') : '<tr><td colspan="5" style="text-align:center">No rates applied yet</td></tr>';
}

function rmApply() {
    ['Rate', 'From', 'To', 'Date', 'Cust'].forEach(rmClear);
    const rate = parseFloat($('#rmRate').value), m = $('#rmMethod').value;
    const ids = [...document.querySelectorAll('#rmList .rm-cb:checked')].map(c => c.value);
    let from = '', to = '', ok = true;

    if (!(rate > 0)) { rmErr('Rate', 'Enter a rate (greater than 0)'); ok = false; }
    if (m === 'range') {
        from = $('#rmFrom').value; to = $('#rmTo').value;
        if (!from) { rmErr('From', 'Select a From date'); ok = false; }
        if (!to) { rmErr('To', 'Select a To date'); ok = false; }
        if (from && to && from > to) { rmErr('To', 'To date cannot be before From date'); ok = false; }
    } else if (m === 'single') {
        from = to = $('#rmDate').value;
        if (!from) { rmErr('Date', 'Select a date'); ok = false; }
    } else if (m === 'daily') {
        from = to = todayStr();
    } else {
        from = todayStr();
    }
    if (!ids.length) { rmErr('Cust', `Select at least one ${rmParty === 'buyer' ? 'seller' : 'customer'}`); ok = false; }
    if (!ok) return toast('Please complete the required fields');

    const batch = uid(), stamp = Date.now();
    ids.forEach((id, i) => rateStore().push({
        id: uid(), batch, party: rmParty, personId: id, rate: smR2(rate), method: m, from, to,
        createdAt: new Date(stamp + i).toISOString()
    }));
    save(); render(); rmHistory();

    const when = m === 'range' ? `${shortDate(from)} – ${shortDate(to)}`
        : m === 'permanent' ? `From ${shortDate(from)} (Permanent)` : shortDate(from);
    const msg = `✔ Rs. ${smR2(rate)} / L — ${ids.length} ${rmParty === 'buyer' ? 'seller' : 'customer'}${ids.length > 1 ? 's' : ''} applied (${when})`;
    const done = $('#rmDone'); done.textContent = msg; done.hidden = false;
    toast('Rate applied ✔');
    $('#rmRate').value = '';
    $('#rmList').querySelectorAll('.rm-cb').forEach(c => { c.checked = false; });
    rmSync();
}

function initRatePage() {
    $('#rmTabSeller').addEventListener('click', () => rmSetParty('seller'));
    $('#rmTabBuyer').addEventListener('click', () => rmSetParty('buyer'));
    $('#rmMethod').addEventListener('change', rmMethod);
    $('#rmAll').addEventListener('change', () => {
        const on = $('#rmAll').checked;
        document.querySelectorAll('#rmList .rm-cb').forEach(c => { c.checked = on; });
        rmSync(); rmClear('Cust');
    });
    $('#rmList').addEventListener('change', () => { rmSync(); rmClear('Cust'); });
    ['Rate', 'From', 'To', 'Date'].forEach(n => {
        const el = $('#rm' + n);
        ['input', 'change'].forEach(ev => el.addEventListener(ev, () => rmClear(n)));
    });
    $('#rmApply').addEventListener('click', rmApply);
    $('#rateForm').addEventListener('submit', ev => ev.preventDefault());
    $('#rmFrom').value = $('#rmTo').value = $('#rmDate').value = todayStr();
    rmMethod(); rmHistory();
}

/* ---------- TS Calculator page ---------- */

// Empty or invalid input gives null (no result)
function tsVal(id) {
    const el = $('#' + id); if (!el) return null;
    const v = el.value.trim();
    if (v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
}

function tsCompute() {
    const fat = tsVal('tsFat'), lr = tsVal('tsLR'), vol = tsVal('tsVol');
    const snf = (fat !== null && lr !== null) ? (0.22 * fat) + 0.72 + (0.25 * lr) : null;
    const ts = snf !== null ? (snf + fat) / 13 : null;
    $('#tsSnf').value = snf === null ? '' : snf.toFixed(2);
    $('#tsTs').value = ts === null ? '' : ts.toFixed(2);
    if ($('#tsTotal')) $('#tsTotal').value = (ts === null || vol === null) ? '' : (ts * vol).toFixed(2);
}

function tsClear() {
    ['tsFat', 'tsLR', 'tsVol', 'tsTotal'].forEach(id => { const el = $('#' + id); if (el) el.value = ''; });
    $('#tsSnf').value = ''; $('#tsTs').value = '';
    $('#tsFat').focus();
}

function openTsPage() {
    closeAll(); closeModal();
    showPage('tsPage');
    ['tsFat', 'tsLR', 'tsVol', 'tsTotal'].forEach(id => { const el = $('#' + id); if (el) el.value = ''; });
    $('#tsSnf').value = ''; $('#tsTs').value = '';
    $('#tsFat').focus(); window.scrollTo(0, 0);
}

function initTsPage() {
    ['tsFat', 'tsLR', 'tsVol'].forEach(id => { const el = $('#' + id); if (el) el.addEventListener('input', tsCompute); });
    $('#tsClear').addEventListener('click', tsClear);
    $('#tsForm').addEventListener('submit', ev => ev.preventDefault());
}

/* ---------- Chiller Liter Calculator ---------- */
// Charts live in chiller-data.js (built in) and in this phone's storage (added or corrected by the Admin).
// chiller = { id, name, capacity, chart: { rowStart: [10 litre values for digits 0..9] } }
const CH_KEY = 'cheemaChillers', CH_SEEDED = 'cheemaChillersSeeded';
let chillers = [];
const chBuiltIn = id => typeof CHILLER_DEFAULTS !== 'undefined' && CHILLER_DEFAULTS.some(c => c.id === id);
function chLoad() {
    let saved = [], seeded = null;
    try { saved = JSON.parse(localStorage.getItem(CH_KEY)) || []; } catch (e) { }
    try { seeded = JSON.parse(localStorage.getItem(CH_SEEDED)); } catch (e) { }
    chillers = saved.filter(c => c && c.id && c.name && c.chart);
    // The built-in chillers are added once. After that they are normal chillers: the Admin can edit or delete them.
    if (typeof CHILLER_DEFAULTS !== 'undefined') {
        const done = Array.isArray(seeded) ? seeded : [];
        const fresh = CHILLER_DEFAULTS.filter(d => !done.includes(d.id) && !chillers.some(c => c.id === d.id));
        fresh.forEach(d => chillers.push(JSON.parse(JSON.stringify(d))));
        if (fresh.length || !Array.isArray(seeded)) {
            try { localStorage.setItem(CH_SEEDED, JSON.stringify(CHILLER_DEFAULTS.map(d => d.id))); localStorage.setItem(CH_KEY, JSON.stringify(chillers)); } catch (e) { }
        }
    }
}
// The Admin's changes go to the online table, so every phone shows the same chillers
function chShare() { try { localStorage.setItem('cheemaChillersDirty', String(Date.now()) + Math.random()); } catch (e) { } if (typeof cloud !== 'undefined' && cloud.chSync) cloud.chSync().then(chCloudLine); }
const chAdmin = () => !!session && session.role === 'admin';
// The Record (add button, today's list, weekly record) is for the Admin only
function chApplyRole() {
    const a = chAdmin();
    $('#chAdd').hidden = !a; $('#chToday').hidden = !a; $('#chRecBtn').hidden = !a; $('#chRecWeekBtn').hidden = !a;
    $('#chAdd').parentElement.style.gridTemplateColumns = a ? '1fr 1fr' : '1fr';
}
window.chReload = () => { chLoad(); if (!$('#chillerPage').hidden && !$('#chListView').hidden) chRenderCards(); };
function chSave() {
    try { localStorage.setItem(CH_KEY, JSON.stringify(chillers)); chShare(); return true; }
    catch (e) { toast('Could not save on this phone'); return false; }
}
const chGet = id => chillers.find(c => c.id === id);

// Every reading that has a litre value, in order: [[reading, litres], ...]
function chPoints(c) {
    const out = [];
    Object.keys(c.chart).map(Number).sort((a, b) => a - b).forEach(row => (c.chart[row] || []).forEach((v, i) => { if (v !== null && v !== undefined) out.push([row + i, v]); }));
    return out;
}
// Problems found automatically: blank cells inside the chart, litres going down, or an unusually big jump
function chIssues(c) {
    const pts = chPoints(c), bad = {}, notes = [];
    const steps = pts.slice(1).map((p, i) => p[1] - pts[i][1]).filter(d => d >= 0).sort((a, b) => a - b);
    const med = steps.length ? steps[Math.floor(steps.length / 2)] : 2, maxStep = Math.max(4, med * 3);
    for (let i = 1; i < pts.length; i++) {
        const [pr, pv] = pts[i - 1], [r, v] = pts[i];
        if (v < pv) { bad[r] = bad[pr] = 1; notes.push(`${pr} → ${r}: litres go down (${pv} → ${v})`); }
        else if (v - pv > maxStep && r - pr === 1) { bad[r] = bad[pr] = 1; notes.push(`${pr} → ${r}: big jump (${pv} → ${v})`); }
    }
    if (pts.length) {
        const lo = pts[0][0], hi = pts[pts.length - 1][0], have = new Set(pts.map(p => p[0]));
        for (let r = lo; r <= hi; r++) if (!have.has(r)) { bad[r] = 1; notes.push(`${r}: blank in the chart`); }
    }
    return { bad, notes };
}
function chLookup(c, raw) {
    const s = String(raw).trim();
    if (!s) return { err: 'Enter the deep / scale reading' };
    if (!/^\d+$/.test(s)) return { err: 'Enter a whole number (digits only)' };
    const r = Number(s), pts = chPoints(c);
    if (!pts.length) return { err: 'This chiller has no chart yet' };
    const lo = pts[0][0], hi = pts[pts.length - 1][0];
    if (r < lo || r > hi) return { err: `Reading ${r} is outside the chart (${lo} to ${hi})` };
    const v = (c.chart[Math.floor(r / 10) * 10] || [])[r % 10];
    if (v === null || v === undefined) return { err: `The chart has no clear value for ${r}. Ask the Admin to check the chart.` };
    return { litres: v, warn: !!chIssues(c).bad[r] };
}

const chPhotoUrl = p => (p && !/^(data:|https?:|\/|images\/)/.test(p)) ? 'images/' + p : p;   // older chillers saved only the file name
const chPhoto = c => chPhotoUrl(c.photo || ((typeof CHILLER_DEFAULTS !== 'undefined' && (CHILLER_DEFAULTS.find(d => d.id === c.id) || {}).photo) || ''));
let chCur = null, chTimer = 0;
function chRenderCards() {
    $('#chCards').innerHTML = chillers.map(c => {
        const p = chPhoto(c);
        return `<button type="button" class="ch-card" onclick="chOpen('${c.id}')"${p ? ` style="background-image:url('${esc(p)}')"` : ''}>
            ${p ? '' : '<span class="ch-ph">🧊</span>'}<span class="ch-name">${esc(c.name)}</span></button>`;
    }).join('') || '<p class="note">No chillers yet.</p>';
}
function chShowResult(html, bad) {
    const el = $('#chResult'); el.className = 'ch-result' + (bad ? ' bad' : ''); el.innerHTML = html; el.hidden = false;
}
// Runs while typing: the litres appear as soon as the reading matches the chart (no OK button)
function chCompute(final) {
    clearTimeout(chTimer);
    const c = chCur && chGet(chCur), v = $('#chDeep').value, add = $('#chAdd');
    add.disabled = true;
    if (!c || !v) { $('#chResult').hidden = true; return; }
    const r = chLookup(c, v);
    if (r.err) {
        if (final) chShowResult(`<b>${esc(r.err)}</b>`, true);
        else { $('#chResult').hidden = true; chTimer = setTimeout(() => chCompute(true), 700); }
        return;
    }
    add.disabled = !chAdmin();
    chShowResult(`<b>Volume: ${Number(r.litres).toLocaleString('en-PK')} Liters</b>${r.warn ? '<div class="ch-warn">⚠ This chart value looks unusual. Please ask the Admin to check the chart.</div>' : ''}`);
}

/* ----- Record: every dip that is added is kept, with a total of the litres for the day and the week ----- */
const CHL_KEY = 'cheemaChillerLog';
let chRecWk = '';                                   // Monday of the week shown in the record
const r2 = n => Math.round(n * 100) / 100;
function chLogLoad() { try { const a = JSON.parse(localStorage.getItem(CHL_KEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
const chLogMark = (key, id) => { try { const l = JSON.parse(localStorage.getItem(key)) || []; l.push(id); localStorage.setItem(key, JSON.stringify(l)); } catch (e) { } };
const chLogPush = () => { if (typeof cloud !== 'undefined' && cloud.chLogSync) cloud.chLogSync(); };
window.chLogReload = () => { if (!chAdmin()) return; chRenderToday(); if ($('#chRecView') && !$('#chRecView').hidden) chRecRender(); };
function chLogSave(a) { try { localStorage.setItem(CHL_KEY, JSON.stringify(a)); return true; } catch (e) { toast('Could not save on this phone'); return false; } }
const chTime = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); if (!m) return ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };
const chMonday = ds => { const d = parse(ds); return fmt(addDays(d, -((d.getDay() + 6) % 7))); };
function chLogAdd() {
    if (!chAdmin()) return;
    const c = chCur && chGet(chCur); if (!c) return;
    const r = chLookup(c, $('#chDeep').value); if (r.err) return toast(r.err);
    const now = new Date(), a = chLogLoad();
    a.push({ id: uid(), date: fmt(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, cid: c.id, cname: c.name, reading: Number($('#chDeep').value), litres: r.litres, by: session ? session.user : '' });
    if (!chLogSave(a)) return;
    chLogMark('cheemaChillerLogDirty', a[a.length - 1].id); chLogPush();
    toast(`Added ${r.litres} L to today's record`);
    $('#chDeep').value = ''; $('#chResult').hidden = true; $('#chAdd').disabled = true;
    chRenderToday(); $('#chDeep').focus();
}
const chCanDel = e => session && (session.role === 'admin' || (e.by === session.user && e.date === todayStr()));
async function chLogDel(id) {
    const a = chLogLoad(), e = a.find(x => x.id === id); if (!e || !chCanDel(e)) return;
    if (!(await cloud.ask({ title: 'Delete this record?', text: `${e.cname} · reading ${e.reading} · ${e.litres} L`, ok: 'Delete', cancel: 'Cancel' }))) return;
    if (chLogSave(a.filter(x => x.id !== id))) { chLogMark('cheemaChillerLogDel', id); chLogPush(); toast('Deleted'); chRenderToday(); if (!$('#chRecView').hidden) chRecRender(); }
}
const chRow = e => `<div class="ch-rec-row"><span class="t">${chTime(e.time)}</span><span class="n">Dip: <b class="dp">${e.reading}</b></span><b>${r2(e.litres)} L</b>${chCanDel(e) ? `<button type="button" class="x" title="Delete" onclick="chLogDel('${e.id}')">✕</button>` : '<i></i>'}</div>`;
// entries grouped by chiller: each chiller shows its dips and its own litres total
function chGroups(list) {
    const g = {}; list.forEach(e => (g[e.cname] = g[e.cname] || []).push(e));
    return Object.keys(g).map(n => `<div class="ch-rec-grp"><div class="gh"><span>🧊 ${esc(n)}</span><span>${g[n].length} ${g[n].length === 1 ? 'dip' : 'dips'} · <b>${r2(sum(g[n], e => e.litres))} L</b></span></div>${g[n].map(chRow).join('')}</div>`).join('');
}
function chRenderToday() {
    const el = $('#chToday'); if (!el || !chAdmin()) return;
    const t = todayStr(), list = chLogLoad().filter(e => e.date === t).sort((a, b) => String(a.time).localeCompare(String(b.time)));
    el.innerHTML = `<h4>📒 Today's Record</h4>` + (list.length ? chGroups(list) : '<p class="ch-note">No dips added today.</p>')
        + `<div class="ch-rec-total"><span>Today's total (${list.length} ${list.length === 1 ? 'dip' : 'dips'})</span><b>${r2(sum(list, e => e.litres))} Liters</b></div>`;
    const b = $('#chRecBtn'); if (b) b.textContent = list.length ? `📒 Record · Today ${r2(sum(list, e => e.litres))} L` : '📒 Record';
}
function chRecShow() {
    if (!chAdmin()) return;
    $('#chListView').hidden = true; $('#chCalcView').hidden = true; $('#chRecView').hidden = false;
    chRecWk = chMonday(todayStr()); chRecRender(); window.scrollTo(0, 0); chLogPush();
}
function chRecMove(n) { chRecWk = n === 0 ? chMonday(todayStr()) : fmt(addDays(parse(chRecWk), 7 * n)); chRecRender(); }
function chRecRender() {
    const days = Array.from({ length: 7 }, (_, i) => fmt(addDays(parse(chRecWk), i))), all = chLogLoad();
    const week = all.filter(e => e.date >= days[0] && e.date <= days[6]);
    $('#chRecLabel').textContent = `Monday ${longDate(parse(days[0]))} – Sunday ${longDate(parse(days[6]))}`;
    const dl = d => parse(d).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short' });
    $('#chRecBody').innerHTML = `<section class="wk-sum"><div><small>Week total</small><b>${r2(sum(week, e => e.litres))} L</b></div><div><small>Dips added</small><b>${week.length}</b></div></section>`
        + days.map(d => {
            const list = week.filter(e => e.date === d).sort((a, b) => String(a.time).localeCompare(String(b.time)));
            return `<section class="sm-card ch-rec"><h4>${dl(d)}${d === todayStr() ? ' · Today' : ''}<span>${list.length ? r2(sum(list, e => e.litres)) + ' L' : '—'}</span></h4>${chGroups(list)}</section>`;
        }).join('');
}

function chOpen(id) {
    const c = chGet(id); if (!c) return;
    chCur = id; $('#chTitle').textContent = c.name;
    $('#chListView').hidden = true; $('#chCalcView').hidden = false;
    $('#chDeep').value = ''; $('#chResult').hidden = true; $('#chAdd').disabled = true; chRenderToday();
    $('#chDeep').focus(); window.scrollTo(0, 0);
}
function chBack() {
    chCur = null; clearTimeout(chTimer);
    $('#chCalcView').hidden = true; $('#chRecView').hidden = true; $('#chListView').hidden = false; chRenderToday(); window.scrollTo(0, 0);
}
function openChillerPage() {
    closeAll(); closeModal(); chLoad(); chRenderCards();
    showPage('chillerPage'); chApplyRole(); chBack();
    $('#chManageBtn').hidden = !(session && session.role === 'admin');
}
function initChillerPage() {
    $('#chForm').addEventListener('submit', ev => { ev.preventDefault(); chCompute(true); });
    $('#chDeep').addEventListener('input', ev => { ev.target.value = ev.target.value.replace(/\D/g, '').slice(0, 4); chCompute(false); });
    $('#chClear').addEventListener('click', () => { $('#chDeep').value = ''; $('#chResult').hidden = true; $('#chAdd').disabled = true; $('#chDeep').focus(); });
    $('#chAdd').addEventListener('click', chLogAdd);
}

/* ----- Admin: manage chillers, check/correct charts, import from Excel / CSV ----- */
function chCloudLine() {
    const el = $('#chCloud'); if (!el) return;
    const s = cloud.chStatus;
    el.className = 'ch-sum ' + (s && !s.ok ? 'bad' : s ? 'ok' : '');
    el.innerHTML = (!s ? '☁ Not synced yet' : s.ok ? '☁ Shared online: all phones get this list' : '⚠ Not shared: ' + esc(s.msg)) + ' <button type="button" class="pill" style="margin-left:6px" onclick="chSyncNow()">🔄 Sync now</button>';
}
async function chSyncNow() {
    if (!navigator.onLine) return toast('Internet is needed');
    cloud.noChillers = 0; const el = $('#chCloud'); if (el) el.textContent = '☁ Syncing…';
    try { localStorage.setItem('cheemaChillersDirty', String(Date.now())); } catch (e) { }
    await cloud.chSync(); chCloudLine(); if (cloud.chStatus && cloud.chStatus.ok) toast('Synced');
}
function chManage() {
    if (!session || session.role !== 'admin') return;
    chLoad();
    openModal('🧊 Chillers', `
        <div id="chCloud" class="ch-sum"></div>
        ${chillers.map(c => {
            const n = chPoints(c).length, bad = Object.keys(chIssues(c).bad).length;
            return `<div class="ch-item"><b>${esc(c.name)}</b>
                <small>${Number(c.capacity) || 0} L tank · ${n} chart values · ${bad ? `⚠ ${bad} to check` : '✓ no problems found'}</small>
                <div class="ch-btns">
                    <button onclick="chGrid('${c.id}')">🔍 Check / Edit chart</button>
                    <button onclick="chEdit('${c.id}')">✏️ Details / New chart</button>
                    ${chBuiltIn(c.id) ? `<button onclick="chReset('${c.id}')">↩ Original chart</button>` : ''}
                    <button class="red" onclick="chDelete('${c.id}')">🗑 Delete</button>
                </div></div>`;
        }).join('') || '<p class="note">No chillers yet.</p>'}
        <button class="btn green" onclick="chEdit('')">➕ Add New Chiller</button>
        ${typeof CHILLER_DEFAULTS !== 'undefined' && CHILLER_DEFAULTS.some(d => !chGet(d.id)) ? '<button class="btn ghost" onclick="chRestore()">↩ Bring back the built-in chiller</button>' : ''}
        <p class="ch-note">Charts are shared online with all phones. Open the chart and compare it with the paper chart to check every number.</p>`);
    chCloudLine();
}
function chImportBox() {
    return `<label>Chart from Excel</label>
        <input type="file" id="chFile" accept=".xlsx,.csv,.tsv,.txt" onchange="chPickFile(this)">
        <label>…or paste the cells here</label>
        <textarea id="chText" class="ch-modal-area" placeholder="Copy the cells in Excel and paste here" oninput="chPreview()"></textarea>
        <div id="chInfo" class="ch-sum"></div>
        <p class="ch-note">Excel layout: first column = row start (20, 30, 40 …), then 10 columns for digits 0 to 9 with the litres.<br>Or two columns: reading, litres. Keep blank cells blank.</p>`;
}
let chPhotoNew = null;
function chEdit(id) {
    chPhotoNew = null;
    const c = id ? chGet(id) : null;
    openModal(c ? '✏️ Chiller Details' : '➕ New Chiller', `
        <label>Chiller name</label>
        <input id="chName" type="text" maxlength="40" placeholder="e.g. Pak Cool 1000 Liter" value="${c ? esc(c.name) : ''}">
        <label>Capacity (litres)</label>
        <input id="chCap" type="text" inputmode="numeric" maxlength="6" placeholder="1000" value="${c ? Number(c.capacity) || '' : ''}">
        <label>Photo (optional)</label>
        <input type="file" id="chPhotoFile" accept="image/*" onchange="chPickPhoto(this)">
        ${c ? '<p class="ch-note">To replace the chart, choose an Excel file or paste below. Leave empty to keep the current chart.</p>' : ''}
        ${chImportBox()}
        <button class="btn green" id="chSaveBtn" onclick="chSaveEdit('${id || ''}')">💾 Save</button>
        <button class="btn ghost" onclick="chManage()">Cancel</button>`);
}
async function chSaveEdit(id) {
    const name = $('#chName').value.trim(), cap = Number($('#chCap').value);
    if (!name) return toast('Enter the chiller name');
    if (!(cap > 0)) return toast('Enter the capacity in litres');
    const text = $('#chText').value.trim(), p = text ? chParseText(text) : null;
    if (p && p.err) return toast(p.err);
    if (!id && !p) return toast('Add the chart: choose an Excel file or paste the cells');
    if (id && p && !(await cloud.ask({ title: 'Replace the chart?', text: `The old chart of this chiller will be replaced by ${p.n} new values.`, ok: 'Replace', cancel: 'Cancel' }))) return;
    let c = id ? chGet(id) : null;
    if (!c) { c = { id: 'ch' + uid(), name, capacity: cap, chart: {} }; chillers.push(c); }
    c.name = name; c.capacity = cap; if (p) c.chart = p.chart; if (chPhotoNew) c.photo = chPhotoNew;
    if (chSave()) { toast('Saved'); chManage(); }
}
// Shrink the chosen photo so it is small enough to keep on the phone
function chPickPhoto(input) {
    const f = input.files && input.files[0]; if (!f) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = () => {
        const k = Math.min(1, 800 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        chPhotoNew = cv.toDataURL('image/jpeg', 0.75); URL.revokeObjectURL(url); toast('Photo ready. Press Save.');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Could not read this photo'); };
    img.src = url;
}
async function chDelete(id) {
    const c = chGet(id); if (!c) return;
    if (!(await cloud.ask({ title: 'Delete this chiller?', text: `"${c.name}" and its chart will be removed from every phone.`, ok: 'Delete', cancel: 'Cancel' }))) return;
    chillers = chillers.filter(x => x.id !== id);
    try { const d = JSON.parse(localStorage.getItem('cheemaChillersDel')) || []; d.push(id); localStorage.setItem('cheemaChillersDel', JSON.stringify(d)); } catch (e) { }
    if (chSave()) { toast('Deleted'); chManage(); }
}
// Put the chart that came with the app back (for a built-in chiller)
async function chReset(id) {
    const d = typeof CHILLER_DEFAULTS !== 'undefined' && CHILLER_DEFAULTS.find(x => x.id === id), i = chillers.findIndex(x => x.id === id);
    if (!d || i < 0) return;
    if (!(await cloud.ask({ title: 'Go back to the original chart?', text: 'Your corrections to this chart will be removed and the chart that came with the app is used again.', ok: 'Reset', cancel: 'Cancel' }))) return;
    chillers[i] = JSON.parse(JSON.stringify(d));
    if (chSave()) { toast('Original chart restored'); chManage(); }
}
// Bring back a built-in chiller that was deleted
function chRestore() {
    if (typeof CHILLER_DEFAULTS === 'undefined') return;
    CHILLER_DEFAULTS.forEach(d => { if (!chGet(d.id)) chillers.push(JSON.parse(JSON.stringify(d))); });
    if (chSave()) { toast('Built-in chiller restored'); chManage(); }
}

// Check / correct the chart cell by cell, laid out like the paper chart
function chGrid(id) {
    const c = chGet(id); if (!c) return;
    const rows = Object.keys(c.chart).map(Number).sort((a, b) => a - b), bad = chIssues(c).bad;
    openModal('🔍 ' + c.name, `
        <div id="chSum"></div>
        <p class="ch-note">Compare each row with the paper chart. Tap a number to correct it. A red cell needs checking. Changes are saved automatically.</p>
        <div class="ch-gridwrap"><table class="ch-grid"><thead><tr><th>H</th>${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => `<th>${d}</th>`).join('')}</tr></thead><tbody>
        ${rows.map(r => `<tr><td class="h">${r}</td>${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => {
            const v = (c.chart[r] || [])[d];
            return `<td><input type="text" inputmode="decimal" data-r="${r}" data-d="${d}" value="${v === null || v === undefined ? '' : v}" class="${bad[r + d] || v == null ? 'bad' : ''}" onchange="chCell('${id}',this)"></td>`;
        }).join('')}</tr>`).join('')}
        </tbody></table></div>
        <button class="btn ghost" onclick="chManage()">← Back</button>`);
    chSummary(c);
}
function chSummary(c) {
    const el = $('#chSum'); if (!el) return;
    const { notes } = chIssues(c), n = chPoints(c).length;
    el.innerHTML = notes.length
        ? `<div class="ch-sum bad">⚠ ${notes.length} place(s) to check (${n} values):<ul>${notes.slice(0, 12).map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`
        : `<div class="ch-sum ok">✓ ${n} values, no problems found</div>`;
}
function chCell(id, input) {
    const c = chGet(id); if (!c) return;
    const r = Number(input.dataset.r), d = Number(input.dataset.d), t = input.value.trim();
    if (t !== '' && !/^\d+(\.\d+)?$/.test(t)) { toast('Numbers only'); input.value = (c.chart[r][d] ?? ''); return; }
    c.chart[r] = (c.chart[r] || new Array(10).fill(null)).slice();
    c.chart[r][d] = t === '' ? null : Number(t);
    chSave(); chSummary(c);
    const bad = chIssues(c).bad;
    document.querySelectorAll('.ch-grid input').forEach(i => { i.classList.toggle('bad', !!bad[Number(i.dataset.r) + Number(i.dataset.d)] || i.value === ''); });
}

// Reading an Excel (.xlsx) file in the browser: it is a zip file, so unzip the first sheet ourselves
async function chXlsxRows(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf), td = new TextDecoder();
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('zip');
    const cnt = dv.getUint16(e + 10, true), files = {};
    let p = dv.getUint32(e + 16, true);
    for (let i = 0; i < cnt && dv.getUint32(p, true) === 0x02014b50; i++) {
        const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
        files[td.decode(u8.subarray(p + 46, p + 46 + nl))] = { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
        p += 46 + nl + xl + cl;
    }
    const read = async name => {
        const f = files[name]; if (!f) return null;
        const s = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true), data = u8.subarray(s, s + f.size);
        if (f.method === 0) return td.decode(data);
        const ds = new DecompressionStream('deflate-raw'), w = ds.writable.getWriter();
        w.write(data); w.close();
        return td.decode(await new Response(ds.readable).arrayBuffer());
    };
    const sheetName = Object.keys(files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0]))[0];
    if (!sheetName) throw new Error('sheet');
    const parser = new DOMParser(), shared = [];
    const ssx = await read('xl/sharedStrings.xml');
    if (ssx) parser.parseFromString(ssx, 'application/xml').querySelectorAll('si').forEach(si => shared.push([...si.querySelectorAll('t')].map(t => t.textContent).join('')));
    const doc = parser.parseFromString(await read(sheetName), 'application/xml'), rows = [];
    doc.querySelectorAll('row').forEach(row => {
        const arr = [];
        row.querySelectorAll('c').forEach(c => {
            const ref = c.getAttribute('r') || '', letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
            let col = 0; for (const ch of letters) col = col * 26 + ch.charCodeAt(0) - 64;
            const v = c.querySelector('v'), t = c.getAttribute('t');
            let val = '';
            if (t === 's') val = v ? shared[Number(v.textContent)] || '' : '';
            else if (t === 'inlineStr') val = [...c.querySelectorAll('t')].map(x => x.textContent).join('');
            else if (v) val = v.textContent;
            arr[Math.max(col - 1, 0)] = val;
        });
        rows.push(Array.from(arr, x => x === undefined ? '' : x));
    });
    return rows;
}
async function chPickFile(input) {
    const f = input.files && input.files[0]; if (!f) return;
    try {
        let rows;
        if (/\.xlsx$/i.test(f.name)) rows = await chXlsxRows(await f.arrayBuffer());
        else if (/\.xls$/i.test(f.name)) return toast('Old .xls files are not supported. Save as .xlsx or CSV.');
        else rows = (await f.text()).split(/\r?\n/).map(l => chSplit(l));
        $('#chText').value = rows.map(r => r.join('\t')).join('\n');
        chPreview();
    } catch (e) { toast('Could not read this file. Try copy and paste instead.'); }
}
function chSplit(line) { const d = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ','; return line.split(d).map(x => x.trim()); }

// Excel text (tab / comma separated) -> chart. Grid rows: rowStart + 10 digits. List rows: reading, litres.
function chParseText(text) {
    const chart = {}, num = /^\d+(\.\d+)?$/;
    const put = (r, v) => { const row = Math.floor(r / 10) * 10; chart[row] = chart[row] || new Array(10).fill(null); chart[row][r % 10] = v; };
    let n = 0;
    for (const line of text.split(/\r?\n/)) {
        const c = chSplit(line);
        if (!c.length || !/^\d+$/.test(c[0])) continue;
        if (c.length >= 11) {
            const start = Number(c[0]), vals = c.slice(1, 11);
            if (start === 0 && vals.every((v, i) => Number(v) === i)) continue;      // header row 0 1 2 … 9
            if (start % 10) return { err: `Row "${c[0]}": the first number must be 10, 20, 30 …` };
            vals.forEach((v, i) => { if (num.test(v)) { put(start + i, Number(v)); n++; } });
        } else if (c.length >= 2 && num.test(c[1])) { put(Number(c[0]), Number(c[1])); n++; }
    }
    return n ? { chart, n } : { err: 'No chart numbers found. Check the layout described below the box.' };
}
function chPreview() {
    const el = $('#chInfo'), t = $('#chText').value.trim();
    if (!el) return;
    if (!t) { el.textContent = ''; el.className = 'ch-sum'; return; }
    const p = chParseText(t);
    if (p.err) { el.className = 'ch-sum bad'; el.textContent = p.err; return; }
    const pts = chPoints({ chart: p.chart }), probs = chIssues({ chart: p.chart }).notes.length;
    el.className = 'ch-sum ' + (probs ? 'bad' : 'ok');
    el.textContent = `Found ${p.n} values, readings ${pts[0][0]} to ${pts[pts.length - 1][0]}` + (probs ? `. ⚠ ${probs} place(s) to check after saving.` : '. ✓ Looks fine.');
}

/* ---------- Payment Management page ---------- */
// db.advances = [{ id, type: 'add' | 'cut', personId, amount, date, note, createdAt, settleKey? }]
// db.settled  = { weekStart: { at, ded: { sellerId: deducted }, adv: { sellerId: advance before settling } } }
// A farmer's advance balance is s.advance; net pay = amount − advance (never below 0)
let pmOffset = 0;
const advStore = () => (db.advances = db.advances || []);
const settleStore = () => (db.settled = db.settled || {});

function pmWeek(off = pmOffset) {
    const base = parse(weekStart(todayStr(), nowShift()));
    const start = addDays(base, off * 7), end = addDays(start, 7), key = fmt(start);
    return { start, end, key, label: `Monday evening – Monday morning · ${longDate(start)} – ${longDate(end)}`, test: e => weekStart(e.date, e.shift) === key };
}

const pmHasRate = e => e.amount > 0 || e.rate > 0 || applicableRate(e.personId, e.date, e.shift) !== null;

// Per farmer: milk, amount, advance, deduction (min of advance and amount), net, and advance left for next week
function pmData(off = pmOffset) {
    const w = pmWeek(off), st = settleStore()[w.key];
    const rows = liveList(db.entries).filter(e => e.type === 'buy' && w.test(e));
    const data = db.sellers.map(s => {
        const mine = rows.filter(e => e.personId === s.id);
        const litres = sum(mine, e => e.litres);
        // TS customers are paid on Total Solids (TS × rate), so their TS is shown next to the litres
        const ts = smR2(sum(mine, e => buyTs(e)));
        const amount = smR2(sum(mine, custAmount));
        const unrated = mine.filter(e => !pmHasRate(e)).length;
        // A settled week uses the advance and deduction saved at settlement
        const adv = st ? smR2(st.adv ? (st.adv[s.id] || 0) : (st.ded[s.id] || 0)) : smR2(+s.advance || 0);
        const cut = st ? smR2(st.ded[s.id] || 0) : smR2(Math.min(adv, amount));
        const rate = applicableRate(s.id, todayStr()) || 0;
        return { s, litres, ts, rate, amount, unrated, adv, cut, net: smR2(amount - cut), left: smR2(adv - cut) };
    });
    return { w, st, data };
}

const pmN = n => (Math.round(n * 100) / 100).toLocaleString('en-PK');

function pmErr(name, msg) { $('#pm' + name).classList.add('invalid'); $('#pmErr' + name).textContent = msg; }
function pmClear(name) { $('#pm' + name).classList.remove('invalid'); $('#pmErr' + name).textContent = ''; }

function openPayPage() {
    closeAll(); closeModal();
    showPage('payPage');
    pmOffset = 0;
    ['AdvAmount', 'AdvNote'].forEach(n => { $('#pm' + n).value = ''; });
    $('#pmAdvDate').value = todayStr();
    $('#pmAdvSeller').value = '';
    ['AdvSeller', 'AdvAmount', 'AdvDate'].forEach(pmClear);
    renderPay(); pmAdvHint(); window.scrollTo(0, 0);
}

function renderPay() {
    if ($('#payPage').hidden) return;
    const { w, st, data } = pmData();
    const tMilk = sum(data, d => d.litres), tAmt = sum(data, d => d.amount), tAdv = sum(data, d => d.adv), tNet = sum(data, d => d.net);

    $('#pmRange').textContent = w.label;
    ['pmPrev', 'pmCur', 'pmNext'].forEach(id => $('#' + id).classList.remove('active'));
    $('#' + (pmOffset === 0 ? 'pmCur' : pmOffset < 0 ? 'pmPrev' : 'pmNext')).classList.add('active');
    $('#pmNet').textContent = money(tNet);
    $('#pmNet2').textContent = money(tNet);
    $('#pmStatus').textContent = st ? `✔ Settled · ${new Date(st.at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}` : 'Net payable · week is open';
    $('#pmMilk').textContent = lit(tMilk);
    $('#pmAmount').textContent = money(tAmt);
    $('#pmCut').textContent = money(tAdv);

    $('#pmBody').innerHTML = data.length ? data.map(d => `<tr class="${d.litres || d.adv ? '' : 'pm-zero'}">
        <td><b>${esc(d.s.name)}</b>${d.ts > 0 ? `<small class="pm-sub">TS: ${pmN(d.ts)} · Rs. ${pmN(d.rate)} per TS</small>` : ''}${d.left > 0 ? `<small class="pm-sub">Remaining for next week: ${money(d.left)}</small>` : ''}${d.unrated ? `<small class="pm-warn">⚠ ${d.unrated} entries have no rate</small>` : ''}</td>
        <td>${pmN(d.litres)}</td><td>${pmN(d.amount)}</td><td>${pmN(d.adv)}</td><td><b>${pmN(d.net)}</b></td></tr>`).join('')
        : '<tr><td colspan="5" style="text-align:center">Add a customer first</td></tr>';
    $('#pmFoot').innerHTML = data.length ? `<tr><th>Total</th><th>${pmN(tMilk)}</th><th>${pmN(tAmt)}</th><th>${pmN(tAdv)}</th><th>${pmN(tNet)}</th></tr>` : '';

    const bad = sum(data, d => d.unrated);
    $('#pmWarn').hidden = !bad;
    $('#pmWarnText').textContent = `⚠ ${bad} ${bad === 1 ? 'entry has' : 'entries have'} no rate set and counted as Rs. 0.`;
    $('#pmSettle').textContent = st ? '↩ Undo Settle' : '✔ Week Settle';

    const cur = $('#pmAdvSeller').value;
    $('#pmAdvSeller').innerHTML = '<option value="">-- Select farmer --</option>' + liveSellers().map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    $('#pmAdvSeller').value = db.sellers.some(s => s.id === cur) ? cur : '';

    const hist = advStore().slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 25);
    $('#pmHistory').innerHTML = hist.length ? hist.map(a => {
        const p = db.sellers.find(x => x.id === a.personId);
        return `<tr><td>${shortDate(a.date)}</td><td>${p ? esc(p.name) : '(deleted)'}${a.note ? `<small class="pm-sub">${esc(a.note)}</small>` : ''}</td>
            <td><span class="badge ${a.type === 'add' ? 'buy' : 'sell'}">${a.type === 'add' ? 'Advance' : 'Cut'}</span></td>
            <td><b>${a.type === 'add' ? '+' : '−'}${money(a.amount)}</b></td>
            <td>${a.type === 'add' ? `<button type="button" class="del" onclick="pmDelAdv('${a.id}')">✕</button>` : ''}</td></tr>`;
    }).join('') : '<tr><td colspan="5" style="text-align:center">No advances yet</td></tr>';
}

function pmAdvHint() {
    const s = db.sellers.find(x => x.id === $('#pmAdvSeller').value);
    $('#pmAdvBal').textContent = s ? `Advance balance: ${money(s.advance || 0)}` : '';
}

function pmAdvAdd() {
    ['AdvSeller', 'AdvAmount', 'AdvDate'].forEach(pmClear);
    const s = db.sellers.find(x => x.id === $('#pmAdvSeller').value);
    const amt = parseFloat($('#pmAdvAmount').value), date = $('#pmAdvDate').value;
    const note = $('#pmAdvNote').value.trim();
    let ok = true;
    if (!s) { pmErr('AdvSeller', 'Select a farmer'); ok = false; }
    if (!(amt > 0)) { pmErr('AdvAmount', 'Enter an advance amount (greater than 0)'); ok = false; }
    if (!date) { pmErr('AdvDate', 'Select a date'); ok = false; }
    if (!ok) return;

    s.advance = smR2((+s.advance || 0) + amt);
    advStore().push({ id: uid(), type: 'add', personId: s.id, amount: smR2(amt), date, note, createdAt: new Date().toISOString() });
    save(); render();
    ['AdvAmount', 'AdvNote'].forEach(n => { $('#pm' + n).value = ''; });
    pmAdvHint();
    toast(`${money(amt)} advance added for ${s.name} ✔`);
}

function pmDelAdv(id) {
    const a = advStore().find(x => x.id === id);
    if (!a || a.type !== 'add') return;
    if (!confirm('Delete this advance? The advance balance will be reduced accordingly.')) return;
    const s = db.sellers.find(x => x.id === a.personId);
    if (s) s.advance = Math.max(0, smR2((+s.advance || 0) - a.amount));
    db.advances = advStore().filter(x => x.id !== id);
    save(); render(); pmAdvHint(); toast('Advance deleted');
}

// A week can be settled only once; Undo restores the previous advances
function pmSettle() {
    const { w, st, data } = pmData();
    if (st) {
        if (!confirm('Undo this settlement? Deducted advances will be returned to the farmer balances.')) return;
        Object.entries(st.ded).forEach(([id, amt]) => {
            const s = db.sellers.find(x => x.id === id); if (s) s.advance = smR2((+s.advance || 0) + amt);
        });
        db.advances = advStore().filter(a => a.settleKey !== w.key);
        delete db.settled[w.key];
        save(); render(); pmAdvHint(); return toast('Settlement undone');
    }
    const cuts = data.filter(d => d.cut > 0);
    const msg = cuts.length
        ? `Settle this week? ${money(sum(cuts, d => d.cut))} of advance will be deducted for ${cuts.length} farmer${cuts.length === 1 ? '' : 's'}; any remaining advance carries over to next week.`
        : 'Settle this week? No advance will be deducted.';
    if (!confirm(msg)) return;
    const ded = {}, adv = {};
    data.forEach(d => { if (d.adv > 0) adv[d.s.id] = d.adv; });
    cuts.forEach(d => {
        ded[d.s.id] = d.cut;
        d.s.advance = Math.max(0, smR2((+d.s.advance || 0) - d.cut));
        advStore().push({ id: uid(), type: 'cut', personId: d.s.id, amount: d.cut, date: todayStr(), note: 'Deducted from weekly payment', settleKey: w.key, createdAt: new Date().toISOString() });
    });
    settleStore()[w.key] = { at: new Date().toISOString(), ded, adv };
    save(); render(); pmAdvHint(); toast('Week settled ✔');
}

function initPayPage() {
    $('#pmPrev').addEventListener('click', () => { pmOffset--; renderPay(); });
    $('#pmCur').addEventListener('click', () => { pmOffset = 0; renderPay(); });
    $('#pmNext').addEventListener('click', () => { pmOffset++; renderPay(); });
    $('#pmPrint').addEventListener('click', () => window.print());
    $('#pmSettle').addEventListener('click', pmSettle);
    $('#pmAdvAdd').addEventListener('click', pmAdvAdd);
    $('#pmAdvSeller').addEventListener('change', () => { pmClear('AdvSeller'); pmAdvHint(); });
    ['AdvAmount', 'AdvDate'].forEach(n => ['input', 'change'].forEach(ev => $('#pm' + n).addEventListener(ev, () => pmClear(n))));
    $('#pmAdvForm').addEventListener('submit', ev => ev.preventDefault());
}


/* ---------- Init ---------- */
$('#prevWeek').onclick = () => { view = { mode: 'week', offset: view.mode === 'week' ? view.offset - 1 : -1 }; render(); };
$('#nextWeek').onclick = () => { view = { mode: 'week', offset: view.mode === 'week' ? view.offset + 1 : 1 }; render(); };
$('#curWeek').onclick = () => { view = { mode: 'week', offset: 0 }; render(); };
$('#thisMonth').onclick = () => { view = { mode: 'month', offset: 0 }; render(); };
$('#todayBtn').onclick = () => { view = { mode: 'today', offset: 0 }; render(); };
$('#prevDay').onclick = () => { view = { mode: 'today', offset: (view.mode === 'today' ? view.offset : 0) - 1 }; render(); };
$('#nextDay').onclick = () => { view = { mode: 'today', offset: Math.min(0, (view.mode === 'today' ? view.offset : 0) + 1) }; render(); };
$('#searchBox').addEventListener('input', renderEntries);
initSellPage();
initRatePage();
initTsPage();
initChillerPage();
initPayPage();

render();


/* ---------- Employees ---------- */

// db.employees = [{ id, empId, name, phone, username, salt, passHash, shift, customers[], joined, status, createdAt, updatedAt }]
const empStore = () => (db.employees = db.employees || []);
const EMP_SHIFTS = { morning: 'Morning', evening: 'Evening', both: 'Both (Morning + Evening)', afternoon: 'Afternoon only', all: 'All (Morning + Evening + Afternoon)' };
let empBusy = false;

const toHex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const fromHex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));

function nextEmpId() {
    const max = empStore().reduce((m, e) => Math.max(m, parseInt(String(e.empId).replace(/\D/g, ''), 10) || 0), 0);
    return 'EMP-' + String(max + 1).padStart(3, '0');
}

// Passwords are stored as salted PBKDF2 (SHA-256) hashes
async function hashPw(pw, saltHex) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(saltHex), iterations: 100000, hash: 'SHA-256' }, key, 256);
    return toHex(new Uint8Array(bits));
}

function empErr(n, msg) { $('#emp' + n).classList.add('invalid'); $('#empErr' + n).textContent = msg; }
function empCounterToggle() {
    const on = $('#empCounter').checked;
    $('#empCustField').hidden = on;
    if (on) { $('#empShift').value = 'all'; }
    $('#empShift').disabled = on;
}

function empClear(n) {
    const el = $('#emp' + n), er = $('#empErr' + n);
    if (el) el.classList.remove('invalid');
    if (er) er.textContent = '';
}

function empModal() {
    const list = empStore();
    openModal('🧑‍💼 Employees', `
        <div class="form-hero"><span>🧑‍💼</span><div><b>Register a New Employee</b><p>Login details, shift and assigned customers</p></div></div>
        <form id="empForm" class="seller-form" onsubmit="addEmployee(event); return false;" novalidate>
            <div class="field"><label for="empId">Employee ID</label>
                <input id="empId" value="${nextEmpId()}" readonly></div>
            <div class="field"><label for="empName">Employee Name <i>*</i></label>
                <input id="empName" placeholder="Employee's name" autocomplete="off" oninput="empClear('Name')">
                <small class="err" id="empErrName"></small></div>
            <div class="field"><label for="empUser">Username <i>*</i></label>
                <input id="empUser" placeholder="e.g. ali_01" autocomplete="off" autocapitalize="none" oninput="empClear('User')">
                <small class="err" id="empErrUser"></small></div>
            <div class="field"><label for="empPass">Password <i>*</i></label>
                <input id="empPass" type="password" placeholder="At least 6 characters" autocomplete="new-password" oninput="empClear('Pass')">
                <small class="err" id="empErrPass"></small></div>
            <div class="field"><label for="empShift">Assigned Shift <i>*</i></label>
                <select id="empShift" onchange="empClear('Shift')">
                    <option value="">-- Select shift --</option>
                    ${Object.entries(EMP_SHIFTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
                </select>
                <small class="err" id="empErrShift"></small></div>
            <div class="field"><label for="empJoin">Joining Date <i>*</i></label>
                <input id="empJoin" type="date" value="${todayStr()}" oninput="empClear('Join')">
                <small class="err" id="empErrJoin"></small></div>
            <div class="field"><label for="empStatus">Account Status</label>
                <select id="empStatus"><option value="active">Active</option><option value="inactive">Inactive</option></select></div>

            <div class="field"><label class="rm-check" style="gap:8px"><input type="checkbox" id="empCounter" onchange="empCounterToggle()"><span class="rm-name"><b>Counter / Shop account</b><br><small>Can enter milk of ALL customers (TS and normal) and the trips of ALL employees. Cannot see rates or money.</small></span></label></div>
            <div class="field" id="empCustField"><label>Assigned Customers <i>*</i></label>
                ${liveSellers().length ? `
                <input id="empSearch" type="search" placeholder="🔍 Customer search..." autocomplete="off" oninput="empFilter()">
                <div class="rm-box">
                    <label class="rm-check rm-all"><input type="checkbox" id="empAll" onchange="empSelectAll(this.checked)"><span class="rm-name">Select All</span></label>
                    <div class="rm-list" id="empList">
                        ${liveSellers().map(s => `<label class="rm-check" data-name="${esc(s.name.toLowerCase())}">
                            <input type="checkbox" class="emp-cb" value="${s.id}" onchange="empSync()"><span class="rm-name">${esc(s.name)}${s.type === 'ts' ? ' <span class="ts-tag">TS</span>' : ''}</span></label>`).join('')}
                    </div>
                </div>
                <small class="emp-hint" id="empCount">0 / ${liveSellers().length} customers selected</small>`
                : '<small class="emp-hint">No customers saved yet. Add a customer first.</small>'}
                <small class="err" id="empErrCust"></small></div>

            <button type="submit" class="btn" id="empSave">➕ Add Employee</button>
        </form>

        <h4 class="list-title">Saved Employees (${list.length})</h4>
        <div class="table-wrap"><table>
            <tr><th>ID</th><th>Name</th><th>Shift</th><th>Customers</th><th>Status</th><th>Actions</th></tr>
            ${list.map(e => `<tr><td>${esc(e.empId)}</td><td>${esc(e.name)}${e.counter ? ' <span class="ts-tag">Counter</span>' : ''}</td><td>${esc(EMP_SHIFTS[e.shift] || '-')}</td>
                <td>${e.counter ? 'All' : e.customers.filter(id => db.sellers.some(s => s.id === id)).length}</td>
                <td><button type="button" class="badge ${e.status === 'active' ? 'buy' : 'sell'}" style="border:0;cursor:pointer" onclick="empToggle('${e.id}')">${e.status === 'active' ? 'Active' : 'Inactive'}</button></td>
                <td class="emp-actions"><button type="button" class="mini-btn" onclick="empEditModal('${e.id}')">✏️ Edit</button>
                <button type="button" class="mini-btn danger" onclick="empRemove('${e.id}')">🗑️ Remove</button></td></tr>`).join('')
            || '<tr><td colspan="6">No employees yet</td></tr>'}
        </table></div>`);
}

function empFilter() {
    const q = $('#empSearch').value.trim().toLowerCase();
    document.querySelectorAll('#empList .rm-check').forEach(l => { l.style.display = l.dataset.name.includes(q) ? '' : 'none'; });
}
function empSelectAll(on) {
    document.querySelectorAll('#empList .rm-check').forEach(l => {
        if (l.style.display !== 'none') l.querySelector('.emp-cb').checked = on;
    });
    empSync();
}
function empSync() {
    const cbs = [...document.querySelectorAll('#empList .emp-cb')], n = cbs.filter(c => c.checked).length;
    $('#empAll').checked = cbs.length > 0 && n === cbs.length;
    $('#empCount').textContent = `${n} / ${cbs.length} customers selected`;
    empClear('Cust');
}

function empToggle(id) {
    const e = empStore().find(x => x.id === id); if (!e) return;
    const to = e.status === 'active' ? 'inactive' : 'active';
    if (!confirm(`Set ${e.name} as ${to === 'active' ? 'Active' : 'Inactive'}?`)) return;
    cloud.emp.setStatus(e.id, to).then(() => { empModal(); toast(`${e.name} is now ${to === 'active' ? 'Active' : 'Inactive'}`); })
        .catch(err => toast(err.message || 'Could not change the status'));
}

async function addEmployee(ev) {
    ev.preventDefault();
    if (empBusy) return;
    ['Name', 'User', 'Pass', 'Shift', 'Join', 'Cust'].forEach(empClear);
    const name = $('#empName').value.trim().replace(/\s+/g, ' ');
    const username = $('#empUser').value.trim().toLowerCase();
    const pass = $('#empPass').value;
    const shift = $('#empCounter').checked ? 'all' : $('#empShift').value, joined = $('#empJoin').value, status = $('#empStatus').value;
    const counter = $('#empCounter').checked;
    const customers = counter ? [] : [...document.querySelectorAll('#empList .emp-cb:checked')].map(c => c.value);
    let ok = true;

    if (name.length < 2) { empErr('Name', 'Enter the employee\'s name'); ok = false; }
    if (!/^[a-z0-9_]{3,20}$/.test(username)) { empErr('User', '3–20 characters: letters, numbers or _ only'); ok = false; }
    else if (empStore().some(e => e.username === username)) { empErr('User', 'This username is already taken'); ok = false; }
    if (pass.length < 6) { empErr('Pass', 'Password must be at least 6 characters'); ok = false; }
    if (!shift) { empErr('Shift', 'Select a shift'); ok = false; }
    if (!joined) { empErr('Join', 'Select a joining date'); ok = false; }
    if (!counter && !customers.length) { empErr('Cust', 'Select at least one customer'); ok = false; }
    if (!ok) return toast('Please complete the required fields');
    if (!navigator.onLine) return toast('Internet is needed to add an employee');

    empBusy = true; $('#empSave').disabled = true;
    try {
        await cloud.emp.create({ name, username, password: pass, shift, joined, status, customers, counter, editPast: empPastAll() });
        empModal(); toast(`${name} added ✔`);
    } catch (err) {
        toast(err.message || 'Could not save the employee');
    } finally { empBusy = false; }
}

/* ---------- Edit / remove employee ---------- */
function empEditModal(id) {
    const e = empStore().find(x => x.id === id); if (!e) return;
    openModal('✏️ Edit Employee', `
        <div class="form-hero"><span>🧑‍💼</span><div><b>${esc(e.name)}</b><p>${esc(e.empId)}</p></div></div>
        <form id="empForm" class="seller-form" onsubmit="empUpdate(event, '${e.id}'); return false;" novalidate>
            <div class="field"><label for="empId">Employee ID</label><input id="empId" value="${esc(e.empId)}" readonly></div>
            <div class="field"><label for="empName">Employee Name <i>*</i></label>
                <input id="empName" value="${esc(e.name)}" autocomplete="off" oninput="empClear('Name')"><small class="err" id="empErrName"></small></div>
            
            <div class="field"><label for="empUser">Username <i>*</i></label>
                <input id="empUser" value="${esc(e.username)}" readonly autocomplete="off" autocapitalize="none" oninput="empClear('User')"><small class="err" id="empErrUser"></small></div>
            <div class="field"><label for="empPass">New Password</label>
                <input id="empPass" type="password" placeholder="Leave blank to keep the current password" autocomplete="new-password" oninput="empClear('Pass')"><small class="err" id="empErrPass"></small></div>
            <div class="field"><label for="empShift">Assigned Shift <i>*</i></label>
                <select id="empShift" onchange="empClear('Shift')">${Object.entries(EMP_SHIFTS).map(([k, v]) => `<option value="${k}" ${e.shift === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
                <small class="err" id="empErrShift"></small></div>
            <div class="field"><label for="empJoin">Joining Date <i>*</i></label>
                <input id="empJoin" type="date" value="${esc(e.joined || todayStr())}" oninput="empClear('Join')"><small class="err" id="empErrJoin"></small></div>
            <div class="field"><label for="empStatus">Account Status</label>
                <select id="empStatus"><option value="active" ${e.status === 'active' ? 'selected' : ''}>Active</option><option value="inactive" ${e.status !== 'active' ? 'selected' : ''}>Inactive</option></select></div>
            <div class="field"><label class="rm-check" style="gap:8px"><input type="checkbox" id="empCounter" ${e.counter ? 'checked' : ''} onchange="empCounterToggle()"><span class="rm-name"><b>Counter / Shop account</b><br><small>Can enter milk of ALL customers (TS and normal) and the trips of ALL employees. Cannot see rates or money.</small></span></label></div>
            <div class="field" id="empCustField"><label>Assigned Customers <i>*</i></label>
                <input id="empSearch" type="search" placeholder="🔍 Customer search..." autocomplete="off" oninput="empFilter()">
                <div class="rm-box">
                    <label class="rm-check rm-all"><input type="checkbox" id="empAll" onchange="empSelectAll(this.checked)"><span class="rm-name">Select All</span></label>
                    <div class="rm-list" id="empList">
                        ${liveSellers().map(s => `<label class="rm-check" data-name="${esc(s.name.toLowerCase())}">
                            <input type="checkbox" class="emp-cb" value="${s.id}" ${(e.customers || []).includes(s.id) ? 'checked' : ''} onchange="empSync()"><span class="rm-name">${esc(s.name)}${s.type === 'ts' ? ' <span class="ts-tag">TS</span>' : ''}</span></label>`).join('')}
                    </div>
                </div>
                <small class="emp-hint" id="empCount"></small><small class="err" id="empErrCust"></small></div>
            <button type="submit" class="btn" id="empSave">💾 Save Changes</button>
            <button type="button" class="btn ghost" onclick="empModal()">Cancel</button>
        </form>`);
    empSync(); empCounterToggle();
}

async function empUpdate(ev, id) {
    ev.preventDefault();
    if (empBusy) return;
    const e = empStore().find(x => x.id === id); if (!e) return;
    ['Name', 'User', 'Pass', 'Shift', 'Join', 'Cust'].forEach(empClear);
    const name = $('#empName').value.trim().replace(/\s+/g, ' ');
    const username = $('#empUser').value.trim().toLowerCase();
    const pass = $('#empPass').value;
    const counter = $('#empCounter').checked;
    const customers = counter ? [] : [...document.querySelectorAll('#empList .emp-cb:checked')].map(c => c.value);
    let ok = true;
    if (name.length < 2) { empErr('Name', 'Enter the employee\'s name'); ok = false; }
    if (!/^[a-z0-9_]{3,20}$/.test(username)) { empErr('User', '3–20 characters: letters, numbers or _ only'); ok = false; }
    else if (username !== e.username) { empErr('User', 'Username cannot be changed'); ok = false; }
    if (pass && pass.length < 6) { empErr('Pass', 'Password must be at least 6 characters'); ok = false; }
    if (!$('#empJoin').value) { empErr('Join', 'Select a joining date'); ok = false; }
    if (!counter && !customers.length) { empErr('Cust', 'Select at least one customer'); ok = false; }
    if (!ok) return toast('Please complete the required fields');
    if (!navigator.onLine) return toast('Internet is needed to edit an employee');
    empBusy = true; $('#empSave').disabled = true;
    try {
        await cloud.emp.update(id, { name, customers, password: pass, shift: counter ? 'all' : $('#empShift').value, joined: $('#empJoin').value, status: $('#empStatus').value, counter });
        empModal(); toast(`${name} updated ✔`);
    } catch (err) {
        toast(err.message || 'Could not save the changes');
    } finally { empBusy = false; }
}

function empRemove(id) {
    const e = empStore().find(x => x.id === id); if (!e) return;
    if (!confirm(`Remove ${e.name}? Their milk entries stay saved, but they will no longer be able to log in.`)) return;
    cloud.emp.remove(e.id).then(() => { empModal(); toast(`${e.name} removed`); }).catch(err => toast(err.message || 'Could not remove'));
}

actions.addEmployee = empModal;
/* ---------- Total Collection page ---------- */

const TC_COLS = { morning: '🌅 Morning (L)', afternoon: '☀️ Afternoon (L)', evening: '🌇 Evening (L)' };
const TC_SHIFT_NAMES = { all: 'All Shifts', morning: 'Morning', evening: 'Evening' };
const tc = { view: { mode: 'week', offset: 0 }, shift: 'all', q: '' };
const tcN = n => (Math.round(n * 100) / 100).toLocaleString('en-PK');

(function () {
    const pg = document.createElement('main');
    pg.className = 'container sell-page'; pg.id = 'tcPage'; pg.hidden = true;
    pg.innerHTML = `
        <div class="sm-top">
            <button type="button" class="sm-back" id="tcBack">← Dashboard</button>
            <h2>🥛 Total Milk Collection</h2>
        </div>

        <section class="sm-hero">
            <div>
                <p>Total Collection</p>
                <h3 id="tcHeroTotal">0 L</h3>
                <small id="tcHeroSub"></small>
            </div>
            <div class="sm-hero-icon">🥛</div>
        </section>

        <section class="sm-card">
            <h4 class="sm-legend">Period</h4>
            <div class="nav-row" style="margin:10px 0 0">
                <button type="button" class="pill" data-tcview="prev">← Previous Week</button>
                <button type="button" class="pill" data-tcview="cur">Current Week</button>
                <button type="button" class="pill" data-tcview="next">Next Week →</button>
                <button type="button" class="pill" data-tcview="month">This Month</button>
                <button type="button" class="pill" data-tcview="today">Today</button>
            </div>
            <div class="nav-row day-nav" id="tcDayNav" style="margin:10px 0 0">
                <button type="button" class="pill" data-tcview="prevday">← Previous Day</button>
                <button type="button" class="pill" data-tcview="nextday">Next Day →</button>
            </div>
            <p class="range-label tc-range" id="tcRangeLabel"></p>
            <h4 class="sm-legend">Shift</h4>
            <div class="nav-row" style="margin:10px 0 0">
                <button type="button" class="pill" data-tcshift="all">All Shifts</button>
                <button type="button" class="pill" data-tcshift="morning">🌅 Morning</button>
                <button type="button" class="pill" data-tcshift="evening">🌇 Evening</button>
            </div>

            <div class="sm-field">
                <label for="tcSearch">Search Customer</label>
                <input id="tcSearch" type="search" placeholder="🔍 Search customer name..." autocomplete="off">
            </div>
        </section>

        <section class="sm-card">
            <h4 class="sm-legend">Customer-wise Milk</h4>
            <div class="table-wrap">
                <table class="tc-table">
                    <thead id="tcHead"></thead>
                    <tbody id="tcBody"></tbody>
                    <tfoot id="tcFoot"></tfoot>
                </table>
            </div>
        </section>`;
    document.querySelector('.bottom-nav').before(pg);
    PAGES.push('tcPage');
})();

const tcRange = () => getRange(tc.view);

// Customer-wise purchase totals; each entry is counted once
function tcData() {
    const r = tcRange(), seen = new Set(), by = new Map();
    liveList(scopeEntries(db.entries)).forEach(e => {
        if (e.type !== 'buy' || seen.has(e.id)) return;
        seen.add(e.id);
        if (!r.test(e)) return;
        if (tc.shift !== 'all' && e.shift !== tc.shift) return;
        const l = Number(e.litres);
        if (!(l > 0)) return;
        const row = by.get(e.personId) || { morning: 0, afternoon: 0, evening: 0 };
        row[Object.prototype.hasOwnProperty.call(row, e.shift) ? e.shift : 'evening'] += l;
        by.set(e.personId, row);
    });
    const names = new Map(db.sellers.map(s => [s.id, s.name]));
    const ids = db.sellers.map(s => s.id).filter(id => by.has(id));
    [...by.keys()].forEach(id => { if (!names.has(id)) ids.push(id); });
    const all = ids.map(id => {
        const v = by.get(id), t = v.morning + v.afternoon + v.evening;
        return { name: names.get(id) || '(deleted)', morning: v.morning, afternoon: v.afternoon, evening: v.evening, total: t };
    });
    const q = tc.q.trim().toLowerCase();
    return {
        range: r, all,
        rows: all.filter(x => !q || x.name.toLowerCase().includes(q)),
        hasAfternoon: all.some(x => x.afternoon > 0)
    };
}

function tcRender() {
    const pg = $('#tcPage');
    if (!pg || pg.hidden) return;

    const d = tcData();
    const cols = tc.shift === 'all' ? ['morning', ...(d.hasAfternoon ? ['afternoon'] : []), 'evening'] : [tc.shift];
    const multi = cols.length > 1, n = cols.length + 2 + (multi ? 1 : 0);
    const grand = c => d.rows.reduce((a, x) => a + x[c], 0);

    $('#tcHeroTotal').textContent = lit(d.all.reduce((a, x) => a + x.total, 0));
    $('#tcHeroSub').textContent = TC_SHIFT_NAMES[tc.shift] + ' · ' + d.range.label;
    $('#tcRangeLabel').textContent = d.range.label;

    const m = tc.view.mode, o = tc.view.offset;
    const active = m === 'week' ? (o === 0 ? 'cur' : o < 0 ? 'prev' : 'next') : m === 'month' ? 'month' : 'today';
    pg.querySelectorAll('[data-tcview]').forEach(b => b.classList.toggle('active', b.dataset.tcview === active));
    $('#tcDayNav').hidden = m !== 'today';
    pg.querySelector('[data-tcview="nextday"]').disabled = m === 'today' && (o || 0) >= 0;
    pg.querySelectorAll('[data-tcshift]').forEach(b => b.classList.toggle('active', b.dataset.tcshift === tc.shift));

    $('#tcHead').innerHTML = `<tr><th>#</th><th>Customer Name</th>${cols.map(c => `<th>${TC_COLS[c]}</th>`).join('')}${multi ? '<th>Total (L)</th>' : ''}</tr>`;
    $('#tcBody').innerHTML = d.rows.length
        ? d.rows.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td>${cols.map(c => `<td>${x[c] ? tcN(x[c]) : '—'}</td>`).join('')}${multi ? `<td class="tc-sum">${tcN(x.total)}</td>` : ''}</tr>`).join('')
        : `<tr><td colspan="${n}" class="tc-empty">No milk entries found for this period / shift</td></tr>`;
    $('#tcFoot').innerHTML = d.rows.length
        ? `<tr><th></th><th>${tc.q.trim() ? 'Grand Total (filtered)' : 'Grand Total'}</th>${cols.map(c => `<th>${tcN(grand(c))}</th>`).join('')}${multi ? `<th>${tcN(d.rows.reduce((a, x) => a + x.total, 0))}</th>` : ''}</tr>`
        : '';
}

function openTcPage() {
    closeAll(); closeModal();
    tc.view = { mode: view.mode, offset: view.offset };
    tc.shift = 'all'; tc.q = '';
    $('#tcSearch').value = '';
    showPage('tcPage'); tcRender(); window.scrollTo(0, 0);
}

(function () {
    const hero = document.querySelector('.hero');
    hero.classList.add('tc-click');
    hero.setAttribute('role', 'button'); hero.tabIndex = 0;
    hero.addEventListener('click', openTcPage);
    hero.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openTcPage(); } });

    $('#tcBack').addEventListener('click', showDashboard);
    $('#tcPage').querySelectorAll('[data-tcview]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.tcview, w = tc.view.mode === 'week';
        tc.view = k === 'prev' ? { mode: 'week', offset: w ? tc.view.offset - 1 : -1 }
            : k === 'next' ? { mode: 'week', offset: w ? tc.view.offset + 1 : 1 }
            : k === 'cur' ? { mode: 'week', offset: 0 }
            : k === 'prevday' ? { mode: 'today', offset: (tc.view.mode === 'today' ? tc.view.offset : 0) - 1 }
            : k === 'nextday' ? { mode: 'today', offset: Math.min(0, (tc.view.mode === 'today' ? tc.view.offset : 0) + 1) }
            : { mode: k, offset: 0 };
        tcRender();
    }));
    $('#tcPage').querySelectorAll('[data-tcshift]').forEach(b => b.addEventListener('click', () => { tc.shift = b.dataset.tcshift; tcRender(); }));
    $('#tcSearch').addEventListener('input', () => { tc.q = $('#tcSearch').value; tcRender(); });
})();

actions.collection = openTcPage;

/* ---------- Total Sales page ---------- */
const sl = { view: { mode: 'today', offset: 0 }, shift: 'all', q: '' };
const SL_SHIFT_ICON = { morning: '🌅', afternoon: '☀️', evening: '🌇' };
const slDate = ds => new Date(ds + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const slShiftOrder = s => (s === 'morning' ? 0 : s === 'afternoon' ? 1 : 2);

(function () {
    const pg = document.createElement('main');
    pg.className = 'container sell-page'; pg.id = 'salesPage'; pg.hidden = true;
    pg.innerHTML = `
        <div class="sm-top">
            <button type="button" class="sm-back" id="slBack">← Dashboard</button>
            <h2>🚚 Total Milk Sales</h2>
        </div>

        <section class="sm-hero">
            <div style="width:100%">
                <p>Total Sold</p>
                <h3 id="slHeroTotal">0 L</h3>
                <small id="slHeroSub"></small>
                <div class="sl-flow">
                    <div><small>Collected</small><b id="slIn">0 L</b></div>
                    <div><small>Sold</small><b id="slOut">0 L</b></div>
                    <div><small>Balance</small><b id="slBal">0 L</b></div>
                </div>
            </div>
        </section>

        <section class="sm-card">
            <h4 class="sm-legend">Period</h4>
            <div class="nav-row" style="margin:10px 0 0">
                <button type="button" class="pill" data-slview="prev">← Previous Week</button>
                <button type="button" class="pill" data-slview="cur">Current Week</button>
                <button type="button" class="pill" data-slview="next">Next Week →</button>
                <button type="button" class="pill" data-slview="month">This Month</button>
                <button type="button" class="pill" data-slview="today">Today</button>
            </div>
            <div class="nav-row day-nav" id="slDayNav" style="margin:10px 0 0">
                <button type="button" class="pill" data-slview="prevday">← Previous Day</button>
                <button type="button" class="pill" data-slview="nextday">Next Day →</button>
            </div>
            <p class="range-label tc-range" id="slRangeLabel"></p>
            <h4 class="sm-legend">Shift</h4>
            <div class="nav-row" style="margin:10px 0 0">
                <button type="button" class="pill" data-slshift="all">All Shifts</button>
                <button type="button" class="pill" data-slshift="morning">🌅 Morning</button>
                <button type="button" class="pill" data-slshift="evening">🌇 Evening</button>
            </div>
            <div class="sm-field">
                <label for="slSearch">Search Seller</label>
                <input id="slSearch" type="search" placeholder="🔍 Search seller name..." autocomplete="off">
            </div>
        </section>

        <section class="sm-card">
            <h4 class="sm-legend">Daily Sales Record</h4>
            <div class="table-wrap"><table class="sl-table">
                <thead><tr><th>Seller</th><th>TS</th><th>Amount</th><th></th></tr></thead>
                <tbody id="slBody"></tbody><tfoot id="slFoot"></tfoot>
            </table></div>
            <button type="button" class="sl-link" id="slNew">💵 Record a New Sale</button>
        </section>`;
    document.querySelector('.bottom-nav').before(pg);
    PAGES.push('salesPage');
})();

function slData() {
    const r = getRange(sl.view), q = sl.q.trim().toLowerCase();
    const inShift = e => sl.shift === 'all' || e.shift === sl.shift;
    const names = new Map(db.buyers.map(b => [b.id, b.name]));
    const nm = e => names.get(e.personId) || e.buyerName || '(deleted)';
    const sales = db.entries.filter(e => e.type === 'sell' && r.test(e) && inShift(e) && Number(e.litres) > 0)
        .filter(e => !q || nm(e).toLowerCase().includes(q))
        .sort((a, b) => b.date.localeCompare(a.date) || slShiftOrder(a.shift) - slShiftOrder(b.shift) || String(a.ts).localeCompare(String(b.ts)));
    const collected = sum(liveList(db.entries).filter(e => e.type === 'buy' && r.test(e) && inShift(e)), e => e.litres);
    const sold = sum(db.entries.filter(e => e.type === 'sell' && r.test(e) && inShift(e)), e => e.litres);
    return { r, sales, nm, collected, sold };
}

function salesRender() {
    const pg = $('#salesPage');
    if (!pg || pg.hidden) return;
    const d = slData(), n2 = tcN;
    const litresAll = sum(d.sales, e => e.litres), amountAll = sum(d.sales, entryAmount), tsAll = sum(d.sales, saleTs);

    $('#slHeroTotal').textContent = lit(litresAll) + ' · ' + money(amountAll);
    $('#slHeroSub').textContent = TC_SHIFT_NAMES[sl.shift] + ' · ' + d.r.label + ' · ' + d.sales.length + (d.sales.length === 1 ? ' sale' : ' sales');
    $('#slIn').textContent = lit(d.collected); $('#slOut').textContent = lit(d.sold);
    const bal = Math.round((d.collected - d.sold) * 100) / 100;
    $('#slBal').textContent = lit(bal);
    $('#slRangeLabel').textContent = d.r.label;

    const m = sl.view.mode, o = sl.view.offset;
    const active = m === 'week' ? (o === 0 ? 'cur' : o < 0 ? 'prev' : 'next') : m === 'month' ? 'month' : 'today';
    pg.querySelectorAll('[data-slview]').forEach(b => b.classList.toggle('active', b.dataset.slview === active));
    $('#slDayNav').hidden = m !== 'today';
    pg.querySelector('[data-slview="nextday"]').disabled = m === 'today' && (o || 0) >= 0;
    pg.querySelectorAll('[data-slshift]').forEach(b => b.classList.toggle('active', b.dataset.slshift === sl.shift));

    let html = '', day = null;
    const dayTotals = {};
    d.sales.forEach(e => { const t = dayTotals[e.date] || (dayTotals[e.date] = { l: 0, a: 0, ts: 0 }); t.l += Number(e.litres); t.a += entryAmount(e); t.ts += saleTs(e); });
    d.sales.forEach(e => {
        if (e.date !== day) {
            day = e.date;
            html += `<tr class="sl-day"><td colspan="4">📅 ${slDate(day)}<span>TS ${n2(dayTotals[day].ts)} · ${n2(dayTotals[day].l)} L · ${money(dayTotals[day].a)}</span></td></tr>`;
        }
        const bits = [`${SL_SHIFT_ICON[e.shift] || ''} ${cap(e.shift)}`];
        if (e.time) bits.push(e.time);
        bits.push(n2(e.litres) + ' L');
        const q = [];
        if (e.fat) q.push('Fat ' + e.fat); if (e.snf) q.push('SNF ' + e.snf); if (e.lr) q.push('LR ' + e.lr);
        const rt = entryRate(e);
        q.push(rt > 0 ? money(rt) + '/TS' : '⚠ No rate set');
        html += `<tr><td><b>${esc(d.nm(e))}</b><small>${bits.join(' · ')}${q.length ? '<br>' + q.join(' · ') : ''}</small></td>
            <td><b>${n2(saleTs(e))}</b></td><td>${money(entryAmount(e))}</td>
            <td class="sl-acts"><button class="sl-edit" title="Edit this sale" aria-label="Edit this sale" onclick="slEdit('${e.id}')">✏️</button><button class="sl-del" title="Delete this sale" aria-label="Delete this sale" onclick="slDelete('${e.id}')">✕</button></td></tr>`;
    });
    $('#slBody').innerHTML = html || '<tr><td colspan="4" class="tc-empty">No sales recorded for this period / shift</td></tr>';
    $('#slFoot').innerHTML = d.sales.length ? `<tr><th>Grand Total</th><th>${n2(tsAll)}</th><th>${money(amountAll)}</th><th></th></tr>` : '';
}
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

function slDelete(id) {
    const e = db.entries.find(x => x.id === id && x.type === 'sell'); if (!e) return;
    if (!confirm(`Delete this sale?\n${e.buyerName || 'Seller'} · ${lit(e.litres)} · ${slDate(e.date)}`)) return;
    db.entries = db.entries.filter(x => x.id !== id); save(); render(); toast('Sale deleted');
}

// Edit a saved sale: opens the Sell Milk page with that sale loaded, ready to Update
function slEdit(id) {
    const e = db.entries.find(x => x.id === id && x.type === 'sell'); if (!e) return;
    closeAll(); closeModal();
    showPage('sellPage');
    refreshSellBuyers();
    smReset(false);
    $('#smBuyer').value = e.personId;
    $('#smDate').value = e.date;
    $('#smShift').value = e.shift || 'morning';
    smContext();
    window.scrollTo(0, 0);
    toast('Sale loaded — change the values and press Update');
}

function openSalesPage(fromView) {
    closeAll(); closeModal();
    sl.view = fromView ? { mode: fromView.mode, offset: fromView.offset } : { mode: 'today', offset: 0 };
    sl.shift = 'all'; sl.q = ''; $('#slSearch').value = '';
    showPage('salesPage'); salesRender(); window.scrollTo(0, 0);
}

(function () {
    $('#slBack').addEventListener('click', showDashboard);
    $('#slNew').addEventListener('click', () => actions.sell());
    $('#salesPage').querySelectorAll('[data-slview]').forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.slview, w = sl.view.mode === 'week', td = sl.view.mode === 'today' ? sl.view.offset : 0;
        sl.view = k === 'prev' ? { mode: 'week', offset: w ? sl.view.offset - 1 : -1 }
            : k === 'next' ? { mode: 'week', offset: w ? sl.view.offset + 1 : 1 }
            : k === 'cur' ? { mode: 'week', offset: 0 }
            : k === 'prevday' ? { mode: 'today', offset: td - 1 }
            : k === 'nextday' ? { mode: 'today', offset: Math.min(0, td + 1) }
            : { mode: k, offset: 0 };
        salesRender();
    }));
    $('#salesPage').querySelectorAll('[data-slshift]').forEach(b => b.addEventListener('click', () => { sl.shift = b.dataset.slshift; salesRender(); }));
    $('#slSearch').addEventListener('input', () => { sl.q = $('#slSearch').value; salesRender(); });

    // The dashboard "Milk Sold" card opens the sales record for the selected period
    const card = $('#stSold').closest('.card');
    if (card) {
        card.classList.add('sl-click'); card.setAttribute('role', 'button'); card.tabIndex = 0;
        const go = () => { if (session && session.role === 'admin') openSalesPage(view); };
        card.addEventListener('click', go);
        card.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    }
    // Sell Milk page: shortcut to the record
    const top = document.querySelector('#sellPage .sm-top');
    if (top) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'sm-back'; b.textContent = '📋 Sales Record';
        b.addEventListener('click', () => openSalesPage());
        top.appendChild(b);
    }
})();
actions.sales = () => openSalesPage();

/* ---------- New day: the dashboard refreshes itself to Today ---------- */
(function () {
    // The week sheet changes on Monday at 12:00 noon (Monday evening starts the new week), not only at midnight.
    let day = todayStr(), wkKey = weekStart(todayStr(), nowShift()), shiftNow = nowShift();
    function newDayCheck() {
        const d = todayStr(), k = weekStart(d, nowShift()), sh = nowShift();
        if (d === day && k === wkKey && sh === shiftNow) return;
        const newDay = d !== day, newWeek = k !== wkKey;
        day = d; wkKey = k; shiftNow = sh;
        if (newDay) view = { mode: 'today', offset: 0 };
        if (newWeek) { wk.offset = 0; pmOffset = 0; if (view.mode === 'week') view.offset = 0; }
        const vis = id => { const el = document.getElementById(id); return el && !el.hidden; };
        if (vis('weekPage')) wkRender();
        else if (vis('payPage')) renderPay();
        else if (vis('manualPage')) { if (newDay) manual.date = d; if (newWeek) manual.ws = k; renderManual(); }
        else if (vis('dashPage')) render();
    }
    setInterval(newDayCheck, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) newDayCheck(); });
    window.addEventListener('focus', newDayCheck);
    window.__weekCheck = newDayCheck;
})();

applyDark();

/* ---------- Login ---------- */
const SESSION_KEY = 'cheemaSession';
const ADMIN_ONLY = ['seller', 'buyer', 'sell', 'addEmployee', 'empReport', 'sales', 'rates', 'rate', 'payment', 'print', 'backup'];
let loginMode = 'admin', loginBusy = false, loginFails = 0, loginLockUntil = 0;

function readSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY)); } catch (e) { return null; }
}
function writeSession(s, remember) {
    try { localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) { }
}
const SESSION_MAX = 24 * 3600e3;                    // a sign-in lasts 24 hours, then the password (or fingerprint) is needed again
const LASTUSER_KEY = 'cheemaLastUser';
function sessionRemembered() { try { return !!localStorage.getItem(SESSION_KEY); } catch (e) { return false; } }
function clearSession() { try { localStorage.removeItem(SESSION_KEY); sessionStorage.removeItem(SESSION_KEY); } catch (e) { } }

// Icons for the login screen (clean line icons instead of emoji)
const LG_EYE = {
    show: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    hide: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.9 17.9A10.9 10.9 0 0 1 12 19c-6.5 0-10.5-7-10.5-7a19.3 19.3 0 0 1 5-5.6M9.9 5.2A10.4 10.4 0 0 1 12 5c6.5 0 10.5 7 10.5 7a19.5 19.5 0 0 1-2.6 3.6M1 1l22 22M14.1 14.1a3 3 0 0 1-4.2-4.2"/></svg>'
};
const LG_LOGO = '<svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2h6M10 2v3.2c0 .5-.2 1-.6 1.4L8.4 7.7A4 4 0 0 0 7 10.7V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.3a4 4 0 0 0-1.4-3L14.6 6.6c-.4-.4-.6-.9-.6-1.4V2"/><path d="M7 13h10"/></svg>';

(function buildLogin() {
    const el = document.createElement('div');
    el.id = 'loginScreen'; el.className = 'lg-screen'; el.hidden = true;
    el.innerHTML = `
        <div class="lg-wrap">
            <section class="lg-hero">
                <div class="lg-brand">
                    <div class="lg-logo">${LG_LOGO}</div>
                    <h1>Cheema Milk Collection</h1>
                    <p class="lg-tag">Dairy Management System</p>
                    <ul class="lg-feats"><li><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2h6M10 2v3.2c0 .5-.2 1-.6 1.4L8.4 7.7A4 4 0 0 0 7 10.7V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.3a4 4 0 0 0-1.4-3L14.6 6.6c-.4-.4-.6-.9-.6-1.4V2"/><path d="M7 13h10"/></svg>Milk Collection</li><li><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v.01M18 14.5v.01"/></svg>Sales &amp; Payments</li><li><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M4.2 6.5l15.6 11M19.8 6.5L4.2 17.5"/><path d="M9.5 3.5L12 5.5l2.5-2M9.5 20.5L12 18.5l2.5 2"/></svg>Chiller</li><li><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>Reports</li></ul>
                </div>
                <svg class="lg-scene" viewBox="0 0 640 300" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
<circle cx="470" cy="120" r="62" fill="#ffd56b" opacity=".22"/><circle cx="470" cy="120" r="44" fill="#ffd56b"/>
<g fill="#fff" opacity=".55"><ellipse cx="270" cy="120" rx="34" ry="11"/><ellipse cx="292" cy="110" rx="20" ry="11"/><ellipse cx="590" cy="100" rx="26" ry="8"/></g>
<path d="M0 262C90 228 190 236 300 252S520 262 640 230V300H0Z" fill="#3f9e6f"/><path d="M0 280C140 262 300 272 640 264V300H0Z" fill="#2c8458"/>
<g transform="translate(548 176)"><rect x="0" y="22" width="78" height="62" fill="#c4452f"/><path d="M-6 26L39 -6 84 26Z" fill="#a83724"/><path d="M-8 26L39 -8 86 26" fill="none" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><rect x="22" y="44" width="34" height="40" fill="#fff6ee"/><path d="M22 44l34 40M56 44L22 84" stroke="#c4452f" stroke-width="4"/></g>
<g transform="translate(372 150)"><path d="M18 22h46l10 30v70c0 8-6 14-14 14H22c-8 0-14-6-14-14V52Z" fill="#dfe9ee"/><path d="M8 70h66M8 104h66" stroke="#b5c5cd" stroke-width="5"/><rect x="14" y="8" width="54" height="14" rx="5" fill="#cbd8de"/><path d="M26 8c0-14 30-14 30 0" fill="none" stroke="#b5c5cd" stroke-width="6"/></g>
<g transform="translate(456 196)"><path d="M14 16h34l8 22v50c0 6-5 11-11 11H17c-6 0-11-5-11-11V38Z" fill="#e8f0f3"/><path d="M6 58h50M6 82h50" stroke="#b5c5cd" stroke-width="4"/><rect x="11" y="6" width="40" height="11" rx="4" fill="#cbd8de"/></g>
<g transform="translate(150 178)"><ellipse cx="82" cy="108" rx="82" ry="8" fill="#000" opacity=".12"/>
<rect x="34" y="70" width="10" height="38" rx="3" fill="#fff6ee"/><rect x="64" y="70" width="10" height="38" rx="3" fill="#fff6ee"/><rect x="104" y="70" width="10" height="38" rx="3" fill="#fff6ee"/><rect x="134" y="70" width="10" height="38" rx="3" fill="#fff6ee"/>
<g fill="#3b2b2b"><rect x="34" y="102" width="10" height="6" rx="2"/><rect x="64" y="102" width="10" height="6" rx="2"/><rect x="104" y="102" width="10" height="6" rx="2"/><rect x="134" y="102" width="10" height="6" rx="2"/></g>
<rect x="22" y="28" width="132" height="56" rx="28" fill="#fff6ee"/><ellipse cx="96" cy="44" rx="17" ry="12" fill="#3b2b2b"/><ellipse cx="132" cy="62" rx="12" ry="9" fill="#3b2b2b"/><ellipse cx="54" cy="66" rx="9" ry="7" fill="#3b2b2b"/>
<path d="M154 46c12 0 18 10 18 24" fill="none" stroke="#fff6ee" stroke-width="5" stroke-linecap="round"/>
<g transform="translate(-14 22)"><rect x="6" y="6" width="40" height="34" rx="14" fill="#fff6ee"/><path d="M12 10c-8-2-12-8-10-12 5 0 9 4 10 12ZM40 10c8-2 12-8 10-12-5 0-9 4-10 12Z" fill="#3b2b2b"/><ellipse cx="26" cy="34" rx="15" ry="9" fill="#f2a7ae"/><circle cx="20" cy="33" r="1.8" fill="#8b4a52"/><circle cx="32" cy="33" r="1.8" fill="#8b4a52"/><circle cx="17" cy="20" r="2.6" fill="#3b2b2b"/><circle cx="35" cy="20" r="2.6" fill="#3b2b2b"/><path d="M14 4L11-3M38 4l3-7" stroke="#e7c27a" stroke-width="3" stroke-linecap="round"/></g></g></svg>
            </section>
            <section class="lg-panel">
                <div class="lg-card">
                    <h2>Sign in</h2>
                    <p class="lg-sub" id="lgSub">Dairy Management System</p>
                    <div class="lg-notice" id="lgNotice" role="status" hidden></div>

                    <div class="lg-tabs" id="lgTabs" role="tablist">
                        <button type="button" class="active" data-lgmode="admin" role="tab">Admin</button>
                        <button type="button" data-lgmode="employee" role="tab">Employee</button>
                    </div>

                    <form id="lgForm" method="post" action="#" novalidate>
                        <div class="lg-field"><label for="lgUser">User name</label>
                            <input id="lgUser" name="username" type="text" placeholder="Enter your username" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username">
                            <small class="lg-err" id="lgErrUser"></small></div>
                        <div class="lg-field"><label for="lgPass" id="lgPassLbl">Password</label>
                            <div class="lg-pw"><input id="lgPass" name="password" type="password" placeholder="Enter your password" autocomplete="current-password">
                            <button type="button" id="lgEye" aria-label="Show password">${LG_EYE.show}</button></div>
                            <small class="lg-err" id="lgErrPass"></small></div>
                        <div class="lg-field" id="lgConfWrap" hidden><label for="lgConf">Confirm password</label>
                            <input id="lgConf" type="password" placeholder="Re-enter password" autocomplete="new-password">
                            <small class="lg-err" id="lgErrConf"></small></div>
                        <label class="lg-remember"><input type="checkbox" id="lgRemember" checked><span>Remember me<small>Stay signed in on this device for 24 hours</small></span></label>
                        <div class="lg-formerr" id="lgErrForm" role="alert"></div>
                        <button class="lg-btn" id="lgBtn" type="submit">Sign In</button>
                    </form>
                    <div class="lg-or" id="lgOr" hidden><span>or</span></div>
                    <button type="button" class="lg-bio" id="lgBio" hidden><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 11v2.5c0 2-.5 3.7-1.4 5.2"/><path d="M8.3 12.5a3.7 3.7 0 0 1 7.4 0c0 2.6-.5 4.8-1.6 6.7"/><path d="M5.2 13a6.8 6.8 0 0 1 13.6 0c0 2.3-.3 4.3-.9 6"/><path d="M6.6 7.2A8.2 8.2 0 0 1 20 13c0 1-.1 2-.3 2.9"/><path d="M3.4 16A10 10 0 0 1 4 12"/></svg><span>Sign in with fingerprint / face</span></button>
                    <p class="lg-foot" id="lgFoot"></p>
                </div>
            </section>
        </div>`;
    document.body.appendChild(el);

    el.querySelectorAll('[data-lgmode]').forEach(b => b.addEventListener('click', () => { loginMode = b.dataset.lgmode; lgRender(); }));
    $('#lgEye').addEventListener('click', () => {
        const p = $('#lgPass'), show = p.type === 'password';
        p.type = show ? 'text' : 'password'; $('#lgConf').type = p.type;
        $('#lgEye').innerHTML = show ? LG_EYE.hide : LG_EYE.show; $('#lgEye').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
    ['lgUser', 'lgPass', 'lgConf'].forEach(id => $('#' + id).addEventListener('input', () => { lgClear(); }));
    $('#lgForm').addEventListener('submit', lgSubmit);
    $('#lgBio').addEventListener('click', () => bioLogin(false));
})();

const lgSetup = () => false;

const lastUser = () => { try { return JSON.parse(localStorage.getItem(LASTUSER_KEY)); } catch (e) { return null; } };
function lgNotice(msg) { const n = $('#lgNotice'); if (!n) return; n.textContent = msg || ''; n.hidden = !msg; }
function lgClear() { ['User', 'Pass', 'Conf'].forEach(n => { $('#lg' + n).classList.remove('invalid'); $('#lgErr' + n).textContent = ''; }); $('#lgErrForm').textContent = ''; }
function lgErr(n, msg) { $('#lg' + n).classList.add('invalid'); $('#lgErr' + n).textContent = msg; }

function lgRender() {
    const setup = loginMode === 'admin' && lgSetup();
    $('#lgTabs').querySelectorAll('button').forEach(b => { b.classList.toggle('active', b.dataset.lgmode === loginMode); b.setAttribute('aria-selected', b.dataset.lgmode === loginMode); });
    $('#lgConfWrap').hidden = !setup;
    $('#lgPassLbl').textContent = setup ? 'New Password' : 'Password';
    $('#lgPass').autocomplete = setup ? 'new-password' : 'current-password';
    $('#lgBtn').textContent = setup ? 'Create Admin Account' : 'Sign In';
    $('#lgSub').textContent = setup ? 'First time: set the Admin password' : 'Dairy Management System';
    $('#lgFoot').textContent = loginMode === 'admin'
        ? 'Admin username: admin'
        : 'Employee accounts are created by the Administrator. An internet connection is required for the first sign-in.';
    if (loginMode === 'admin') $('#lgUser').value = 'admin';
    else { if ($('#lgUser').value === 'admin') $('#lgUser').value = ''; const lu = lastUser(); if (!$('#lgUser').value && lu && lu.mode === 'employee') $('#lgUser').value = lu.user; }
    $('#lgUser').readOnly = setup;
    lgClear();
}

async function lgSubmit(ev) {
    ev.preventDefault();
    if (loginBusy) return;
    lgClear(); lgNotice('');
    const wait = Math.ceil((loginLockUntil - Date.now()) / 1000);
    if (wait > 0) { $('#lgErrForm').textContent = `Too many failed attempts. Try again in ${wait} seconds.`; return; }
    const user = $('#lgUser').value.trim().toLowerCase(), pass = $('#lgPass').value, setup = loginMode === 'admin' && lgSetup();
    let ok = true;
    if (!user) { lgErr('User', 'Enter your username'); ok = false; }
    if (!pass) { lgErr('Pass', 'Enter your password'); ok = false; }
    else if (setup && pass.length < 6) { lgErr('Pass', 'Password must be at least 6 characters'); ok = false; }
    if (setup && pass && $('#lgConf').value !== pass) { lgErr('Conf', 'Passwords do not match'); ok = false; }
    if (!ok) return;
    if (!(window.crypto && crypto.subtle)) { $('#lgErrForm').textContent = 'HTTPS or localhost is required to log in.'; return; }

    loginBusy = true; $('#lgBtn').disabled = true;
    try {
        let a = null, offline = false;
        const r = await cloud.login(user, pass);
        if (r.auth) a = r.auth;
        else if (r.error === 'network') {
            a = await cloud.offlineLogin(user, pass); offline = !!a;
            if (!a) { $('#lgErrForm').textContent = (cloud.auth && cloud.username() === user) ? 'Incorrect username or password.' : 'No internet. The first login on a phone needs internet.'; $('#lgPass').value = ''; return; }
        } else if (r.error === 'inactive') { $('#lgErrForm').textContent = 'This account is inactive. Please contact the Admin.'; return; }
        else if (r.error === 'noprofile') { $('#lgErrForm').textContent = 'This login has no profile. ' + (r.detail || ''); return; }
        if (!a || (a.profile.role !== loginMode)) {
            if (a && a.profile.role !== loginMode) { $('#lgErrForm').textContent = `This is ${a.profile.role === 'admin' ? 'an Admin' : 'an Employee'} account. Use the ${a.profile.role === 'admin' ? 'Admin' : 'Employee'} tab.`; return; }
            if (++loginFails >= 5) { loginFails = 0; loginLockUntil = Date.now() + 30000; $('#lgErrForm').textContent = 'Too many failed attempts. Please wait 30 seconds.'; }
            else $('#lgErrForm').textContent = 'Incorrect username or password.';
            $('#lgPass').value = ''; $('#lgPass').focus(); return;
        }
        loginFails = 0;
        if (offline) { cloud.auth = a; cloud.start(); }
        else { const msg = await cloud.begin(a); if (msg) { $('#lgErrForm').textContent = msg; return; } }
        const who = cloud.whoami(a);
        who.signedAt = Date.now();
        writeSession(who, $('#lgRemember').checked);
        try { if ($('#lgRemember').checked) localStorage.setItem(LASTUSER_KEY, JSON.stringify({ user, mode: loginMode })); else localStorage.removeItem(LASTUSER_KEY); } catch (e) { }
        // lets Chrome on the phone offer to save / fill the username and password next time
        try { if (!offline && window.PasswordCredential && navigator.credentials) navigator.credentials.store(new PasswordCredential({ id: user, password: pass, name: who.name })); } catch (e) { }
        enterApp(who);
    } catch (e) {
        $('#lgErrForm').textContent = 'Could not log in. Please try again.';
    } finally { loginBusy = false; $('#lgBtn').disabled = false; }
}

function enterApp(who) {
    session = who;
    $('#loginScreen').hidden = true; document.body.classList.remove('locked');
    document.body.classList.toggle('is-employee', who.role === 'employee');
    document.querySelectorAll('#sidebar [data-action], .bottom-nav [data-action]').forEach(a => {
        a.hidden = who.role === 'employee' ? ADMIN_ONLY.includes(a.dataset.action) : a.classList.contains('emp-only');
    });
    document.querySelectorAll('#sidebar [data-sec]').forEach(s => { s.hidden = ![...s.querySelectorAll('a')].some(a => !a.hidden); });   // no heading without links
    const e = curEmp(), w = document.querySelector('.welcome p');
    if (w) w.textContent = `Welcome back, ${who.name}!` + (e ? ` · ${EMP_SHIFTS[e.shift] || ''} shift` : '');
    ['#lgPass', '#lgConf'].forEach(s => { $(s).value = ''; });
    showDashboard(); window.scrollTo(0, 0);
    cloud.paint();
}

function showLogin() {
    session = null; closeAll(); closeModal();
    document.body.classList.add('locked'); document.body.classList.remove('is-employee');
    $('#loginScreen').hidden = false;
    const lu = lastUser(); loginMode = lu && lu.mode === 'employee' ? 'employee' : 'admin'; $('#lgPass').value = ''; $('#lgConf').value = ''; $('#lgPass').type = 'password'; $('#lgConf').type = 'password'; $('#lgEye').innerHTML = LG_EYE.show; $('#lgEye').setAttribute('aria-label', 'Show password');
    lgRender(); bioLoginButton();
    setTimeout(() => (lgSetup() ? $('#lgPass') : $('#lgPass')).focus(), 50);
}

async function logout() {
    const n = cloud.sync.outbox.length;
    if (!confirm(n ? `Log out?\n\n${n} entries are still waiting to upload. They stay safely on this phone and upload when you log in again with internet.` : 'Log out?')) return;
    if (n && navigator.onLine) await cloud.flush();
    clearSession(); showLogin();
}


/* ---------- Change Password ---------- */
function changePwModal() {
    openModal('🔑 Change Password', `
        <form id="cpForm" class="seller-form" onsubmit="return changePw(event)" novalidate>
            <div class="field"><label for="cpOld">Current Password <i>*</i></label>
                <input id="cpOld" type="password" autocomplete="current-password" oninput="cpClear()"><small class="err" id="cpErrOld"></small></div>
            <div class="field"><label for="cpNew">New Password <i>*</i></label>
                <input id="cpNew" type="password" autocomplete="new-password" placeholder="At least 6 characters" oninput="cpClear()"><small class="err" id="cpErrNew"></small></div>
            <div class="field"><label for="cpConf">Confirm New Password <i>*</i></label>
                <input id="cpConf" type="password" autocomplete="new-password" oninput="cpClear()"><small class="err" id="cpErrConf"></small></div>
            <button type="submit" class="btn" id="cpSave">🔑 Update Password</button>
        </form>`);
}
const cpClear = () => ['Old', 'New', 'Conf'].forEach(n => { $('#cp' + n).classList.remove('invalid'); $('#cpErr' + n).textContent = ''; });
const cpErr = (n, m) => { $('#cp' + n).classList.add('invalid'); $('#cpErr' + n).textContent = m; };
async function changePw(ev) {
    ev.preventDefault(); cpClear();
    const o = $('#cpOld').value, n = $('#cpNew').value, c = $('#cpConf').value;
    let ok = true;
    if (!o) { cpErr('Old', 'Enter your current password'); ok = false; }
    if (n.length < 6) { cpErr('New', 'Password must be at least 6 characters'); ok = false; }
    else if (n === o) { cpErr('New', 'New password must be different'); ok = false; }
    if (c !== n) { cpErr('Conf', 'Passwords do not match'); ok = false; }
    if (!ok || !session) return false;
    $('#cpSave').disabled = true;
    try {
        const r = await cloud.changePassword(o, n);
        if (r.error === 'old') { cpErr('Old', 'Current password is incorrect'); return false; }
        if (r.error === 'network') { toast('Internet is needed to change the password'); return false; }
        if (r.error) { toast(r.error); return false; }
        closeModal(); toast('Password updated ✔');
    } catch (e) { toast('Could not update the password'); }
    finally { const b = $('#cpSave'); if (b) b.disabled = false; }
    return false;
}
actions.changePassword = changePwModal;

// Block admin actions for employees and when logged out
(function guardActions() {
    Object.keys(actions).forEach(k => {
        const fn = actions[k];
        actions[k] = function () {
            if (!session) return;
            if (session.role === 'employee' && ADMIN_ONLY.includes(k)) { toast('This option is available to the Admin only'); return; }
            return fn.apply(this, arguments);
        };
    });
})();

// 24 hours after signing in the app signs out by itself (pending entries stay on the phone and upload at the next login)
async function sessionCheck() {
    if (session && cloud.revoked) { cloud.revoked = false; clearSession(); showLogin(); lgNotice('This account has been switched off. Please contact the Admin.'); return; }
    if (!session || !session.signedAt || Date.now() - session.signedAt <= SESSION_MAX) return;
    try { if (cloud.sync.outbox.length && navigator.onLine) await cloud.flush(); } catch (e) { }
    clearSession(); showLogin(); lgNotice('Your 24-hour session has ended. Please sign in again.');
}
setInterval(sessionCheck, 60000);

/* ---------- Automatic daily backup (website on a computer, Admin only) ----------
   When the Admin opens the site and it is online and fully synced, and today's backup was not made yet,
   a backup file is saved to the Downloads folder. It never runs in the APK (the phone asks where to save). */
const AB_KEY = 'cheemaAutoBackup', AB_START = Date.now();
const abOn = () => { try { return localStorage.getItem('cheemaAutoBackupOn') === '1'; } catch (e) { return false; } };
function toggleAutoBackup() {
    try { if (abOn()) localStorage.removeItem('cheemaAutoBackupOn'); else localStorage.setItem('cheemaAutoBackupOn', '1'); } catch (e) { }
    toast(abOn() ? 'Daily backup is ON for this computer' : 'Daily backup is OFF for this computer');
    renderSettings(); if (abOn()) setTimeout(autoBackupCheck, 2000);
}
async function autoBackupCheck() {
    try {
        if (!abOn() || !session || session.role !== 'admin' || isNative() || !navigator.onLine || document.hidden) return;
        if (!cloud.auth || cloud.pulling || cloud.error || cloud.sync.outbox.length || !(cloud.sync.lastOk > AB_START)) return;
        const today = todayStr(), last = (() => { try { return JSON.parse(localStorage.getItem(AB_KEY)); } catch (e) { return null; } })();
        if (last && last.date === today) return;
        const sellers = (db.sellers || []).length, entries = (db.entries || []).length;
        if (!sellers || !entries) return;
        // Never make a backup from a copy that looks damaged (much smaller than the last good one)
        if (last && (sellers < last.sellers * 0.8 || entries < last.entries * 0.8)) {
            if (last.warned !== today) { localStorage.setItem(AB_KEY, JSON.stringify(Object.assign({}, last, { warned: today }))); toast('Auto backup skipped: data looks smaller than yesterday. Please check before anything else.'); }
            return;
        }
        await download(`cheema-milk-auto-backup-${today}.json`, JSON.stringify(db), 'application/json');
        localStorage.setItem(AB_KEY, JSON.stringify({ date: today, sellers, entries }));
        toast('Daily backup saved to Downloads');
    } catch (e) { }
}
setInterval(autoBackupCheck, 60000);
setTimeout(autoBackupCheck, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sessionCheck(); });

/* ---------- Fingerprint / face unlock (this device only) ----------
   Turned on in Settings > Security. The phone's own fingerprint / face lock is asked; no password is stored.
   It signs in again with the login this phone already remembers (same user as when it was turned on).
   Inside the APK it uses the native plugin (BiometricAuth) when present, in Chrome it uses the phone's WebAuthn lock. */
const BIO_KEY = 'cheemaBio';
const bioCfg = () => { try { return JSON.parse(localStorage.getItem(BIO_KEY)); } catch (e) { return null; } };
let bioPlug = null;
const isApk = () => { try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch (e) { return false; } };
const bioNative = () => {                            // the native fingerprint plugin of the APK (null in a browser)
    if (bioPlug) return bioPlug;
    const C = window.Capacitor; if (!C) return null;
    // the plugin registers itself as "BiometricAuthNative" (older versions: "BiometricAuth")
    for (const name of ['BiometricAuthNative', 'BiometricAuth']) {
        try {
            if (C.isPluginAvailable && !C.isPluginAvailable(name)) { if (C.Plugins && C.Plugins[name]) return (bioPlug = C.Plugins[name]); continue; }
            const p = C.registerPlugin ? C.registerPlugin(name) : (C.Plugins && C.Plugins[name]);
            if (p) return (bioPlug = p);
        } catch (e) { }
    }
    return null;
};
const bioRand = n => crypto.getRandomValues(new Uint8Array(n));
const bioB64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const bioUnb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function bioStatus() {                         // { ok, why }  why = the reason in plain words when it cannot be used
    const n = bioNative();
    if (n) {
        try {
            const r = await n.checkBiometry();
            if (r.isAvailable) return { ok: true };
            const code = String(r.code || r.reason || '');
            return { ok: false, why: /NotEnrolled|notEnrolled/.test(code) ? 'No fingerprint or face is saved on this phone. Add one in the phone Settings > Security, then try again.' : /lockout|Lockout/.test(code) ? 'The fingerprint sensor is locked for a while. Try again later.' : 'This phone has no usable fingerprint / face lock. Set one in the phone Settings > Security.' };
        } catch (e) { return { ok: false, why: 'The fingerprint plugin did not answer. Build the APK again with BUILD_APK.bat and install the new APK.' }; }
    }
    if (isApk()) return { ok: false, why: 'This APK was built without the fingerprint plugin. Run BUILD_APK.bat again (it needs internet), build the APK and install it.' };
    if (!window.isSecureContext) return { ok: false, why: 'Fingerprint works only on the https website or in the APK.' };
    if (!window.PublicKeyCredential) return { ok: false, why: 'This browser cannot use the phone fingerprint. Use Chrome on the phone, or the APK.' };
    try { if (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) return { ok: true }; } catch (e) { }
    return { ok: false, why: 'No fingerprint or face lock is set on this device. Set one in the device Settings > Security.' };
}
const bioSupported = async () => (await bioStatus()).ok;
async function bioAsk(cfg) {                         // resolves when the person is recognised, throws otherwise
    const n = bioNative();
    if (n) {
        const opt = { reason: 'Sign in to Cheema Milk', cancelTitle: 'Cancel', allowDeviceCredential: false, iosFallbackTitle: '', androidTitle: 'Cheema Milk', androidSubtitle: 'Touch the fingerprint sensor or look at the phone', androidConfirmationRequired: false, androidBiometryStrength: 1 };
        return n.authenticate ? n.authenticate(opt) : n.internalAuthenticate(opt);    // the native part of the plugin is called "internalAuthenticate"
    }
    if (!cfg || !cfg.cred) throw new Error('not set up');
    const r = await navigator.credentials.get({ publicKey: { challenge: bioRand(32), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: bioUnb64(cfg.cred), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
    if (!r) throw new Error('cancelled');
}
async function bioEnrol(user) {
    const n = bioNative();
    if (n) { await bioAsk(); return { mode: 'native' }; }
    const c = await navigator.credentials.create({ publicKey: { challenge: bioRand(32), rp: { name: 'Cheema Milk', id: location.hostname }, user: { id: bioRand(16), name: user, displayName: user }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60000 } });
    if (!c) throw new Error('cancelled');
    return { mode: 'web', cred: bioB64(c.rawId) };
}
function bioUsable() { const c = bioCfg(), a = cloud.auth; return !!(c && a && a.profile && a.profile.username === c.user && a.profile.status === 'active'); }
async function bioLoginButton() {
    const on = bioUsable() && await bioSupported();
    $('#lgBio').hidden = !on; $('#lgOr').hidden = !on;
}
async function bioAuto() { if (bioUsable() && await bioSupported()) setTimeout(() => bioLogin(true), 500); }
async function bioLogin(auto) {
    if (loginBusy || !bioUsable()) return;
    loginBusy = true; lgClear(); lgNotice('');
    try {
        try { await bioAsk(bioCfg()); } catch (e) { if (!auto) $('#lgErrForm').textContent = 'Fingerprint / face was not recognised. Use your password.'; return; }
        const a = cloud.auth;
        if (navigator.onLine) { const t = await cloud.token(); if (!t && cloud.expired) { $('#lgErrForm').textContent = 'This phone must sign in with the password once more.'; return; } }
        const who = cloud.whoami(a); who.signedAt = Date.now();
        writeSession(who, true);
        enterApp(who); cloud.start();
    } finally { loginBusy = false; }
}
async function toggleBio() {
    const on = !!bioCfg();
    if (on) { try { localStorage.removeItem(BIO_KEY); } catch (e) { } toast('Fingerprint / face unlock is OFF'); return renderSettings(); }
    if (!session || !cloud.auth) return;
    const st = await bioStatus();
    if (!st.ok) { toast(st.why); return renderSettings(); }
    try {
        const r = await bioEnrol(session.user);
        localStorage.setItem(BIO_KEY, JSON.stringify({ user: session.user, role: session.role, mode: r.mode, cred: r.cred || '', at: Date.now() }));
        toast('Fingerprint / face unlock is ON for this phone ✔');
    } catch (e) {
        const m = String((e && (e.message || e.code)) || e || '');
        toast(/cancel|NotAllowed|userCancel|fallback|notAllowed/i.test(m) ? 'Not turned on (cancelled)' : 'Could not turn on: ' + m.slice(0, 120));
    }
    renderSettings();
}
async function bioSettingsInfo() {
    const d = $('#bioDesc'), sw = $('#bioSwitch'); if (!d) return;
    const st = await bioStatus(), on = !!bioCfg();
    d.textContent = on ? 'ON: sign in with your fingerprint or face on this phone.' : st.ok ? 'OFF: turn on to sign in with your fingerprint or face.' : 'Not available: ' + st.why;
}

// Resume a valid session, otherwise show the login page
(function boot() {
    const s = readSession(), a = cloud.auth;
    const valid = !!(s && a && a.profile && a.profile.username === s.user && a.profile.role === s.role && a.profile.status === 'active');
    if (valid && s.signedAt && Date.now() - s.signedAt > SESSION_MAX) { clearSession(); showLogin(); lgNotice('Your 24-hour session has ended. Please sign in again.'); bioAuto(); return; }
    if (valid) {
        if (!s.signedAt) { s.signedAt = Date.now(); writeSession(s, sessionRemembered()); }   // sessions from older versions start their 24 hours now
        s.name = a.profile.name; s.empId = a.profile.id; enterApp(s); cloud.start();
    }
    else { clearSession(); showLogin(); bioAuto(); }
})();



/* ================= Daily Summary + Weekly Sheet ================= */
const wk = { offset: 0, showRate: false };
const WK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const wkNum = n => n ? String(Math.round(n * 100) / 100) : '';

function wkStartDate() { return addDays(parse(weekStart(todayStr(), nowShift())), wk.offset * 7); }

function wkData() {
    const start = wkStartDate(), sKey = fmt(start);
    const order = (a, b) => {
        const ra = Number(a.excelRow) || 1e9, rb = Number(b.excelRow) || 1e9;
        return ra - rb || String(a.name).localeCompare(String(b.name));
    };
    const scope = scopeSellers(sKey, fmt(addDays(parse(sKey), 7))).slice();
    // Normal customers stay in the main table; TS customers get their own block below it
    const sellers = scope.filter(s => s.type !== 'ts').sort(order);
    const tsSellers = scope.filter(s => s.type === 'ts').sort(order);
    const colOf = e => {
        if (e.shift !== 'morning' && e.shift !== 'evening' && e.shift !== 'afternoon') return -1;
        if (weekStart(e.date, e.shift) !== sKey) return -1;
        // afternoon milk sits in the Evening column of the same day (in its own row)
        const d = Math.round((parse(e.date) - start) / 86400000), c = e.shift === 'morning' ? 2 * d - 1 : 2 * d;
        return c < 0 || c > 13 ? -1 : c;
    };
    const list = liveList(scopeEntries(db.entries));
    // Boxes where a 0 was entered on purpose ("no milk today") must show 0, not stay empty
    const zeroCells = new Set();
    const fill = people => {
        const idx = new Map(people.map((s, i) => [s.id, i]));
        const grid = people.map(() => new Array(14).fill(0));
        const amt = people.map(() => 0), rate = people.map(() => 0), rateDay = people.map(() => ''), mix = people.map(() => new Map());
        const fat = people.map(() => new Array(14).fill(0));
        const lr = people.map(() => new Array(14).fill(0));
        const ts = people.map(() => new Array(14).fill(0));
        const aG = people.map(() => new Array(14).fill(0)), aF = people.map(() => new Array(14).fill(0)), aL = people.map(() => new Array(14).fill(0)), aT = people.map(() => new Array(14).fill(0));
        list.forEach(e => {
            if (e.type !== 'buy' || !idx.has(e.personId)) return;
            const c = colOf(e); if (c < 0) return;
            const i = idx.get(e.personId), l = Number(e.litres) || 0;
            if (e.litres !== '' && e.litres != null && l === 0) zeroCells.add(`${e.personId}|${c}|${e.shift === 'afternoon' ? 'a' : 'n'}`);
            amt[i] += entryAmount(e) || 0;
            // the rate shown is the one of the latest day; every rate that was really used this week is remembered
            const er = entryRate(e) || 0;
            if (er && e.date >= rateDay[i]) { rate[i] = er; rateDay[i] = e.date; }
            const q = isTsSeller(e.personId) ? buyTs(e) : l;
            if (er && q > 0) { const m = mix[i].get(er) || { q: 0, days: new Set() }; m.q += q; m.days.add(e.date); mix[i].set(er, m); }
            const af = e.shift === 'afternoon';
            (af ? aG : grid)[i][c] += l;
            (af ? aF : fat)[i][c] += (Number(e.fat) || 0) * l;
            (af ? aL : lr)[i][c] += (Number(e.lr) || 0) * l;
            (af ? aT : ts)[i][c] += buyTs(e) || 0;
        });
        people.forEach((s, i) => { if (!rate[i]) rate[i] = applicableRate(s.id, sKey, 'evening') || 0; });   // empty week: show the rate that applies to this week
        return { grid, amt, rate, fat, lr, ts, aG, aF, aL, aT, mix };
    };
    const N = fill(sellers), T = fill(tsSellers);
    // sales (admin only): one block per buyer
    const blocks = new Map();
    const newBlock = (id, name) => ({ id, name, l: new Array(14).fill(0), f: new Array(14).fill(0), r: new Array(14).fill(0), t: new Array(14).fill(0), pay: 0, rate: applicableRate(id, todayStr()) || 0 });
    if (!isEmp()) db.buyers.forEach(by => blocks.set(by.id, newBlock(by.id, by.name)));
    if (!isEmp()) list.forEach(e => {
        if (e.type !== 'sell') return;
        const c = colOf(e); if (c < 0) return;
        let bk = blocks.get(e.personId);
        if (!bk) {
            const by = db.buyers.find(x => x.id === e.personId);
            bk = newBlock(e.personId, (by && by.name) || e.buyerName || 'Seller');
            blocks.set(e.personId, bk);
        }
        const l = Number(e.litres) || 0;
        bk.l[c] += l; bk.f[c] += (Number(e.fat) || 0) * l; bk.r[c] += (Number(e.lr) || 0) * l; bk.t[c] += saleTs(e);
        bk.pay += entryAmount(e) || 0; bk.rate = entryRate(e) || bk.rate;
    });
    // employee deliveries (trips) and what each employee collected from customers
    const drops = [];
    if (!isEmp()) (db.employees || []).forEach(emp => {
        const own = dropStore().filter(d => d.emp === emp.username);
        if (emp.status === 'inactive' && !own.length) return;
        const trips = new Map(), dcol = new Array(14).fill(0), ccol = new Array(14).fill(0);
        own.forEach(d => {
            const c = colOf(d); if (c < 0) return;
            if (!trips.has(d.trip)) trips.set(d.trip, new Array(14).fill(0));
            trips.get(d.trip)[c] += Number(d.litres) || 0; dcol[c] += Number(d.litres) || 0;
        });
        list.forEach(e => { if (e.type === 'buy' && e.by === emp.username) { const c = colOf(e); if (c >= 0) ccol[c] += Number(e.litres) || 0; } });
        drops.push({ emp: emp.username, name: emp.name || emp.username, trips, dcol, ccol });
    });
    return {
        zeroCells, drops, start, sellers, grid: N.grid, amt: N.amt, rate: N.rate, aGrid: N.aG, nMix: N.mix, tMix: T.mix,
        tsSellers, taGrid: T.aG, taFat: T.aF, taLr: T.aL, taTs: T.aT, tGrid: T.grid, tAmt: T.amt, tRate: T.rate, tFat: T.fat, tLr: T.lr, tTs: T.ts,
        blocks: [...blocks.values()].sort((a, b) => { const ra = Number((db.buyers.find(x => x.id === a.id) || {}).excelRow) || 1e9, rb = Number((db.buyers.find(x => x.id === b.id) || {}).excelRow) || 1e9; return ra - rb || a.name.localeCompare(b.name); })
    };
}

const wkTs = n => n ? (Math.round(n * 100) / 100).toFixed(2) : '';
const wkCls = c => (c % 2 === 0 ? 'ev' : 'mo');

function wkRender() {
    const pg = $('#weekPage'); if (!pg || pg.hidden) return;
    const { zeroCells, start, sellers, grid, amt, rate, aGrid, tsSellers, taGrid, taFat, taLr, taTs, tGrid, tAmt, tRate, tFat, tLr, tTs, blocks, drops, nMix, tMix } = wkData();
    const end = addDays(start, 7);
    $('#wkLabel').textContent = `Monday evening – Monday morning · ${longDate(start)} – ${longDate(end)}`;
    // Colour guide above the table: what each colour in the boxes means (the orange and purple boxes are only seen by the Admin / counter)
    const adminView = !isEmp() || isCounter();
    $('#wkLegend').innerHTML = '<b>Colour guide</b>' + [
        ['lg-ev', 'Evening box'], ['lg-mo', 'Morning box'], ['lg-blk', 'Not used (afternoon milk goes in the Evening box)'],
        ...(adminView ? [['lg-chg', 'Admin changed the employee\'s figure'], ['lg-dbl', 'Admin and an employee both entered milk in this box (added together)'], ['lg-multi', 'Two or more employees entered milk in this box']] : [])
    ].map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('');
    $('#wkPrev').nextElementSibling.classList.toggle('active', wk.offset === 0);
    const dayCell = (d, span) => `<th colspan="${span}" class="wk-day">${WK_DAYS[d % 7]}<small>${addDays(start, d).getDate()}/${addDays(start, d).getMonth() + 1}</small></th>`;
    let h1 = '<tr><th rowspan="2" class="wk-name">Customer</th>' + dayCell(0, 1);
    for (let d = 1; d <= 6; d++) h1 += dayCell(d, 2);
    h1 += dayCell(7, 1) + '<th rowspan="2" class="wk-tot">Total</th><th rowspan="2" class="wk-rate adm-only"><span class="wk-rl">Rate</span><button type="button" class="wk-rt" id="wkRateBtn" title="Show / hide the rate column" aria-label="Show or hide the rate column">›</button></th><th rowspan="2" class="wk-amt adm-only">Amount</th></tr>';
    let h2 = '<tr><th class="wk-sub">Eve</th>';
    for (let d = 1; d <= 6; d++) h2 += '<th class="wk-sub">Morn</th><th class="wk-sub">Eve</th>';
    h2 += '<th class="wk-sub">Morn</th></tr>';
    const colT = new Array(14).fill(0);
    // Volume rows: an evening + the next morning shown together in one box (afternoon milk is already part of the evening column)
    const pairTot = arr => { let h = ''; for (let c = 0; c < 14; c += 2) h += `<td colspan="2">${Math.round((arr[c] + arr[c + 1]) * 10) / 10}</td>`; return h; };
    let body = '', all = 0, allAmt = 0;
    // column -> date / shift (column 0 = Monday evening, 1 = Tuesday morning, ...)
    const cellDate = c => fmt(addDays(start, Math.floor((c + 1) / 2)));
    const cellShift = c => (c % 2 === 0 ? 'evening' : 'morning');
    // Editable cell. kind: lit / fat / lr (purchases), slit / sfat / slr (sales). Employees: only today's cells of their own customers.
    const cellTd = (pid, c, content, kind, extra, shOv) => {
        kind = kind || 'lit';
        if (kind === 'x') return `<td class="${wkCls(c)}">${content}</td>`;
        const d = cellDate(c), sh = shOv || cellShift(c), ok = (kind[0] === 's' || kind[0] === 'd') ? !isEmp() : canEditCell(pid, d, sh);
        if (kind === 'lit' && content === '' && zeroCells.has(`${pid}|${c}|${sh === 'afternoon' ? 'a' : 'n'}`)) content = '0';
        const ch = kind === 'lit' ? adminChange(pid, d, sh) : null, dbl = ch || kind !== 'lit' ? null : dblCell(pid, d, sh), mc = ch || dbl ? null : (kind === 'lit' ? multiCell(pid, d, sh) : null);
        return `<td class="${wkCls(c)}${ok ? ' wk-cell' : ''}${ch ? ' wk-chg' : dbl ? ' wk-dbl' : mc ? ' wk-multi' : ''}"${ch || dbl || mc ? ` title="${esc(ch || dbl || mc)}"` : ''}${ok ? ` data-wkk="${kind}" data-wkp="${esc(pid)}" data-wkd="${d}" data-wks="${sh}"${extra || ''}` : ''}>${content}</td>`;
    };
    // Editable rate cell (admin only): sets the rate for this week
    // When a customer had more than one rate during the week, Payment is every day at its own rate, so it is not "Total × the Rate shown".
    const mixOf = (m, ts) => {
        if (!m || m.size < 2) return '';
        const dn = d => parse(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
        return 'Different rates this week: ' + [...m.entries()].sort((a, b) => a[0] - b[0]).map(([r, x]) => `Rs ${r} → ${Math.round(x.q * 100) / 100}${ts ? ' TS' : ' L'} (${[...x.days].sort().map(dn).join(', ')})`).join(' · ') + '. Payment adds each day at its own rate.';
    };
    const amtTd = (v, mx, span) => `<td class="wk-amt adm-only${mx ? ' wk-mix' : ''}"${span || ''}${mx ? ` data-mix="${esc(mx)}" title="${esc(mx)}"` : ''}>${Math.round(v)}${mx ? '<sup>⚠</sup>' : ''}</td>`;
    const rateTd = (kind, pid, val, extra) => `<td class="${extra || 'wk-rate'} adm-only wk-cell" data-wkk="${kind}" data-wkp="${esc(pid)}" data-cur="${val || ''}">${val || ''}</td>`;
    const hasAf = (s, a) => s.shift === 'afternoon' || s.shift === 'all' || a.some(v => v > 0);
    // Afternoon row: milk goes in the Evening columns only; Morning columns are blocked
    const blk = c => `<td class="${wkCls(c)} wk-blk"></td>`;
    // Line colour (admin): tap a customer's name, choose a colour; tap the name again to clear it. Saved per week.
    wkMarkWeek = fmt(start);
    const marks = (!isEmp() && db.wkMarks && db.wkMarks[wkMarkWeek]) || {};
    const mkAttr = (id, extra) => { const m = marks[id]; return (m || extra) ? ` class="${[extra, m ? 'wk-mk wk-mk-' + m : ''].filter(Boolean).join(' ')}"` : ''; };
    sellers.forEach((s, i) => {
        const r = grid[i], a = aGrid[i], af = hasAf(s, a), span = af ? ' rowspan="2"' : '';
        const t = r.reduce((x, y) => x + y, 0) + a.reduce((x, y) => x + y, 0); all += t; allAmt += amt[i];
        r.forEach((v, c) => colT[c] += v + a[c]);
        body += `<tr${mkAttr(s.id)}><td class="wk-name${isEmp() ? '' : ' wk-mkbtn'}" data-sn="${i + 1}"${isEmp() ? '' : ` data-mk="${s.id}"`}>${esc(s.name)}${endTag(s)}</td>${r.map((v, c) => cellTd(s.id, c, wkNum(v))).join('')}<td class="wk-tot"${span}>${t ? t.toFixed(1) : '0.0'}</td>${rateTd('rate', s.id, rate[i]).replace('<td ', '<td' + span + ' ')}${amtTd(amt[i], mixOf(nMix[i], false), span)}</tr>`;
        if (af) body += `<tr${mkAttr(s.id, 'wk-afr')}><td class="wk-name"><span class="wk-nm">${esc(s.name)}</span> <span class="wk-aft">· دوپہر</span></td>${a.map((v, c) => c % 2 ? blk(c) : cellTd(s.id, c, wkNum(v), 'lit', '', 'afternoon')).join('')}</tr>`;
    });
    if (!sellers.length) body = '<tr><td colspan="18" style="padding:20px;text-align:center">No customers yet</td></tr>';
    const foot = `<tr class="wk-black"><td class="wk-name">Total</td>${colT.map(v => `<td>${Math.round(v * 10) / 10}</td>`).join('')}<td>${all.toFixed(1)}</td><td class="adm-only"></td><td class="adm-only">${Math.round(allAmt)}</td></tr>`;
    // ----- TS customers block (separate, below the normal customers) -----
    let tsBlock = '', tsAll = 0, tsAllAmt = 0;
    const tsColT = new Array(14).fill(0);
    if (tsSellers.length) {
        tsBlock += `<tr class="wk-gap"><td colspan="18"></td></tr><tr class="wk-sec"><td colspan="18">🧮 TS Customers · Fat / LR / TS</td></tr>`;
        const tsRow = (label, cells, cls, no) => `<tr class="${cls}"><td class="wk-name"${no ? ` data-sn="${no}"` : ''}>${label}</td>${cells.join('')}`;
        tsSellers.forEach((s, i) => {
            const l = tGrid[i], al = taGrid[i], af = hasAf(s, al);
            const t = l.reduce((a, b) => a + b, 0) + al.reduce((a, b) => a + b, 0);
            const ts = tTs[i].reduce((a, b) => a + b, 0) + taTs[i].reduce((a, b) => a + b, 0);
            tsAll += t; tsAllAmt += tAmt[i];
            l.forEach((v, c) => { tsColT[c] += v + al[c]; });
            const sub = v => v.reduce((a, b) => a + b, 0);
            const tailEmpty = '<td class="wk-tot"></td><td class="adm-only"></td><td class="adm-only"></td></tr>';
            tsBlock += tsRow(esc(s.name) + endTag(s), l.map((v, c) => cellTd(s.id, c, wkNum(v))), 'wk-b-name', sellers.length + i + 1) + `<td class="wk-tot">${af ? (sub(l) ? sub(l).toFixed(1) : '0.0') : (t ? t.toFixed(1) : '0.0')}</td><td class="wk-rate adm-only"></td><td class="wk-amt adm-only"></td></tr>`;
            tsBlock += tsRow('Fat', l.map((v, c) => cellTd(s.id, c, v ? (tFat[i][c] / v).toFixed(1) : '', 'fat')), 'wk-b-fat') + tailEmpty;
            const lrTail = af ? tailEmpty : '<td class="wk-tot wk-lbl">Total TS</td><td class="wk-lbl adm-only">Rate / TS</td><td class="wk-lbl adm-only">Payment</td></tr>';
            tsBlock += tsRow('LR', l.map((v, c) => cellTd(s.id, c, v ? (tLr[i][c] / v).toFixed(1) : '', 'lr')), 'wk-b-lr') + lrTail;
            const tsTail = `<td class="wk-tot">${wkTs(ts) || '0.00'}</td>${rateTd('rate', s.id, tRate[i])}${amtTd(tAmt[i], mixOf(tMix[i], true))}</tr>`;
            tsBlock += tsRow('TS', tTs[i].map((v, c) => `<td class="${wkCls(c)}">${wkTs(v)}</td>`), 'wk-b-ts') + (af ? tailEmpty : tsTail);
            if (af) {
                const bl = (c, fn) => c % 2 ? blk(c) : fn(c);
                tsBlock += tsRow('<span class="wk-nm">' + esc(s.name) + '</span> <span class="wk-aft">· دوپہر</span>', al.map((v, c) => bl(c, () => cellTd(s.id, c, wkNum(v), 'lit', '', 'afternoon'))), 'wk-b-name wk-afr') + `<td class="wk-tot">${sub(al) ? sub(al).toFixed(1) : '0.0'}</td><td class="wk-rate adm-only"></td><td class="wk-amt adm-only"></td></tr>`;
                tsBlock += tsRow('Fat', al.map((v, c) => bl(c, () => cellTd(s.id, c, v ? (taFat[i][c] / v).toFixed(1) : '', 'fat', '', 'afternoon'))), 'wk-b-fat wk-afr') + tailEmpty;
                tsBlock += tsRow('LR', al.map((v, c) => bl(c, () => cellTd(s.id, c, v ? (taLr[i][c] / v).toFixed(1) : '', 'lr', '', 'afternoon'))), 'wk-b-lr wk-afr') + '<td class="wk-tot wk-lbl">Total TS</td><td class="wk-lbl adm-only">Rate / TS</td><td class="wk-lbl adm-only">Payment</td></tr>';
                tsBlock += tsRow('TS', taTs[i].map((v, c) => c % 2 ? blk(c) : `<td class="${wkCls(c)}">${wkTs(v)}</td>`), 'wk-b-ts wk-afr') + tsTail;
            }
        });
        tsBlock += `<tr class="wk-black"><td class="wk-name">Total</td>${tsColT.map(v => `<td>${Math.round(v * 10) / 10}</td>`).join('')}<td>${tsAll.toFixed(1)}</td><td class="adm-only"></td><td class="adm-only">${Math.round(tsAllAmt)}</td></tr>`;
        const volCol = colT.map((v, c) => v + tsColT[c]);
        tsBlock += `<tr class="wk-sumr"><td class="wk-name">Total Volume</td>${pairTot(volCol)}<td class="wk-tot">${(all + tsAll).toFixed(1)}</td><td class="adm-only"></td><td class="adm-only"></td></tr>`;
    }
    // ----- sales block (admin) -----
    // Purchase side for the summary rows = normal customers + TS customers
    const pColT = colT.map((v, c) => v + tsColT[c]);
    const pAll = all + tsAll, pAmt = allAmt + tsAllAmt;
    let sale = '', saleAll = 0, salePay = 0;
    const gT = new Array(14).fill(0);
    if (blocks.length) {
        sale += `<tr class="wk-gap wk-gap-s adm-only"><td colspan="18"></td></tr><tr class="wk-sec wk-sec-sale adm-only"><td colspan="18">🚚 Sell Milk · Fat / LR / TS</td></tr>`;
        blocks.forEach((b, bi) => {
            const tot = b.l.reduce((x, y) => x + y, 0), ts = b.t.reduce((x, y) => x + y, 0);
            saleAll += tot; salePay += b.pay; b.l.forEach((v, c) => gT[c] += v);
            const row = (label, f, cls, kind, no) => `<tr class="adm-only wk-sl ${cls}"><td class="wk-name"${no ? ` data-sn="${no}"` : ''}>${label}</td>${b.l.map((v, c) => cellTd(b.id, c, f(c, v), kind)).join('')}`;
            sale += row(esc(b.name), (c, v) => wkNum(v), 'wk-b-name', 'slit', bi + 1) + `<td class="wk-tot">${tot.toFixed(1)}</td><td class="wk-rate"></td><td class="wk-amt"></td></tr>`;
            sale += row('Fat', (c, v) => v ? (b.f[c] / v).toFixed(1) : '', 'wk-b-fat', 'sfat') + '<td class="wk-tot"></td><td></td><td></td></tr>';
            sale += row('LR', (c, v) => v ? (b.r[c] / v).toFixed(1) : '', 'wk-b-lr', 'slr') + '<td class="wk-tot wk-lbl">Total TS</td><td class="wk-lbl">Rate / TS</td><td class="wk-lbl">Payment</td></tr>';
            sale += row('TS', (c, v) => wkTs(b.t[c]), 'wk-b-ts', 'x') + `<td class="wk-tot">${wkTs(ts) || '0.00'}</td>${rateTd('srate', b.id, b.rate)}<td class="wk-amt">${Math.round(b.pay)}</td></tr>`;
        });
        const pl = salePay - pAmt, f1 = v => (Math.round(v * 100) / 100).toFixed(2);
        const diff = gT.map((v, c) => v - pColT[c]);
        const lg = (v, span) => `<td${span ? ` colspan="${span}"` : ''} class="${v > 0.005 ? 'gain' : v < -0.005 ? 'loss' : ''}">${f1(v)}</td>`;
        // Dispatch, G. Total Daily and Loss/Gain are merged in pairs: an evening + the next morning (Mon Eve + Tue Morn, Tue Eve + Wed Morn, ...)
        const pairSum = arr => { let h = ''; for (let c = 0; c < 14; c += 2) h += `<td colspan="2">${f1(arr[c] + arr[c + 1])}</td>`; return h; };
        let lgCells = ''; for (let c = 0; c < 14; c += 2) lgCells += lg(diff[c] + diff[c + 1], 2);
        sale += `<tr class="wk-gap adm-only"><td colspan="18"></td></tr>`;
        sale += `<tr class="wk-sumr adm-only"><td class="wk-name">V-Dispatched</td>${pairSum(gT)}<td class="wk-tot">${f1(saleAll)}</td><td></td><td>${Math.round(salePay)}</td></tr>`;
        sale += `<tr class="wk-sumr adm-only"><td class="wk-name">G. Total Daily</td>${pairSum(pColT)}<td class="wk-tot">${f1(pAll)}</td><td></td><td>${Math.round(pAmt)}</td></tr>`;
        sale += `<tr class="wk-sumr wk-lg adm-only"><td class="wk-name">V-Loss/Gain</td>${lgCells}${lg(saleAll - pAll).replace('<td', '<td data-t="1"')}<td></td><td class="${pl >= 0 ? 'gain' : 'loss'}">${Math.round(pl)}</td></tr>`;
        sale += `<tr class="wk-pl adm-only ${pl >= 0 ? 'gain' : 'loss'}"><td colspan="18">${pl >= 0 ? '📈 Weekly Profit' : '📉 Weekly Loss'} (Sale − Purchase): <b>${money(Math.abs(pl))}</b></td></tr>`;
    }
    // ----- employee deliveries (admin) -----
    let dsec = '';
    const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
    if (drops.length) {
        dsec += `<tr class="wk-gap adm-only"><td colspan="18"></td></tr><tr class="wk-sec adm-only"><td colspan="18">🚚 Employee deliveries · milk brought in (trips)</td></tr>`;
        drops.forEach((dp, di) => {
            dsec += `<tr class="wk-gap wk-gap-s adm-only"><td colspan="18"></td></tr><tr class="wk-emp adm-only"><td colspan="18">👤 ${esc(dp.name)}</td></tr>`;
            const maxT = dp.trips.size ? Math.max(...dp.trips.keys()) : 0, n = Math.min(8, Math.max(2, maxT + 1));
            for (let t = 1; t <= n; t++) {
                const row = dp.trips.get(t) || new Array(14).fill(0);
                dsec += `<tr class="adm-only wk-b-drop"><td class="wk-name">${esc(dp.name)} · Trip ${t}</td>${row.map((v, c) => cellTd(dp.emp, c, wkNum(v), 'drop', ` data-wkt="${t}"`)).join('')}<td class="wk-tot">${wkNum(row.reduce((a, b) => a + b, 0))}</td><td class="adm-only"></td><td class="adm-only"></td></tr>`;
            }
            const dT = dp.dcol.reduce((a, b) => a + b, 0), cT = dp.ccol.reduce((a, b) => a + b, 0), diff = dp.dcol.map((v, c) => v - dp.ccol[c]);
            const dcls = v => (v > 0.005 ? 'gain' : v < -0.005 ? 'loss' : '');
            dsec += `<tr class="wk-black adm-only"><td class="wk-name">${esc(dp.name)} · Delivered</td>${dp.dcol.map(v => `<td>${v ? f2(v) : '0'}</td>`).join('')}<td>${f2(dT)}</td><td class="adm-only"></td><td class="adm-only"></td></tr>`;
            dsec += `<tr class="wk-dinfo adm-only"><td class="wk-name">Collected from customers</td>${dp.ccol.map((v, c) => cellTd(dp.emp, c, v ? f2(v) : '', 'x')).join('')}<td class="wk-tot">${f2(cT)}</td><td class="adm-only"></td><td class="adm-only"></td></tr>`;
            dsec += `<tr class="wk-dinfo wk-dd adm-only"><td class="wk-name">Delivered − Collected</td>${diff.map((v, c) => `<td class="${wkCls(c)} ${dcls(v)}">${Math.abs(v) < 0.005 ? '' : f2(v)}</td>`).join('')}<td class="wk-tot ${dcls(dT - cT)}">${f2(dT - cT)}</td><td class="adm-only"></td><td class="adm-only"></td></tr>`;
        });
    }
    $('#wkTable').innerHTML = `<thead>${h1}${h2}</thead><tbody>${body}${foot}${tsBlock}${sale}${dsec}</tbody>`;
    wkSerialCol();
    const mor = pColT.reduce((a, v, c) => a + (c % 2 === 1 ? v : 0), 0);
    const aft = aGrid.concat(taGrid).reduce((a, r) => a + r.reduce((x, y) => x + y, 0), 0), eve = pAll - mor - aft;
    $('#wkSum').classList.toggle('wk-sum4', aft > 0);
    $('#wkSum').innerHTML = `<div><small>Total</small><b>${lit(pAll)}</b></div><div><small>🌅 Morning</small><b>${lit(mor)}</b></div>${aft > 0 ? `<div><small>☀️ Afternoon</small><b>${lit(aft)}</b></div>` : ''}<div><small>🌇 Evening</small><b>${lit(eve)}</b></div>`;
}

// Serial numbers get their own narrow column; label rows (Total, Fat, LR ...) span both columns, full-width rows get one more
function wkSerialCol() {
    const t = $('#wkTable');
    t.querySelectorAll('thead tr:first-child').forEach(tr => {
        const th = document.createElement('th'); th.rowSpan = 2; th.className = 'wk-sno'; th.textContent = '#';
        tr.insertBefore(th, tr.firstChild);
        const nm = tr.querySelector('th.wk-name'); if (nm) nm.classList.add('wk-cnh');
    });
    t.querySelectorAll('tbody tr').forEach(tr => {
        const first = tr.firstElementChild; if (!first) return;
        if (first.colSpan === 18) { first.colSpan = 19; return; }
        if (!first.classList.contains('wk-name')) return;
        if (first.dataset.sn) {
            const td = document.createElement('td'); td.className = 'wk-sno'; td.textContent = first.dataset.sn;
            tr.insertBefore(td, first); first.classList.add('wk-cn');
        } else first.colSpan = 2;
    });
    wkGridCols(t);
    applyRateCol();
}

// Real column number of every box (rowspan / colspan aware). The Rate column is number 17.
function wkGridCols(t) {
    const busy = [];
    [...t.tBodies[0].rows].forEach(tr => {
        const occ = busy.map(v => v > 0);
        let col = 0;
        [...tr.cells].forEach(td => {
            while (occ[col]) col++;
            td.dataset.gc = col;
            if (col === 17 && td.colSpan === 1) td.classList.add('wk-rc');
            if (td.rowSpan > 1) for (let k = 0; k < td.colSpan; k++) busy[col + k] = td.rowSpan;
            col += td.colSpan;
        });
        occ.forEach((o, i) => { if (o) busy[i]--; });
        busy.forEach((v, i) => { if (v > 0 && !occ[i]) busy[i] = v - 1; });
    });
    const hr = t.querySelector('thead th.wk-rate'); if (hr) hr.classList.add('wk-rc');
}
function applyRateCol() {
    const t = $('#wkTable'); if (!t) return;
    t.classList.toggle('rate-hidden', !wk.showRate);
    const b = $('#wkRateBtn'); if (b) b.textContent = wk.showRate ? '‹' : '›';
}

function wkCsv() {
    const { start, sellers, grid, amt, rate, aGrid, tsSellers, taGrid, tGrid, tAmt, tRate } = wkData();
    const head = ['Customer', 'Mon Eve']; for (let d = 1; d <= 6; d++) head.push(WK_DAYS[d] + ' Morn', WK_DAYS[d] + ' Eve'); head.push('Mon Morn', 'Total');
    if (!isEmp()) head.push('Rate', 'Amount');
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    const rows = [head.map(q).join(',')];
    const line = (name, g, rt, am) => [q(name), ...g.map(wkNum), wkNum(g.reduce((a, b) => a + b, 0)), ...(isEmp() ? [] : [rt || '', Math.round(am)])].join(',');
    sellers.forEach((s, i) => {
        rows.push(line(s.name, grid[i], rate[i], amt[i]));
        if (aGrid[i].some(v => v > 0)) rows.push(line(s.name + ' (Afternoon)', aGrid[i], '', 0));
    });
    if (tsSellers.length) {
        rows.push('');
        rows.push(q('TS Customers (Fat / LR / TS)'));
        tsSellers.forEach((s, i) => {
            rows.push(line(s.name + ' [TS]', tGrid[i], tRate[i], tAmt[i]));
            if (taGrid[i].some(v => v > 0)) rows.push(line(s.name + ' [TS] (Afternoon)', taGrid[i], '', 0));
        });
    }
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'Weekly-Sheet-' + fmt(start) + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

function showWeekSheet() { showPage('weekPage'); wkRender(); window.scrollTo(0, 0); }

/* ================= Employee deliveries (trips) =================
   An employee collects milk from customers and brings it in one or more trips. Every trip is one record. */
function dropStore() { return (db.deliveries = db.deliveries || []); }
function dropsAt(emp, date, sh) { return dropStore().filter(d => d.emp === emp && d.date === date && d.shift === sh).sort((a, b) => a.trip - b.trip); }
function empNameOf(u) { const e = (db.employees || []).find(x => x.username === u); return e ? e.name : (session && u === session.user ? session.name : u); }

// create / change / remove one trip (litres '' or 0 removes it)
function saveDrop(emp, date, sh, trip, raw) {
    const v = parseFloat(raw), cur = dropsAt(emp, date, sh).find(d => d.trip === trip);
    if (raw === '' || isNaN(v) || v <= 0) { if (cur) db.deliveries = dropStore().filter(d => d !== cur); save(); return; }
    const litres = Math.round(v * 100) / 100;
    if (cur) cur.litres = litres;
    else {
        const now = new Date();
        dropStore().push({ id: uid(), emp, empName: empNameOf(emp), by: emp, date, shift: sh, trip, litres, time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, ts: String(now.getTime()) });
    }
    save();
}

const dlv = { emp: null, date: null };
function dlvSelf() { return isEmp() && !isCounter(); }
function dlvStaff() { return (db.employees || []).filter(e => !e.counter); }
function dlvTarget() { return dlvSelf() ? session.user : (dlv.emp || (dlvStaff()[0] || {}).username || ''); }
function dlvDate() { return isEmp() ? todayStr() : (dlv.date || todayStr()); }

function openDeliveryModal() {
    dlv.date = null;
    if (!dlvSelf() && !dlvStaff().length) return openModal('🚚 Deliveries', '<p>Please add an employee first.</p>');
    if (dlvSelf() && !curEmp()) return openModal('🚚 Deliveries', '<p>Your employee profile is not loaded yet. Please try again in a moment.</p>');
    openModal('🚚 Milk Deliveries', '<div id="dlvBody"></div>');
    dlvRender();
}

function dlvRender() {
    const box = $('#dlvBody'); if (!box) return;
    const emp = dlvTarget(), date = dlvDate(), shifts = dlvSelf() ? empShifts().filter(x => x !== 'afternoon') : ['morning', 'evening'];
    if (!shifts.length) { box.innerHTML = '<p class="note">Trips are recorded for Morning and Evening shifts only.</p>'; return; }
    const nameOf = s => s === 'morning' ? '🌅 Morning' : '🌇 Evening';
    const defSh = shifts.includes(nowShift()) ? nowShift() : shifts[0];
    const keepSh = ($('#dlvShift') && shifts.includes($('#dlvShift').value)) ? $('#dlvShift').value : defSh;
    const mine = scopeEntries(db.entries).filter(e => e.type === 'buy' && e.by === emp && e.date === date);
    const canChange = !isEmp() || date === todayStr();
    let totalD = 0, totalC = 0;
    const blocks = ['morning', 'evening'].map(sh => {
        const list = dropsAt(emp, date, sh), d = sum(list, x => x.litres), c = sum(mine.filter(e => e.shift === sh || (sh === 'evening' && e.shift === 'afternoon')), e => e.litres);
        totalD += d; totalC += c;
        if (!list.length && !c) return '';
        const diff = d - c;
        return `<div class="dlv-sh"><div class="dlv-sh-h"><b>${nameOf(sh)}</b><span>Collected ${lit(c)} · Delivered ${lit(d)}</span></div>
            ${list.map(x => `<div class="dlv-trip"><span>Trip ${x.trip}</span><b>${lit(x.litres)}</b><small>${esc(x.time || '')}</small>${canChange ? `<button class="del" onclick="dlvDel('${x.id}')">✕</button>` : '<span></span>'}</div>`).join('') || '<p class="note">No trip added yet.</p>'}
            <div class="dlv-diff ${diff > 0.005 ? 'gain' : diff < -0.005 ? 'loss' : ''}">${Math.abs(diff) < 0.005 ? 'Delivered = Collected ✔' : diff > 0 ? `Delivered ${lit(diff)} more than collected` : `Short by ${lit(-diff)} (collected − delivered)`}</div></div>`;
    }).join('');
    box.innerHTML = `
        ${dlvSelf() ? `<p class="dlv-who">${esc(session.name)} · ${longDate(parse(date))}</p>` : `
        <label>Employee</label><select id="dlvEmp" onchange="dlv.emp=this.value;dlvRender()">${dlvStaff().map(e => `<option value="${esc(e.username)}"${e.username === emp ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</select>
        ${isEmp() ? '<p class="note">Trips can be entered for today only.</p>' : `<label>Date</label><input type="date" id="dlvDate" value="${date}" max="${todayStr()}" onchange="dlv.date=this.value||null;dlvRender()">`}`}
        ${canChange ? `<div class="row2"><div><label>Shift</label><select id="dlvShift">${shifts.map(s => `<option value="${s}"${s === keepSh ? ' selected' : ''}>${nameOf(s)}</option>`).join('')}</select></div>
        <div><label>Litres brought</label><input id="dlvLit" type="text" inputmode="decimal" placeholder="0" autocomplete="off" oninput="this.value=cleanNum(this.value)"></div></div>
        <button class="btn" onclick="dlvAdd()">➕ Add Trip</button>
        <p class="note">Add one trip each time you bring milk. If you bring milk 2 or 3 times, add each trip separately.</p>` : '<p class="note">Past days can only be changed by the Admin.</p>'}
        <h4 class="dlv-h">${date === todayStr() ? 'Today' : longDate(parse(date))}</h4>
        ${blocks || '<p class="note">Nothing recorded for this day yet.</p>'}
        ${blocks ? `<div class="dlv-total"><span>Total delivered</span><b>${lit(totalD)}</b><span>Total collected</span><b>${lit(totalC)}</b></div>` : ''}`;
}

function dlvAdd() {
    const emp = dlvTarget(), date = dlvDate(), sh = $('#dlvShift').value, v = parseFloat($('#dlvLit').value);
    if (!(v > 0)) { toast('Enter the litres brought'); return; }
    if (isEmp() && !empShifts().includes(sh)) { toast('This shift is not assigned to you'); return; }
    const trip = Math.max(0, ...dropsAt(emp, date, sh).map(d => d.trip)) + 1;
    saveDrop(emp, date, sh, trip, String(v));
    toast(`Trip ${trip} added ✔`);
    dlvRender(); render();
}
function dlvDel(id) {
    const d = dropStore().find(x => x.id === id); if (!d) return;
    db.deliveries = dropStore().filter(x => x !== d); save(); toast('Trip removed'); dlvRender(); render();
}

// Dashboard panel (employees): today's deliveries at a glance
function renderDlvPanel() {
    const p = $('#dlvPanel'); if (!p) return;
    p.hidden = !dlvSelf();
    if (!dlvSelf()) return;
    const t = todayStr(), me = session.user;
    const d = sum(dropStore().filter(x => x.emp === me && x.date === t), x => x.litres);
    const c = sum(scopeEntries(db.entries).filter(e => e.type === 'buy' && e.by === me && e.date === t), e => e.litres);
    const trips = dropStore().filter(x => x.emp === me && x.date === t).length;
    $('#dlvSum').innerHTML = `<div><small>Collected today</small><b>${lit(c)}</b></div><div><small>Delivered today</small><b>${lit(d)}</b></div><div><small>Trips</small><b>${trips}</b></div>`;
}

/* Weekly Sheet: tap any cell to change it (litres, Fat, LR, rate), for purchases and for sales */
let wkOpenCell = null;

const wkSaleList = (bid, d, sh) => db.entries.filter(e => e.type === 'sell' && e.personId === bid && e.date === d && e.shift === sh);
const wkNumOrEmpty = x => (x > 0 ? String(Math.round(x * 100) / 100) : '');

// Keep SNF / TS / amount of an entry in step with its litres, Fat and LR
function wkRecalcTs(e) {
    const ok = e.fat > 0 && e.lr > 0 && e.litres > 0;
    e.snf = ok ? Math.round(smSnfOf(e.fat, e.lr) * 100) / 100 : 0;
    e.totalSolids = ok ? tsOf(e.fat, e.lr, e.litres) : 0;
    if (e.type === 'sell') e.amount = e.rate > 0 ? smR2(e.totalSolids * e.rate) : 0;
    if (e.type === 'buy') e.amount = 0;
    e.updatedAt = new Date().toISOString();
}

// current value shown in the editor
function wkVal(td) {
    const k = td.dataset.wkk || 'lit', p = td.dataset.wkp, d = td.dataset.wkd, s = td.dataset.wks;
    if (k === 'lit') return cellValue(p, d, s);
    if (k === 'fat' || k === 'lr') { const m = cellEntries(p, d, s); return m.length ? wkNumOrEmpty(m[0][k]) : ''; }
    if (k === 'drop') { const x = dropsAt(p, d, s).find(z => z.trip === +td.dataset.wkt); return x ? wkNumOrEmpty(x.litres) : ''; }
    if (k === 'slit') { const m = wkSaleList(p, d, s); return m.length ? wkNumOrEmpty(sum(m, e => e.litres)) : ''; }
    if (k === 'sfat' || k === 'slr') { const m = wkSaleList(p, d, s); return m.length ? wkNumOrEmpty(m[0][k === 'sfat' ? 'fat' : 'lr']) : ''; }
    return td.dataset.cur || '';
}

// Fat / LR of a purchase (TS customer) or of a sale
function wkSetField(list, field, raw, what) {
    if (!list.length) { toast(`Enter the ${what} litres first, then the ${field === 'fat' ? 'Fat' : 'LR'}`); return false; }
    const v = parseFloat(raw);
    list.forEach(e => { e[field] = (raw === '' || isNaN(v)) ? 0 : v; wkRecalcTs(e); });
    return true;
}

function wkSaveSaleLitres(bid, d, sh, raw) {
    const list = wkSaleList(bid, d, sh), v = parseFloat(raw);
    if (raw === '' || isNaN(v) || v <= 0) {
        if (list.length) db.entries = db.entries.filter(e => !list.includes(e));
        return;
    }
    if (list.length) {
        list[0].litres = Math.round(v * 100) / 100;
        const extra = list.slice(1); if (extra.length) db.entries = db.entries.filter(e => !extra.includes(e));
        wkRecalcTs(list[0]);
    } else {
        const by = db.buyers.find(x => x.id === bid); if (!by) return;
        const now = new Date();
        db.entries.push({
            id: uid(), ts: String(now.getTime()), type: 'sell', personId: bid, buyerName: by.name, date: d, shift: sh,
            litres: Math.round(v * 100) / 100, fat: 0, lr: 0, snf: 0, totalSolids: 0, rate: 0, amount: 0,
            time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, createdAt: now.toISOString()
        });
        toast('Sale added — now enter the Fat and LR below');
    }
}

// New rate for this week (applies to every entry of the week, like Rate Management)
function wkSaveRate(kind, pid, raw) {
    if (isEmp()) return;
    const v = parseFloat(raw);
    if (!(v > 0)) { toast('Enter a rate greater than 0'); return; }
    const start = wkStartDate(), end = addDays(start, 7), sKey = fmt(start);
    rateStore().push({
        id: uid(), batch: uid(), party: kind === 'srate' ? 'buyer' : 'seller', personId: pid, rate: smR2(v), method: 'range',
        week: sKey, from: sKey, to: fmt(end), createdAt: new Date().toISOString()
    });
    // entries of this week must follow the new rate instead of an old saved one
    db.entries.forEach(e => {
        if (e.personId !== pid || !['morning', 'evening', 'afternoon'].includes(e.shift) || weekStart(e.date, e.shift) !== sKey) return;
        e.rate = 0; e.amount = 0;
    });
    toast(`Rate set to Rs. ${smR2(v)} for this week ✔`);
}

function wkCommit(td, val) {
    const k = td.dataset.wkk || 'lit', p = td.dataset.wkp, d = td.dataset.wkd, s = td.dataset.wks;
    if (k === 'lit') {
        const seller = db.sellers.find(x => x.id === p), had = cellEntries(p, d, s).length;
        saveCell(p, d, s, val, true);
        if (seller && seller.type === 'ts' && !had && val !== '' && parseFloat(val) > 0) toast('Entry added — now enter the Fat and LR below');
        return true;
    }
    if (k === 'fat' || k === 'lr') {
        if (!canEditCell(p, d, s)) return false;
        const ok = wkSetField(cellEntries(p, d, s), k, val, 'milk');
        if (ok) save();
        return ok;
    }
    if (isEmp()) return false;
    if (k === 'drop') { saveDrop(p, d, s, +td.dataset.wkt, val); return true; }
    if (k === 'slit') { wkSaveSaleLitres(p, d, s, val); save(); return true; }
    if (k === 'sfat' || k === 'slr') {
        const ok = wkSetField(wkSaleList(p, d, s), k === 'sfat' ? 'fat' : 'lr', val, 'sale');
        if (ok) save();
        return ok;
    }
    if (k === 'rate' || k === 'srate') { wkSaveRate(k, p, val); save(); return true; }
    return false;
}

function wkCloseCell(commit) {
    const td = wkOpenCell; if (!td) return;
    wkOpenCell = null;
    const inp = td.querySelector('input');
    const val = inp ? inp.value : '';
    td.removeAttribute('data-open');
    let done = false;
    if (commit && val !== wkVal2(td)) done = wkCommit(td, val);
    render();
    if (done && !document.querySelector('.toast.show')) toast(val === '' ? 'Value cleared' : 'Saved ✔');
}
const wkVal2 = td => td._orig === undefined ? '' : td._orig;

function wkOpenCellEdit(td) {
    if (!td || wkOpenCell) return;
    if (!td.dataset.wkp) return;
    const cur = wkVal(td);
    td._orig = cur;
    td.dataset.open = '1';
    td.innerHTML = `<input class="wk-in" type="text" inputmode="decimal" autocomplete="off" value="${cur}" oninput="this.value=cleanNum(this.value)">`;
    wkOpenCell = td;
    const inp = td.querySelector('input');
    if (inp) { inp.focus(); inp.select(); }
}


// ----- Line colour for customers in the Weekly Sheet -----
let wkMarkWeek = '';
function wkMarkSet(id, code) {
    db.wkMarks = db.wkMarks || {};
    const wkm = (db.wkMarks[wkMarkWeek] = db.wkMarks[wkMarkWeek] || {});
    if (code) wkm[id] = code; else delete wkm[id];
    if (!Object.keys(wkm).length) delete db.wkMarks[wkMarkWeek];
    save(); closeModal(); wkRender();
}
function wkMarkClick(id) {
    if (isEmp()) return;
    if (((db.wkMarks || {})[wkMarkWeek] || {})[id]) { wkMarkSet(id, ''); return; }   // already coloured: back to white
    const p = db.sellers.find(x => x.id === id);
    openModal('🎨 Mark line' + (p ? ' · ' + esc(p.name) : ''), `
        <p class="note">Choose a colour for this line. Tap the customer's name again to remove it.</p>
        <div class="mk-pick">
            <button type="button" class="mk-btn mk-y" onclick="wkMarkSet('${id}','y')">Yellow</button>
            <button type="button" class="mk-btn mk-p" onclick="wkMarkSet('${id}','p')">Pink</button>
        </div>`);
}

// Delegated: one listener for the whole sheet
document.addEventListener('click', ev => {
    if (ev.target.closest && ev.target.closest('#wkRateBtn')) { wk.showRate = !wk.showRate; applyRateCol(); return; }
    const mx = ev.target.closest && ev.target.closest('#weekPage td[data-mix]');
    if (mx) { toast(mx.dataset.mix); return; }
    const nm = ev.target.closest && ev.target.closest('#weekPage td[data-mk]');
    if (nm) { if (wkOpenCell) wkCloseCell(true); wkMarkClick(nm.dataset.mk); return; }
    const td = ev.target.closest && ev.target.closest('#weekPage td[data-wkp]');
    if (td) {
        if (ev.target.tagName === 'INPUT') return;          // already typing in this cell
        if (wkOpenCell && wkOpenCell !== td) wkCloseCell(true);
        wkOpenCellEdit(td);
        return;
    }
    // tapping anywhere else closes the open cell and saves it
    if (wkOpenCell && !(ev.target.closest && ev.target.closest('.wk-in'))) wkCloseCell(true);
});
// Arrow keys move between the boxes: Up / Down = same column, Left / Right = same line
function wkNeighbour(td, key) {
    const ok = x => x.dataset.wkp && x.offsetParent && !(x.classList.contains('wk-rc') && !wk.showRate);
    const tr = td.parentNode, gc = +td.dataset.gc;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const cells = [...tr.cells].filter(ok).sort((a, b) => a.dataset.gc - b.dataset.gc), i = cells.indexOf(td);
        return key === 'ArrowRight' ? cells[i + 1] : cells[i - 1];
    }
    const next = r => (key === 'ArrowDown' ? r.nextElementSibling : r.previousElementSibling);
    for (let row = next(tr); row; row = next(row)) {
        const c = [...row.cells].find(x => +x.dataset.gc === gc && ok(x));
        if (c) return c;
    }
    return null;
}
function wkOpenLike(ref) {
    const q = Object.entries({ wkk: ref.wkk, wkp: ref.wkp, wkd: ref.wkd, wks: ref.wks, wkt: ref.wkt }).filter(([, v]) => v !== undefined).map(([k, v]) => `[data-${k}="${v}"]`).join('');
    const td = $('#wkTable').querySelector('td' + q);
    if (td) { wkOpenCellEdit(td); td.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
document.addEventListener('keydown', ev => {
    if (!wkOpenCell) return;
    if (ev.key === 'Enter') { ev.preventDefault(); wkCloseCell(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); wkCloseCell(false); }
    else if (ev.key === 'Tab') { ev.preventDefault(); wkCloseCell(true); }
    else if (/^Arrow(Up|Down|Left|Right)$/.test(ev.key)) {
        const nb = wkNeighbour(wkOpenCell, ev.key); if (!nb) return;
        ev.preventDefault();
        const ref = Object.assign({}, nb.dataset);
        wkCloseCell(true);
        wkOpenLike(ref);
    }
});
document.addEventListener('focusout', ev => {
    if (wkOpenCell && ev.target && ev.target.classList && ev.target.classList.contains('wk-in')) {
        setTimeout(() => { if (wkOpenCell && !wkOpenCell.contains(document.activeElement)) wkCloseCell(true); }, 120);
    }
}, true);

(function () {
    // toggle buttons
    const bar = (active) => `<div class="view-toggle"><button type="button" class="${active === 'd' ? 'on' : ''}" data-vt="d">📊 Daily Dashboard</button><button type="button" class="${active === 'w' ? 'on' : ''}" data-vt="w">📅 Weekly Sheet</button></div>`;
    const dash = $('#dashPage'), welcome = dash.querySelector('.welcome');
    welcome.insertAdjacentHTML('afterend', bar('d'));
    const pg = document.createElement('main');
    pg.className = 'container week-page'; pg.id = 'weekPage'; pg.hidden = true;
    pg.innerHTML = `
        <div class="welcome"><div><h1>Weekly Sheet</h1><p>Milk purchased · Morning and Evening shifts</p></div></div>
        ${bar('w')}
        <div class="nav-row">
            <button class="pill" id="wkPrev">← Previous Week</button>
            <button class="pill" id="wkCur">Current Week</button>
            <button class="pill" id="wkNext">Next Week →</button>
            <button class="pill" id="wkCsv">⬇ Excel (CSV)</button>
        </div>
        <p class="range-label" id="wkLabel"></p>
        <section class="wk-sum" id="wkSum"></section>
        <div class="wk-legend" id="wkLegend"></div>
        <div class="wk-wrap"><table class="wk-table" id="wkTable"></table></div>
        <p class="ds-note">Only purchased milk (litres) is shown. Tap a cell to change a value.</p>`;
    dash.insertAdjacentElement('afterend', pg);
    PAGES.push('weekPage');
    document.addEventListener('click', ev => {
        const b = ev.target.closest && ev.target.closest('[data-vt]'); if (!b) return;
        if (b.dataset.vt === 'w') { wk.offset = 0; showWeekSheet(); } else showDashboard();
    });
    $('#wkPrev').onclick = () => { wk.offset--; wkRender(); };
    $('#wkNext').onclick = () => { wk.offset++; wkRender(); };
    $('#wkCur').onclick = () => { wk.offset = 0; wkRender(); };
    $('#wkCsv').onclick = wkCsv;
    const baseRender = render;
    render = function () { baseRender(); wkRender(); };
})();

/* ================= Employee Report (admin) =================
   Daily / Weekly report of the milk every employee collected from customers and brought in (trips).
   Tap an employee's name to open his own sheet: which customers' milk he collected and which he did not. */
const er = { mode: 'week', offset: 0, dayOffset: 0, emp: null };
const erRowOrder = (a, b) => (Number(a.excelRow) || 1e9) - (Number(b.excelRow) || 1e9) || String(a.name).localeCompare(String(b.name));
const erStaff = () => (db.employees || []).filter(e => e.username && !e.counter).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const erStart = () => addDays(parse(weekStart(todayStr(), nowShift())), er.offset * 7);
const erDayStr = () => fmt(addDays(parse(todayStr()), er.dayOffset));
// shifts in which this employee is expected to collect from this customer (afternoon milk is shown with the evening)
const erExpect = (s, emp) => {
    const sh = SHIFT_OPTIONS[s.shift] || SHIFT_OPTIONS.both, es = SHIFT_SETS[emp.shift] || SHIFT_SETS.both;
    const ok = sh.filter(x => es.includes(x));
    return { morning: ok.includes('morning'), evening: ok.includes('evening') || ok.includes('afternoon') };
};
const erShiftOf = e => (e.shift === 'morning' ? 'morning' : 'evening');
const erPast = (d, sh) => d < todayStr() || (d === todayStr() && sh === 'morning' && nowShift() === 'evening');
const erCls = v => (v > 0.005 ? 'er-gain' : v < -0.005 ? 'er-loss' : '');
const erSigned = v => (Math.abs(v) < 0.005 ? '0' : (v > 0 ? '+' : '−') + wkNum(Math.abs(v)));

// everything about one employee for the selected week
function erWeek(emp) {
    const start = erStart(), me = emp.username;
    const colDate = c => fmt(addDays(start, Math.floor((c + 1) / 2))), colShift = c => (c % 2 === 0 ? 'evening' : 'morning');
    const lo = colDate(0), hi = colDate(13);
    const wb = db.entries.filter(e => e.type === 'buy' && e.date >= lo && e.date <= hi && (e.shift === 'morning' || e.shift === 'evening' || e.shift === 'afternoon'));
    const colOf = (date, sh) => { const d = Math.round((parse(date) - start) / 86400000), c = sh === 'morning' ? 2 * d - 1 : 2 * d; return c < 0 || c > 13 ? -1 : c; };
    const ids = new Set((emp.customers || []));
    wb.forEach(e => { if (e.by === me) ids.add(e.personId); });
    const custs = [...ids].map(id => db.sellers.find(s => s.id === id)).filter(Boolean).sort(erRowOrder);
    let missed = 0;
    const rows = custs.map(s => {
        const exp = erExpect(s, emp);
        const cells = [];
        for (let c = 0; c < 14; c++) {
            const d = colDate(c), sh = colShift(c);
            const m = wb.filter(e => e.personId === s.id && e.date === d && erShiftOf(e) === sh);
            const mine = sum(m.filter(e => e.by === me), e => e.litres), other = sum(m.filter(e => e.by !== me), e => e.litres);
            const miss = !mine && !other && exp[sh] && erPast(d, sh);
            if (miss) missed++;
            cells.push({ mine, other, miss });
        }
        return { s, cells };
    });
    const ccol = new Array(14).fill(0);
    wb.forEach(e => { if (e.by === me) { const c = colOf(e.date, erShiftOf(e)); if (c >= 0) ccol[c] += Number(e.litres) || 0; } });
    const trips = new Map(), dcol = new Array(14).fill(0);
    dropStore().filter(d => d.emp === me).forEach(d => {
        const c = colOf(d.date, d.shift === 'morning' ? 'morning' : 'evening'); if (c < 0) return;
        if (!trips.has(d.trip)) trips.set(d.trip, new Array(14).fill(0));
        trips.get(d.trip)[c] += Number(d.litres) || 0; dcol[c] += Number(d.litres) || 0;
    });
    const coll = ccol.reduce((a, b) => a + b, 0), deliv = dcol.reduce((a, b) => a + b, 0);
    const served = rows.filter(r => r.cells.some(x => x.mine > 0)).length;
    return { emp, start, rows, ccol, dcol, trips, coll, deliv, served, assigned: (emp.customers || []).length, missed };
}

// the same for one day
function erDay(emp) {
    const date = erDayStr(), me = emp.username;
    const day = db.entries.filter(e => e.type === 'buy' && e.date === date && (e.shift === 'morning' || e.shift === 'evening' || e.shift === 'afternoon'));
    const ids = new Set(emp.customers || []);
    day.forEach(e => { if (e.by === me) ids.add(e.personId); });
    const custs = [...ids].map(id => db.sellers.find(s => s.id === id)).filter(Boolean).sort(erRowOrder);
    let missed = 0;
    const rows = custs.map(s => {
        const exp = erExpect(s, emp), one = {};
        ['morning', 'evening'].forEach(sh => {
            const m = day.filter(e => e.personId === s.id && erShiftOf(e) === sh);
            const mine = sum(m.filter(e => e.by === me), e => e.litres), other = sum(m.filter(e => e.by !== me), e => e.litres);
            const miss = !mine && !other && exp[sh] && erPast(date, sh);
            if (miss) missed++;
            one[sh] = { mine, other, miss, due: exp[sh] };
        });
        return { s, one };
    });
    const trips = dropStore().filter(d => d.emp === me && d.date === date).sort((a, b) => (a.shift === b.shift ? a.trip - b.trip : a.shift === 'morning' ? -1 : 1));
    const coll = sum(day.filter(e => e.by === me), e => e.litres), deliv = sum(trips, d => d.litres);
    const served = rows.filter(r => r.one.morning.mine > 0 || r.one.evening.mine > 0).length;
    return { emp, date, rows, trips, coll, deliv, served, assigned: (emp.customers || []).length, missed };
}

function erRender() {
    const pg = $('#empRepPage'); if (!pg || pg.hidden) return;
    const week = er.mode === 'week';
    pg.querySelectorAll('[data-ermode]').forEach(b => b.classList.toggle('on', b.dataset.ermode === er.mode));
    $('#erPrev').textContent = week ? '← Previous Week' : '← Previous Day';
    $('#erCur').textContent = week ? 'Current Week' : 'Today';
    $('#erNext').textContent = week ? 'Next Week →' : 'Next Day →';
    if (week) { const s = erStart(); $('#erLabel').textContent = `Monday evening – Monday morning · ${longDate(s)} – ${longDate(addDays(s, 7))}`; }
    else $('#erLabel').textContent = longDate(parse(erDayStr()));
    const staff = erStaff();
    const emp = er.emp && staff.find(e => e.username === er.emp);
    if (!emp) { er.emp = null; $('#erBody').innerHTML = erList(staff, week); return; }
    $('#erBody').innerHTML = week ? erWeekHtml(emp) : erDayHtml(emp);
}

function erList(staff, week) {
    if (!staff.length) return '<p class="note" style="padding:14px">Please add an employee first.</p>';
    let tc = 0, td = 0;
    const rows = staff.map(e => {
        const d = week ? erWeek(e) : erDay(e), diff = d.deliv - d.coll;
        tc += d.coll; td += d.deliv;
        return `<tr><td class="er-name" data-eremp="${esc(e.username)}">${esc(e.name)}</td><td>${d.served} / ${d.assigned}</td><td>${lit(d.coll)}</td><td>${lit(d.deliv)}</td><td class="${erCls(diff)}">${erSigned(diff)}</td></tr>`;
    }).join('');
    const df = td - tc;
    return `<div class="table-wrap"><table class="er-tbl">
        <thead><tr><th>Employee</th><th>Customers served</th><th>Collected</th><th>Delivered</th><th>Difference</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th>Total</th><th></th><th>${lit(tc)}</th><th>${lit(td)}</th><th class="${erCls(df)}">${erSigned(df)}</th></tr></tfoot></table></div>
        <p class="ds-note">Collected = milk entered from customers. Delivered = trips brought in. Tap an employee's name to see his sheet.</p>`;
}

function erSummary(d) {
    const diff = d.deliv - d.coll;
    return `<section class="wk-sum"><div><small>Collected</small><b>${lit(d.coll)}</b></div><div><small>Delivered</small><b>${lit(d.deliv)}</b></div><div><small>Difference</small><b class="${erCls(diff)}">${erSigned(diff)}</b></div></section>
        <p class="ds-note">${d.served} of ${d.assigned} customers served${d.missed ? ` · <b class="er-loss">${d.missed} not collected</b>` : ' · nothing missed'}</p>`;
}

function erWeekHtml(emp) {
    const d = erWeek(emp), start = d.start;
    const dayCell = (i, span) => `<th colspan="${span}" class="wk-day">${WK_DAYS[i % 7]}<small>${addDays(start, i).getDate()}/${addDays(start, i).getMonth() + 1}</small></th>`;
    let h1 = '<tr><th rowspan="2" class="wk-name">Customer</th>' + dayCell(0, 1);
    for (let i = 1; i <= 6; i++) h1 += dayCell(i, 2);
    h1 += dayCell(7, 1) + '<th rowspan="2" class="wk-tot">Total</th></tr>';
    let h2 = '<tr><th class="wk-sub">Eve</th>';
    for (let i = 1; i <= 6; i++) h2 += '<th class="wk-sub">Morn</th><th class="wk-sub">Eve</th>';
    h2 += '<th class="wk-sub">Morn</th></tr>';
    const cell = (x, c) => x.miss ? `<td class="${wkCls(c)} er-miss" title="Not collected">✗</td>`
        : x.mine ? `<td class="${wkCls(c)}">${wkNum(x.mine)}</td>`
        : x.other ? `<td class="${wkCls(c)} er-oth" title="Entered by someone else">${wkNum(x.other)}</td>` : `<td class="${wkCls(c)}"></td>`;
    let body = d.rows.map((r, i) => {
        const t = r.cells.reduce((a, x) => a + x.mine, 0);
        return `<tr><td class="wk-name"><span class="wk-sn">${i + 1}</span>${esc(r.s.name)}</td>${r.cells.map(cell).join('')}<td class="wk-tot">${t ? t.toFixed(1) : '0.0'}</td></tr>`;
    }).join('') || '<tr><td colspan="16" style="padding:18px;text-align:center">No customers assigned to this employee</td></tr>';
    const black = (label, arr, total) => `<tr class="wk-black"><td class="wk-name">${label}</td>${arr.map(v => `<td>${v ? Math.round(v * 10) / 10 : '0'}</td>`).join('')}<td>${total.toFixed(1)}</td></tr>`;
    body += black('Collected', d.ccol, d.coll);
    const maxT = d.trips.size ? Math.max(...d.trips.keys()) : 0;
    for (let t = 1; t <= maxT; t++) {
        const row = d.trips.get(t) || new Array(14).fill(0);
        body += `<tr><td class="wk-name">Trip ${t}</td>${row.map((v, c) => `<td class="${wkCls(c)}">${wkNum(v)}</td>`).join('')}<td class="wk-tot">${wkNum(row.reduce((a, b) => a + b, 0))}</td></tr>`;
    }
    body += black('Delivered', d.dcol, d.deliv);
    const diffs = d.dcol.map((v, c) => v - d.ccol[c]);
    body += `<tr class="wk-sumr"><td class="wk-name">Difference</td>${diffs.map(v => `<td class="${erCls(v)}">${Math.abs(v) < 0.005 ? '' : erSigned(v)}</td>`).join('')}<td class="wk-tot ${erCls(d.deliv - d.coll)}">${erSigned(d.deliv - d.coll)}</td></tr>`;
    return `<div class="er-head"><button type="button" class="pill" data-erback="1">← All employees</button><h3>${esc(emp.name)}</h3></div>
        ${erSummary(d)}
        <div class="wk-wrap"><table class="wk-table"><thead>${h1}${h2}</thead><tbody>${body}</tbody></table></div>
        <p class="ds-note">✗ = customer's milk not collected in that shift · grey = entered by someone else · Difference = Delivered − Collected.</p>`;
}

function erDayHtml(emp) {
    const d = erDay(emp);
    const cell = x => x.miss ? '<td class="er-missd">✗ Not collected</td>' : x.mine ? `<td><b>${lit(x.mine)}</b></td>` : x.other ? `<td class="er-othd">${lit(x.other)}</td>` : `<td>${x.due ? '' : '–'}</td>`;
    const status = r => {
        const m = r.one.morning, e = r.one.evening;
        if (m.miss || e.miss) return '<span class="er-loss">✗ Missing</span>';
        if (m.mine || e.mine) return '<span class="er-gain">✓ Collected</span>';
        return (m.due || e.due) ? '<span class="note">Pending</span>' : '–';
    };
    const rows = d.rows.map(r => `<tr><td>${esc(r.s.name)}</td>${cell(r.one.morning)}${cell(r.one.evening)}<td>${status(r)}</td></tr>`).join('') || '<tr><td colspan="4" style="text-align:center;padding:16px">No customers assigned to this employee</td></tr>';
    const trips = d.trips.map(t => `<tr><td>${t.shift === 'morning' ? '🌅 Morning' : '🌇 Evening'}</td><td>Trip ${t.trip}</td><td><b>${lit(t.litres)}</b></td><td>${esc(t.time || '')}</td></tr>`).join('');
    return `<div class="er-head"><button type="button" class="pill" data-erback="1">← All employees</button><h3>${esc(emp.name)}</h3></div>
        ${erSummary(d)}
        <h4 class="list-title">Customers</h4>
        <div class="table-wrap"><table class="er-tbl"><thead><tr><th>Customer</th><th>Morning</th><th>Evening</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>
        <h4 class="list-title">Trips brought in</h4>
        <div class="table-wrap"><table class="er-tbl"><thead><tr><th>Shift</th><th>Trip</th><th>Litres</th><th>Time</th></tr></thead><tbody>${trips || '<tr><td colspan="4" style="text-align:center;padding:14px">No trips recorded</td></tr>'}</tbody></table></div>`;
}

function openEmpReport() {
    closeAll(); closeModal();
    if (isEmp()) { toast('This option is available to the Admin only'); return; }
    er.emp = null; showPage('empRepPage'); erRender(); window.scrollTo(0, 0);
}
actions.empReport = openEmpReport;

(function () {
    const pg = document.createElement('main');
    pg.className = 'container week-page emp-rep'; pg.id = 'empRepPage'; pg.hidden = true;
    pg.innerHTML = `
        <div class="welcome"><div><h1>Employee Report</h1><p>Milk collected from customers and brought in by each employee</p></div></div>
        <div class="view-toggle"><button type="button" data-ermode="day">📆 Daily</button><button type="button" data-ermode="week">📅 Weekly</button></div>
        <div class="nav-row">
            <button class="pill" id="erPrev">← Previous</button>
            <button class="pill" id="erCur">Current</button>
            <button class="pill" id="erNext">Next →</button>
            <button class="pill" id="erBack">🏠 Dashboard</button>
        </div>
        <p class="range-label" id="erLabel"></p>
        <div id="erBody"></div>`;
    $('#dashPage').insertAdjacentElement('afterend', pg);
    PAGES.push('empRepPage');
    pg.querySelectorAll('[data-ermode]').forEach(b => b.addEventListener('click', () => { er.mode = b.dataset.ermode; erRender(); }));
    $('#erPrev').onclick = () => { if (er.mode === 'week') er.offset--; else er.dayOffset--; erRender(); };
    $('#erNext').onclick = () => { if (er.mode === 'week') er.offset++; else er.dayOffset++; erRender(); };
    $('#erCur').onclick = () => { er.offset = 0; er.dayOffset = 0; erRender(); };
    $('#erBack').onclick = showDashboard;
    $('#erBody').addEventListener('click', ev => {
        const n = ev.target.closest && ev.target.closest('[data-eremp]');
        if (n) { er.emp = n.dataset.eremp; erRender(); window.scrollTo(0, 0); return; }
        if (ev.target.closest && ev.target.closest('[data-erback]')) { er.emp = null; erRender(); }
    });
    const baseRenderEr = render;
    render = function () { baseRenderEr(); erRender(); };
})();