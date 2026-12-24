// 앱 공통: 상태, 화면 전환, 상단 바, 알림 띠, 창(모달)·팝오버·토스트, 작업 리스트 저장
// (2.0) 이 파일은 Firebase를 불러오지 않습니다 — 인터넷 없이 첫 화면을 그릴 때도 쓰기 때문.
import { t, getLang } from './i18n.js';
import { $, esc, isAppleTouch, isStandalone } from './util.js';
import { ICON } from './icons.js';

export const state = {
  screen: 'boot', // boot | login | stock | home | history | myhistory | stafflist | admin
  stack: [],
  me: null, // 로그인한 멤버 { id, name, role, state, email, adminUntil(ms|null) }
  products: [],
  productsReady: false,
  staff: [], // スタッフ一覧 (이름만) [{ id, name, at }]
  members: null, // 관리자 페이지를 연 동안만 [{ id, name, nameKey, role, state, email, adminUntil }]
  worklist: [],
  lastBackupAt: null,
  handoverUsed: false,
  offline: false,
  // 재고 화면
  view: 'list', // list | search | add | edit
  filter: 'all', // all | in | zero | soon
  query: '',
  sort: 'expiry', // expiry | name | qty | updated
  leftTab: 'work', // work | detail
  detailId: null,
  form: null,
  highlight: null,
  // 이력 화면
  hist: { productId: '', type: '', period: 'today', from: '', to: '', limit: 200 },
  installDismissed: false,
  updateReady: false,
};

// 멤버 문서 → 화면용 (30분 관리자 끝나는 시각은 ms)
export function memberFrom(id, d) {
  const u = d.adminUntil;
  return {
    id,
    name: String(d.name || ''),
    nameKey: String(d.nameKey || ''),
    role: d.role === 'admin' ? 'admin' : 'member',
    state: d.state === 'pending' ? 'pending' : 'active',
    email: String(d.email || ''),
    adminUntil: u && typeof u.toMillis === 'function' ? u.toMillis() : null,
  };
}

// ---------- 권한 ----------
// 영구 관리자 (항상 1명) / 관리자 = 영구 관리자 + 30분 관리자
export const isOwner = () => !!state.me && state.me.role === 'admin';
export const tempAdminLeft = () => {
  const u = state.me && state.me.role !== 'admin' ? state.me.adminUntil : null;
  return u && u > Date.now() ? u - Date.now() : 0;
};
export const isAdmin = () => isOwner() || tempAdminLeft() > 0;
export const minutesLeft = (ms) => Math.max(1, Math.ceil(ms / 60000));

// ---------- 화면과 동작 등록 ----------
const screens = {};
export const actions = {};
export const registerScreen = (name, fn) => { screens[name] = fn; };
export const on = (name, fn) => { actions[name] = fn; };

export function reportError(err) {
  console.error(err);
  if (err && err.code === 'offline') {
    alertNet();
    return;
  }
  if (err && err.code === 'slow') {
    alertDialog({ message: t('netSlow') });
    return;
  }
  if (err && err.code === 'permission-denied') {
    alertDialog({ message: t('errDenied') });
    return;
  }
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
  boot: 'appName',
  login: 'appName',
  stock: 'stockTitle',
  home: 'appName',
  history: 'historyTitle',
  myhistory: 'myHistory',
  stafflist: 'staffListTitle',
  admin: 'adminTitle',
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

// 화면을 떠날 때 할 일 (예: 관리자 페이지의 명단 실시간 받기 끄기)
const leaveHooks = {};
export const onLeave = (screen, fn) => { leaveHooks[screen] = fn; };
function leaving(prev) {
  if (leaveHooks[prev]) leaveHooks[prev]();
}

export function go(screen) {
  if (screen === state.screen) return;
  leaving(state.screen);
  if (screen === 'stock' || screen === 'home') state.stack = [];
  else state.stack.push(state.screen);
  state.screen = screen;
  closeAllModals();
  render();
}
export function back() {
  leaving(state.screen);
  state.screen = state.stack.pop() || 'home';
  render();
}
// 로그인·로그아웃 때: 쌓인 화면을 비우고 바로 이동
export function resetTo(screen) {
  leaving(state.screen);
  state.stack = [];
  state.screen = screen;
  closeAllModals();
  render();
}

// ---------- 상단 바 ----------
export function renderTopbar() {
  const tb = $('#topbar');
  const s = state.screen;
  const lang = getLang();
  const langBtn = `<button class="link lang" data-act="toggleLang" aria-label="言語 / 언어"><span class="${lang === 'ja' ? 'cur' : ''}">JP</span>/<span class="${lang === 'ko' ? 'cur' : ''}">KR</span></button>`;
  document.title = t('appName');
  if (!state.me || s === 'login' || s === 'boot') {
    tb.innerHTML = `<div class="tb-left"></div><h1 class="tb-title">${esc(t('appName'))}</h1><div class="tb-right">${langBtn}</div>`;
    return;
  }
  let left = '';
  if (s === 'stock') {
    left = `<button class="link back" data-act="goHome" aria-label="${t('home')}">${ICON.chevLeft}<span class="back-text">${t('home')}</span></button>`;
  } else if (s !== 'home') {
    const prev = state.stack[state.stack.length - 1] || 'home';
    const label = prev === 'home' ? t('home') : t(SCREEN_TITLE[prev]);
    left = `<button class="link back" data-act="back" aria-label="${label}">${ICON.chevLeft}<span class="back-text">${label}</span></button>`;
  }
  tb.innerHTML = `
    <div class="tb-left">${left}</div>
    <h1 class="tb-title">${esc(t(SCREEN_TITLE[s]))}</h1>
    <div class="tb-right">
      <span class="me" title="${esc(state.me.name)}">${ICON.user}<span class="me-name">${esc(state.me.name)}</span></span>
      <button class="link" data-act="goMyHistory">${t('myHistory')}</button>
      ${langBtn}
    </div>`;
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
  if (state.me && state.offline) {
    out.push(`<div class="banner offline">${ICON.wifiOff}<span>${t('offlineBanner')}</span></div>`);
  }
  if (isAppleTouch() && !isStandalone() && !state.installDismissed && ['stock', 'home', 'login'].includes(state.screen)) {
    out.push(`<div class="banner info">${ICON.info}<span>${t('installHint')}</span><span class="spacer"></span><button class="link" data-act="dismissInstall" aria-label="${t('close')}">${ICON.x}</button></div>`);
  }
  // 백업 알림은 관리자에게만
  if (state.me && isAdmin() && state.productsReady && (state.screen === 'stock' || state.screen === 'home')) {
    const b = backupStatus();
    if (b.warn) {
      out.push(`<div class="banner">${ICON.alert}<span>${b.never ? t('backupNever') : t('backupOld', { n: b.days })}</span><span class="spacer"></span><button class="link" data-act="goBackup">${t('toBackup')}</button></div>`);
    }
  }
  $('#banners').innerHTML = out.join('');
}

// ---------- 인터넷 ----------
// 인터넷이 필요한 일(확정·추가·편집·관리자 기능) 앞에서 확인. 끊겨 있으면 알림 창
export function requireOnline() {
  if (!state.offline && navigator.onLine) return true;
  alertNet();
  return false;
}
export function alertNet() {
  alertDialog({ title: t('needNetTitle'), message: t('needNet'), icon: ICON.wifiOff });
}

// ---------- 목록 사진 ----------
// 상품 문서 안의 작은 사진(바이트)을 화면용 주소로 바꿔 둠. 사진이 바뀌면(photoAt) 새로 만듦
const thumbs = new Map(); // productId → { at, url }
export function setThumb(id, at, bytes) {
  const cur = thumbs.get(id);
  if (cur && cur.at === at) return;
  if (cur) URL.revokeObjectURL(cur.url);
  if (!bytes || !at) {
    thumbs.delete(id);
    return;
  }
  thumbs.set(id, { at, url: URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) });
}
export function pruneThumbs(ids) {
  for (const [id, v] of thumbs) {
    if (!ids.has(id)) {
      URL.revokeObjectURL(v.url);
      thumbs.delete(id);
    }
  }
}
export const thumbUrl = (p) => (p && p.photoAt && thumbs.get(p.id)?.url) || null;

// ---------- 작업 리스트 (이 기기에만 저장, 멤버마다 따로) ----------
const wlKey = () => (state.me ? `souko.worklist.${state.me.id}` : null);
export function loadWorklist() {
  const k = wlKey();
  let list = [];
  try {
    const v = k && JSON.parse(localStorage.getItem(k) || '[]');
    if (Array.isArray(v)) list = v.filter((l) => l && typeof l.id === 'string' && typeof l.productId === 'string');
  } catch { /* 깨졌으면 빈 리스트 */ }
  state.worklist = list;
}
let saveTimer = null;
export function saveWorklist() {
  clearTimeout(saveTimer);
  const k = wlKey();
  if (!k) return;
  try {
    if (state.worklist.length) localStorage.setItem(k, JSON.stringify(state.worklist));
    else localStorage.removeItem(k);
  } catch (e) {
    console.warn(e);
  }
}
export function saveWorklistSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveWorklist, 300);
}

// ---------- 단위 ----------
// 상품마다 세는 단위. 예전 데이터(단위 없음)는 「個」
export const UNITS = ['pcs', 'box', 'bag', 'pack', 'bottle'];
// 상품 등록 화면에 보이는 단위 (순서대로). 袋·パック은 예전 데이터 표시용으로만 남겨 둠
export const UNIT_CHOICES = ['box', 'pcs', 'bottle'];
export const unitOf = (x) => (x && UNITS.includes(x.unit) ? x.unit : 'pcs');
export const unitLabel = (u) => t('unit_' + (UNITS.includes(u) ? u : 'pcs'));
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
export const modalOpen = () => modals.length > 0;

export function confirmDialog({ title, message, html, ok, okClass = 'primary', cancel, wide = false }) {
  return new Promise((resolve) => {
    const m = openModal(
      `${title ? `<div class="dlg-title">${esc(title)}</div>` : ''}
       <div class="dlg-body">${html || `<p class="msg">${esc(message)}</p>`}</div>
       <div class="dlg-foot"><button class="btn" data-x="no">${esc(cancel || t('cancel'))}</button><button class="btn ${okClass}" data-x="yes">${esc(ok)}</button></div>`,
      { wide, onClose: (v) => resolve(v === true) },
    );
    m.dlg.querySelector('[data-x=no]').onclick = () => m.close(false);
    m.dlg.querySelector('[data-x=yes]').onclick = () => m.close(true);
  });
}

// 버튼 하나짜리 알림 창
export function alertDialog({ title, message, html, ok, icon, tone = '' }) {
  return new Promise((resolve) => {
    const m = openModal(
      `${title ? `<div class="dlg-title ${tone}">${icon || ''}${esc(title)}</div>` : ''}
       <div class="dlg-body">${html || `<p class="msg">${!title && icon ? `<span class="msg-ic">${icon}</span>` : ''}${esc(message)}</p>`}</div>
       <div class="dlg-foot"><button class="btn primary" data-x="ok">${esc(ok || t('close'))}</button></div>`,
      { onClose: () => resolve() },
    );
    m.dlg.querySelector('[data-x=ok]').onclick = () => m.close();
  });
}

export function busy(message) {
  return openModal(`<div class="dlg-body center"><div class="spinner"></div><p class="msg" data-x="msg">${esc(message)}</p></div>`, { dismissable: false });
}

// ---------- 팝오버 (리스트 줄을 누르면 나오는 말풍선) ----------
let pop = null;
export const popoverOpen = () => !!pop;
const popClosedHooks = [];
export const onPopoverClosed = (fn) => popClosedHooks.push(fn);
export function closePopover() {
  if (!pop) return;
  const p = pop;
  pop = null;
  p.el.remove();
  if (p.onClose) p.onClose();
  popClosedHooks.forEach((fn) => fn());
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
      const item = items[Number(b.dataset.i)];
      closePopover();
      item.onClick();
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
