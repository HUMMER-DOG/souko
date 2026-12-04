// 앱 공통: 상태, 화면 전환, 상단 바, 알림 띠, 창(모달)·팝오버·토스트, 담당자 선택
import { t, getLang } from './i18n.js';
import * as db from './db.js';
import { $, esc, isAppleTouch, isStandalone } from './util.js';
import { ICON } from './icons.js';

const TANTO_KEY = 'souko.tanto';

export const state = {
  screen: 'stock',
  stack: [],
  products: [],
  staff: [],
  drafts: [],
  worklist: [],
  lastBackupAt: null,
  history: null,
  tantoId: (() => { try { return localStorage.getItem(TANTO_KEY); } catch { return null; } })(),
  // 재고 화면
  view: 'list', // list | search | add | edit
  filter: 'all', // all | in | zero | soon | supply
  query: '',
  sort: 'name',
  leftTab: 'work', // work | detail
  detailId: null,
  form: null,
  highlight: null,
  // 이력 화면
  hist: { productId: '', type: '', period: 'all', limit: 200 },
  installDismissed: false,
  updateReady: false,
};

// ---------- 화면과 동작 등록 ----------
const screens = {};
export const actions = {};
export const registerScreen = (name, fn) => { screens[name] = fn; };
export const on = (name, fn) => { actions[name] = fn; };

export function reportError(err) {
  console.error(err);
  toast(t('errGeneric'));
}

function dispatch(kind, e) {
  const el = e.target.closest(`[data-${kind}]`);
  if (!el || el.disabled) return;
  const fn = actions[el.dataset[kind]];
  if (!fn) return;
  if (kind === 'submit') e.preventDefault();
  try {
    const r = fn(el, e);
    if (r && typeof r.catch === 'function') r.catch(reportError);
  } catch (err) {
    reportError(err);
  }
}
document.addEventListener('click', (e) => dispatch('act', e));
document.addEventListener('input', (e) => dispatch('input', e));
document.addEventListener('change', (e) => dispatch('change', e));
document.addEventListener('submit', (e) => dispatch('submit', e));

export const SCREEN_TITLE = {
  stock: 'stockTitle',
  home: 'appName',
  history: 'historyTitle',
  staff: 'staffTitle',
  backup: 'backupTitle',
};

export function render() {
  renderTopbar();
  renderBanners();
  renderMain();
}

export function renderMain() {
  closePopover();
  const m = $('#main');
  m.dataset.screen = state.screen;
  const fn = screens[state.screen];
  if (fn) {
    const r = fn(m);
    if (r && typeof r.catch === 'function') r.catch(reportError);
  }
}

export function go(screen) {
  if (screen === state.screen) return;
  if (screen === 'stock' || screen === 'home') state.stack = [];
  else state.stack.push(state.screen);
  state.screen = screen;
  closeAllModals();
  render();
}
export function back() {
  state.screen = state.stack.pop() || 'home';
  render();
}

// ---------- 담당자 ----------
export const tanto = () => state.staff.find((s) => s.id === state.tantoId) || null;
export function setTanto(id) {
  state.tantoId = id;
  try {
    if (id) localStorage.setItem(TANTO_KEY, id);
    else localStorage.removeItem(TANTO_KEY);
  } catch { /* 저장 못 해도 동작은 계속 */ }
}

// 담당자 선택 창. 고르면 그 스태프, 취소하면 null, 「선택 해제」는 'clear'
export function pickStaff({ allowClear = false } = {}) {
  return new Promise((resolve) => {
    const list = state.staff;
    const cur = state.tantoId;
    const body = list.length
      ? `<div class="staff-grid">${list.map((s) => `<button class="btn ${s.id === cur ? 'sel' : ''}" data-sid="${s.id}">${s.id === cur ? ICON.check : ''}${esc(s.name)}</button>`).join('')}</div>`
      : `<p class="msg">${t('noStaffYet')}</p>`;
    const foot = [
      list.length ? '' : `<button class="btn primary" data-x="staff">${t('goStaff')}</button>`,
      allowClear && cur ? `<button class="btn" data-x="clear">${t('clearTanto')}</button>` : '',
      `<button class="btn" data-x="cancel">${t('cancel')}</button>`,
    ].join('');
    const m = openModal(
      `<div class="dlg-title">${t('pickStaff')}</div><div class="dlg-body">${body}</div><div class="dlg-foot">${foot}</div>`,
      { wide: list.length > 6, onClose: (v) => resolve(v || null) },
    );
    m.dlg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-sid],[data-x]');
      if (!b) return;
      if (b.dataset.sid) return m.close(list.find((s) => s.id === b.dataset.sid));
      if (b.dataset.x === 'clear') return m.close('clear');
      if (b.dataset.x === 'staff') {
        m.close(null);
        closeAllModals();
        go('staff');
        return;
      }
      m.close(null);
    });
  });
}

// 담당자가 없으면 먼저 선택 창
export async function requireTanto() {
  const cur = tanto();
  if (cur) return cur;
  const s = await pickStaff();
  if (!s || s === 'clear') return null;
  setTanto(s.id);
  renderTopbar();
  return s;
}

// ---------- 상단 바 ----------
export function renderTopbar() {
  const tb = $('#topbar');
  const s = state.screen;
  let left = '';
  if (s === 'stock') {
    left = `<button class="link back" data-act="goHome" aria-label="${t('home')}">${ICON.chevLeft}<span class="back-text">${t('home')}</span></button>`;
  } else if (s !== 'home') {
    const prev = state.stack[state.stack.length - 1] || 'home';
    const label = prev === 'home' ? t('home') : t(SCREEN_TITLE[prev]);
    left = `<button class="link back" data-act="back" aria-label="${label}">${ICON.chevLeft}<span class="back-text">${label}</span></button>`;
  }
  const st = tanto();
  const lang = getLang();
  tb.innerHTML = `
    <div class="tb-left">${left}</div>
    <h1 class="tb-title">${esc(t(SCREEN_TITLE[s]))}</h1>
    <div class="tb-right">
      <button class="link tanto ${st ? '' : 'unset'}" data-act="pickTanto">${esc(t('tantoLabel', { name: st ? st.name : t('tantoNone') }))}</button>
      <button class="link" data-act="goHistory">${t('historyTitle')}</button>
      <button class="link lang" data-act="toggleLang" aria-label="言語 / 언어"><span class="${lang === 'ja' ? 'cur' : ''}">JP</span>/<span class="${lang === 'ko' ? 'cur' : ''}">KR</span></button>
    </div>`;
  document.title = t('appName');
}

// ---------- 알림 띠 ----------
export function backupStatus() {
  const last = state.lastBackupAt;
  if (!last) return { never: true, days: null, warn: state.products.length > 0 };
  const ms = Date.now() - last;
  return { never: false, days: Math.floor(ms / 86400000), warn: ms > 7 * 86400000 };
}

export function renderBanners() {
  const out = [];
  if (state.updateReady) {
    out.push(`<div class="banner info">${ICON.info}<span>${t('updateReady')}</span><span class="spacer"></span><button class="link" data-act="reload">${t('reload')}</button></div>`);
  }
  if (isAppleTouch() && !isStandalone() && !state.installDismissed && (state.screen === 'stock' || state.screen === 'home')) {
    out.push(`<div class="banner info">${ICON.info}<span>${t('installHint')}</span><span class="spacer"></span><button class="link" data-act="dismissInstall" aria-label="${t('close')}">${ICON.x}</button></div>`);
  }
  if (state.screen === 'stock') {
    const b = backupStatus();
    if (b.warn) {
      out.push(`<div class="banner">${ICON.alert}<span>${b.never ? t('backupNever') : t('backupOld', { n: b.days })}</span><span class="spacer"></span><button class="link" data-act="goBackup">${t('toBackup')}</button></div>`);
    }
  }
  $('#banners').innerHTML = out.join('');
}

// ---------- 데이터 ----------
const thumbs = new Map();
export async function refreshThumbs() {
  const photos = await db.getAll('photos');
  const ids = new Set(photos.map((p) => p.id));
  for (const [id, url] of thumbs) {
    if (!ids.has(id)) {
      URL.revokeObjectURL(url);
      thumbs.delete(id);
    }
  }
  for (const p of photos) if (!thumbs.has(p.id) && p.thumb) thumbs.set(p.id, URL.createObjectURL(p.thumb));
}
export const thumbUrl = (id) => (id && thumbs.get(id)) || null;

// withWorklist: 앱 시작·복원 때만 작업 리스트도 다시 읽음
export async function loadData({ withWorklist = false } = {}) {
  const [products, staff, drafts, last, worklist] = await Promise.all([
    db.getAll('products'),
    db.getAll('staff'),
    db.getAll('drafts'),
    db.getMeta('lastBackupAt'),
    withWorklist ? db.getMeta('worklist') : Promise.resolve(null),
  ]);
  state.products = products;
  state.staff = staff.sort((a, b) => a.order - b.order);
  state.drafts = drafts.sort((a, b) => b.savedAt - a.savedAt);
  state.lastBackupAt = last || null;
  if (withWorklist) state.worklist = Array.isArray(worklist) ? worklist : [];
  state.history = null;
  if (state.tantoId && !state.staff.some((s) => s.id === state.tantoId)) setTanto(null);
  if (state.detailId && !state.products.some((p) => p.id === state.detailId)) state.detailId = null;
  await refreshThumbs();
}

export function saveWorklist() {
  clearTimeout(saveTimer);
  return db.setMeta('worklist', state.worklist).catch(reportError);
}
let saveTimer = null;
export function saveWorklistSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { db.setMeta('worklist', state.worklist).catch(reportError); }, 300);
}

// ---------- 단위 ----------
// 상품마다 세는 단위. 예전 데이터(단위 없음)는 「個」
export const UNITS = ['pcs', 'box', 'bag', 'pack', 'bottle'];
// 상품 등록 화면에 보이는 단위 (순서대로). 袋·パック은 예전 데이터 표시용으로만 남겨 둠
export const UNIT_CHOICES = ['box', 'pcs', 'bottle'];
const UNIT_JA = { pcs: '個', box: '箱', bag: '袋', pack: 'パック', bottle: '本' };
export const unitOf = (x) => (x && UNITS.includes(x.unit) ? x.unit : 'pcs');
export const unitLabel = (u) => t('unit_' + (UNITS.includes(u) ? u : 'pcs'));
export const unitJa = (u) => UNIT_JA[u] || '個'; // 그룹 채팅 문장용 (항상 일본어)
export const uSmall = (u) => `<small class="u">${unitLabel(u)}</small>`;

// ---------- 이력 표시 도우미 ----------
export function typeLabel(type) {
  return t({ in: 'typeIn', out: 'typeOut', adjust: 'typeAdjustShort', create: 'typeCreate', delete: 'typeDelete' }[type] || type);
}
export function deltaText(h) {
  if (h.type === 'create') return `+${h.after}`;
  if (h.type === 'delete') return `−${h.before}`;
  if (h.delta > 0) return `+${h.delta}`;
  if (h.delta < 0) return `−${-h.delta}`;
  return '±0';
}

// ---------- 창(모달) ----------
const modals = [];
export function openModal(html, { wide = false, dismissable = true, onClose } = {}) {
  closePopover();
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="dialog${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  const m = {
    el: ov,
    dlg: ov.firstElementChild,
    closed: false,
    close(v) {
      if (m.closed) return;
      m.closed = true;
      ov.remove();
      const i = modals.indexOf(m);
      if (i >= 0) modals.splice(i, 1);
      if (onClose) onClose(v);
    },
  };
  ov.addEventListener('click', (e) => { if (e.target === ov && dismissable) m.close(); });
  $('#layer').appendChild(ov);
  modals.push(m);
  return m;
}
export function closeAllModals() {
  [...modals].forEach((m) => m.close());
}

export function confirmDialog({ title, message, html, ok, okClass = 'primary', cancel }) {
  return new Promise((resolve) => {
    const m = openModal(
      `${title ? `<div class="dlg-title">${esc(title)}</div>` : ''}
       <div class="dlg-body">${html || `<p class="msg">${esc(message)}</p>`}</div>
       <div class="dlg-foot"><button class="btn" data-x="no">${esc(cancel || t('cancel'))}</button><button class="btn ${okClass}" data-x="yes">${esc(ok)}</button></div>`,
      { onClose: (v) => resolve(v === true) },
    );
    m.dlg.querySelector('[data-x=no]').onclick = () => m.close(false);
    m.dlg.querySelector('[data-x=yes]').onclick = () => m.close(true);
  });
}

export function busy(message) {
  return openModal(`<div class="dlg-body center"><div class="spinner"></div><p class="msg" data-x="msg">${esc(message)}</p></div>`, { dismissable: false });
}

// ---------- 팝오버 (리스트 줄을 누르면 나오는 말풍선) ----------
let pop = null;
export function closePopover() {
  if (!pop) return;
  const p = pop;
  pop = null;
  p.el.remove();
  if (p.onClose) p.onClose();
}
export function openPopover(anchor, items, onClose) {
  closePopover();
  const wrap = document.createElement('div');
  wrap.className = 'shield';
  wrap.innerHTML = `<div class="popover" role="menu"><div class="arrow"></div><div class="pop-list">${items
    .map((it, i) => `<button class="pop-item" role="menuitem" data-i="${i}" ${it.disabled ? 'disabled' : ''}><span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</button>`)
    .join('')}</div></div>`;
  $('#layer').appendChild(wrap);
  pop = { el: wrap, onClose };
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('.pop-item');
    if (b) {
      if (b.disabled) return;
      closePopover();
      items[Number(b.dataset.i)].onClick();
    } else if (!e.target.closest('.popover')) {
      closePopover();
    }
  });
  const r = anchor.getBoundingClientRect();
  const p = wrap.firstElementChild;
  const pw = p.offsetWidth;
  const ph = p.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const gap = 12;
  const fitsBelow = r.bottom + gap + ph <= vh - 8;
  const fitsAbove = r.top - gap - ph >= 8;
  const below = fitsBelow || !fitsAbove;
  let top = below ? r.bottom + gap : r.top - gap - ph;
  top = Math.max(8, Math.min(top, vh - ph - 8));
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(left, vw - pw - 8));
  p.style.top = `${top}px`;
  p.style.left = `${left}px`;
  const ax = Math.max(22, Math.min(r.left + r.width / 2 - left, pw - 22));
  const a = p.querySelector('.arrow');
  a.style.left = `${ax - 9}px`;
  if (below) a.style.top = '-8px';
  else a.style.bottom = '-8px';
}

// ---------- 토스트 ----------
let toastTimer = null;
export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

// ---------- 복사 ----------
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
