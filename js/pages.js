// 홈(메뉴) / 이력·マイ履歴 / スタッフ一覧 화면
import {
  state, registerScreen, on, go, confirmDialog, toast, typeLabel, deltaText, uSmall, isAdmin, tempAdminLeft, minutesLeft,
} from './core.js';
import * as db from './db.js';
import { logout } from './auth.js';
import { t } from './i18n.js';
import { $, esc, fmtDate, fmtTime, ymd } from './util.js';
import { ICON } from './icons.js';
import { VERSION } from './version.js';

// ---------- 홈 ----------
registerScreen('home', (main) => {
  const left = tempAdminLeft();
  const people = isAdmin()
    ? `<button class="hbar" data-act="go" data-to="admin">${ICON.shield}<span class="hb-text"><b>${t('adminTitle')}</b><small>${t('adminDesc')}${left ? ` · ${t('tempAdminBar', { n: minutesLeft(left) })}` : ''}</small></span>${ICON.chevRight}</button>`
    : `<button class="hbar" data-act="go" data-to="stafflist">${ICON.users}<span class="hb-text"><b>${t('staffListTitle')}</b><small>${t('nStaff', { n: state.staff.length })}</small></span>${ICON.chevRight}</button>`;
  main.innerHTML = `
    <div class="page-wrap home">
      <div class="home-bars">
        <button class="hbar" data-act="go" data-to="stock">${ICON.grid}<span class="hb-text"><b>${t('stockTitle')}</b><small>${t('nProducts', { n: state.products.length })}</small></span>${ICON.chevRight}</button>
        <button class="hbar" data-act="goHistory">${ICON.history}<span class="hb-text"><b>${t('historyTitle')}</b><small>${t('historyDesc')}</small></span>${ICON.chevRight}</button>
        ${people}
        <button class="hbar quiet" data-act="logout">${ICON.logout}<span class="hb-text"><b>${t('logout')}</b></span></button>
      </div>
      <p class="hint center">${t('version')} ${VERSION}</p>
    </div>`;
});

on('logout', async () => {
  const ok = await confirmDialog({ message: t('confirmLogout'), ok: t('logout'), okClass: 'danger' });
  if (ok) await logout();
});

// ---------- 이력 / マイ履歴 ----------
// 이력은 하루치씩 묶어서 저장되어 있음 → 고른 기간의 날짜만 읽음
const newHist = () => ({ productId: '', type: '', period: 'today', from: '', to: '', limit: 200 });
on('goHistory', () => {
  if (state.screen !== 'history') state.hist = newHist();
  go('history');
});
on('goMyHistory', () => {
  if (state.screen !== 'myhistory') state.hist = newHist();
  go('myhistory');
});

let cache = null; // { key, entries, at }
let loading = null;
function range(h) {
  const now = new Date();
  if (h.period === 'today') return [ymd(now), ymd(now)];
  if (h.period === 'yesterday') {
    const y = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    return [y, y];
  }
  if (h.period === 'range' && h.from && h.to) return [h.from, h.to];
  return [null, null];
}
async function loadEntries() {
  const [from, to] = range(state.hist);
  const key = `${from}|${to}`;
  if (cache && cache.key === key && Date.now() - cache.at < 5000) return cache.entries;
  if (loading && loading.key === key) return loading.p;
  const p = db.loadHistory(from, to).then((entries) => {
    cache = { key, entries, at: Date.now() };
    return entries;
  }).finally(() => { if (loading && loading.key === key) loading = null; });
  loading = { key, p };
  return p;
}

const isHist = () => state.screen === 'history' || state.screen === 'myhistory';
function histScreen(main) {
  main.innerHTML = `<div class="page-wrap">
    ${state.screen === 'myhistory' ? `<p class="hint">${ICON.user} ${t('myHistNote')}</p>` : ''}
    <div class="hfilters" id="hfilters"></div><div id="hbody"><div class="spinner"></div></div></div>`;
  renderHistFilters([]);
  return refreshHist();
}
registerScreen('history', histScreen);
registerScreen('myhistory', histScreen);

async function refreshHist() {
  const screen = state.screen;
  const want = JSON.stringify(range(state.hist));
  let entries;
  try {
    entries = await loadEntries();
  } catch (e) {
    console.warn(e);
    if (state.screen !== screen || JSON.stringify(range(state.hist)) !== want) return;
    $('#hbody').innerHTML = `<div class="empty-note"><p>${t('histOffline')}</p></div>`;
    return;
  }
  if (state.screen !== screen || JSON.stringify(range(state.hist)) !== want) return;
  if (screen === 'myhistory') entries = entries.filter((e) => e.memberId === state.me.id);
  renderHistFilters(entries);
  renderHistBody(entries);
}

let shown = [];
function renderHistFilters(entries) {
  const h = state.hist;
  const names = new Map();
  for (const e of entries) if (!names.has(e.productId)) names.set(e.productId, e.productName);
  for (const p of state.products) names.set(p.id, p.name);
  const live = new Set(state.products.map((p) => p.id));
  const opts = [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ja'));
  const types = [['', 'all'], ['in', 'typeIn'], ['out', 'typeOut'], ['adjust', 'typeAdjust'], ['create', 'typeCreate'], ['delete', 'typeDelete']];
  const periods = [['today', 'pToday'], ['yesterday', 'pYesterday'], ['range', 'pRange'], ['all', 'pAll']];
  const box = $('#hfilters');
  if (!box) return;
  box.innerHTML = `
    <label class="hf"><span>${t('hProduct')}</span><select class="select" data-change="hProduct">
      <option value="">${t('all')}</option>
      ${opts.map(([id, name]) => `<option value="${esc(id)}" ${h.productId === id ? 'selected' : ''}>${esc(name)}${live.has(id) ? '' : t('deletedMark')}</option>`).join('')}
    </select></label>
    <label class="hf"><span>${t('hType')}</span><select class="select" data-change="hType">
      ${types.map(([v, k]) => `<option value="${v}" ${h.type === v ? 'selected' : ''}>${t(k)}</option>`).join('')}
    </select></label>
    <div class="seg small" role="tablist" aria-label="${t('hPeriod')}">${periods.map(([v, k]) => `<button class="${h.period === v ? 'on' : ''}" data-act="hPeriod" data-v="${v}">${t(k)}</button>`).join('')}</div>
    ${h.period === 'range' ? `
    <div class="hrange">
      <label class="hf"><span>${t('hFrom')}</span><input type="date" class="input" id="hFrom" value="${esc(h.from)}"></label>
      <span class="hrange-sep">〜</span>
      <label class="hf"><span>${t('hTo')}</span><input type="date" class="input" id="hTo" value="${esc(h.to)}"></label>
      <button class="btn primary" data-act="hRangeApply">${t('hApply')}</button>
    </div>` : ''}`;
}

const dayStart = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
function renderHistBody(entries) {
  shown = entries;
  const h = state.hist;
  const list = entries.filter((e) => (!h.productId || e.productId === h.productId) && (!h.type || e.type === h.type));
  const body = $('#hbody');
  if (!body) return;
  // 기간 설정일 때는 지금 보고 있는 기간을 함께 표시
  const rangeText = h.period === 'range' && h.from && h.to
    ? `${fmtDate(dayStart(h.from))}${h.from === h.to ? '' : ` 〜 ${fmtDate(dayStart(h.to))}`} · ` : '';
  if (!list.length) {
    body.innerHTML = `${rangeText ? `<p class="hint">${rangeText}${t('nEntries', { n: 0 })}</p>` : ''}<div class="empty-note"><p>${t('noHistory')}</p></div>`;
    return;
  }
  const part = list.slice(0, h.limit);
  let html = `<p class="hint">${rangeText}${t('nEntries', { n: list.length })}</p>`;
  let day = '';
  for (const e of part) {
    const d = fmtDate(e.at);
    if (d !== day) {
      if (day) html += '</div>';
      day = d;
      html += `<h3 class="hday">${d}</h3><div class="hlist">`;
    }
    html += `
      <div class="hrow">
        <span class="h-time">${fmtTime(e.at)}</span>
        <span class="htype ${esc(e.type)}">${typeLabel(e.type)}</span>
        <span class="h-delta ${e.delta < 0 ? 'neg' : 'pos'}">${deltaText(e)}${uSmall(e.unit)}</span>
        <span class="h-name">${esc(e.productName)}</span>
        <span class="h-ba">${e.before} → ${e.after}${uSmall(e.unit)}</span>
        <span class="h-staff">${esc(e.memberName)}</span>
      </div>`;
  }
  html += '</div>';
  if (list.length > part.length) html += `<div class="center"><button class="btn" data-act="hMore">${t('more')}（${list.length - part.length}）</button></div>`;
  body.innerHTML = html;
}
on('hProduct', (el) => { state.hist.productId = el.value; state.hist.limit = 200; renderHistBody(shown); });
on('hType', (el) => { state.hist.type = el.value; state.hist.limit = 200; renderHistBody(shown); });
on('hPeriod', (el) => {
  const h = state.hist;
  h.period = el.dataset.v;
  // 기간 설정을 처음 누르면 오늘~오늘로 시작
  if (h.period === 'range' && !(h.from && h.to)) h.from = h.to = ymd(Date.now());
  h.limit = 200;
  renderHistFilters(shown);
  $('#hbody').innerHTML = '<div class="spinner"></div>';
  refreshHist();
});
// 「확인」: 시작일만 고르면 그날 하루, 순서가 반대면 바꿔 줌
on('hRangeApply', () => {
  let from = $('#hFrom').value;
  let to = $('#hTo').value;
  if (!from && !to) { toast(t('hPickDate')); return; }
  if (!from) from = to;
  if (!to) to = from;
  if (from > to) [from, to] = [to, from];
  Object.assign(state.hist, { from, to, limit: 200 });
  renderHistFilters(shown);
  $('#hbody').innerHTML = '<div class="spinner"></div>';
  refreshHist();
});
on('hMore', () => { state.hist.limit += 200; renderHistBody(shown); });

// 확정·등록한 뒤 이력 화면을 다시 열면 새로 읽도록
export function forgetHistory() {
  cache = null;
  if (isHist()) refreshHist();
}

// ---------- スタッフ一覧 (일반 멤버: 이름만) ----------
registerScreen('stafflist', (main) => {
  const names = state.staff.map((s) => s.name).sort((a, b) => a.localeCompare(b, 'ja'));
  main.innerHTML = `
    <div class="page-wrap">
      <div class="card">
        <h2>${t('staffListTitle')} <small class="muted">${t('nStaff', { n: names.length })}</small></h2>
        ${names.length ? `<ul class="name-list">${names.map((n) => `<li>${ICON.user}<span>${esc(n)}</span></li>`).join('')}</ul>` : `<p class="msg muted">${t('noStaff')}</p>`}
      </div>
    </div>`;
});
