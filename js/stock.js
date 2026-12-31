// 재고 화면: 왼쪽 작업 리스트/상세, 오른쪽 리스트·검색·상품 추가, 아래 버튼 줄
import {
  state, registerScreen, on, renderMain, renderBanners, openModal, confirmDialog, alertDialog,
  openPopover, closePopover, popoverOpen, onPopoverClosed, toast, saveWorklist, saveWorklistSoon,
  thumbUrl, go, reportError, typeLabel, deltaText, busy, requireOnline,
  UNITS, UNIT_CHOICES, unitOf, unitLabel, uSmall,
} from './core.js';
import * as db from './db.js';
import { t } from './i18n.js';
import { $, esc, uid, yen, fmtDate, fmtTime, fmtDateTime, fmtBytes, fileStamp, expiryStatus, normalize, toInt, toQty, isQty, QTY_STEP, ymd, getSoonDays } from './util.js';
import { ICON } from './icons.js';
import { processPhoto } from './photo.js';

const MAX_QTY = 99999;
const product = (id) => state.products.find((p) => p.id === id) || null;

// ---------- 아이폰 크기: 한 번에 한 화면 (2.0.3) ----------
// list = 상품 리스트 전체 (작업이 있으면 아래에 작은 띠) / work = 작업 리스트 전체 / detail = 상세 전체
// 아이패드·맥은 모양이 그대로 (CSS가 폭 600px 이하에서만 적용)
const isPhone = () => window.matchMedia('(max-width: 600px)').matches;
let pane = 'list';
function setPane(p) {
  pane = p;
  if (p === 'work' || p === 'detail') state.leftTab = p;
}
function applyPane() {
  const s = $('.stock');
  if (!s) return;
  if (pane === 'work' && !state.worklist.length) pane = 'list';
  if (pane === 'detail' && !product(state.detailId)) pane = 'list';
  s.classList.remove('pane-list', 'pane-work', 'pane-detail');
  s.classList.add(`pane-${pane}`);
}
on('paneBack', () => {
  setPane('list');
  applyPane();
});
on('openWork', () => {
  setPane('work');
  renderLeft();
});

registerScreen('stock', (main) => {
  main.innerHTML = `
    <div class="stock">
      <section class="left" id="left"></section>
      <section class="right" id="right">
        <div class="right-head" id="rightHead"></div>
        <div class="right-body" id="rightBody"></div>
      </section>
      <div class="actions" id="actions"></div>
    </div>`;
  renderLeft();
  renderRightHead();
  renderRightBody();
  renderActions();
});

// ---------- 작업 리스트 계산 ----------
// 같은 제품이 여러 줄이면 위에서부터 차례로 반영한 결과로 계산
function evaluate() {
  const sim = new Map();
  const res = [];
  let inSum = 0;
  let outSum = 0;
  let adj = 0;
  let ok = true;
  for (const ln of state.worklist) {
    const p = product(ln.productId);
    if (!p) {
      res.push({ ln, p: null, err: 'deleted' });
      ok = false;
      continue;
    }
    const before = sim.has(p.id) ? sim.get(p.id) : p.qty;
    const q = ln.qty;
    if (ln.type === 'adjust') {
      if (!isQty(q)) {
        res.push({ ln, p, before, err: 'qty' });
        ok = false;
        continue;
      }
      sim.set(p.id, q);
      res.push({ ln, p, before, after: q });
      adj++;
      continue;
    }
    if (!isQty(q) || q < QTY_STEP) {
      res.push({ ln, p, before, err: 'qty' });
      ok = false;
      continue;
    }
    if (ln.type === 'out' && q > before) {
      res.push({ ln, p, before, err: 'over' });
      ok = false;
      continue;
    }
    const after = ln.type === 'in' ? before + q : before - q;
    sim.set(p.id, after);
    res.push({ ln, p, before, after });
    if (ln.type === 'in') inSum += q;
    else outSum += q;
  }
  return { res, ok, inSum, outSum, adj, pts: inSum + outSum, sim };
}

function addLine(id, type) {
  const p = product(id);
  if (!p) return;
  let ln = state.worklist.find((l) => l.productId === id && l.type === type);
  if (ln) {
    if (type !== 'adjust') ln.qty = Math.min(MAX_QTY, (ln.qty || 0) + 1);
  } else {
    let qty = 1;
    if (type === 'adjust') {
      const ev = evaluate();
      qty = ev.sim.has(id) ? ev.sim.get(id) : p.qty;
    }
    ln = { id: uid('w'), productId: id, name: p.name, type, qty, addedAt: Date.now() };
    state.worklist.push(ln);
  }
  saveWorklist();
  state.leftTab = 'work';
  state.highlight = { id: ln.id, focus: type === 'adjust' };
  // 아이폰: 재고 수정(숫자 입력이 필요)과 상세 화면에서 누른 것은 작업 리스트를 엶. 나머지는 리스트에 남고 알림만
  if (isPhone()) {
    if (type === 'adjust' || pane === 'detail') setPane('work');
    else toast(t('addedLine', { type: t(type === 'in' ? 'typeIn' : 'typeOut') }));
  }
  renderLeft();
  renderActions();
}

// ---------- 왼쪽 패널 ----------
function renderLeft() {
  const el = $('#left');
  if (!el) return;
  const tab = state.leftTab;
  const n = state.worklist.length;
  el.innerHTML = `
    <div class="pane-head"><button class="link pane-back" data-act="paneBack">${ICON.chevLeft}<span>${t('tabList')}</span></button><b>${t(tab === 'work' ? 'work' : 'detail')}</b></div>
    <div class="utabs" role="tablist">
      <button class="utab ${tab === 'work' ? 'on' : ''}" role="tab" aria-selected="${tab === 'work'}" data-act="leftTab" data-tab="work">${t('work')}${n ? `<span class="count">${n}</span>` : ''}</button>
      <button class="utab ${tab === 'detail' ? 'on' : ''}" role="tab" aria-selected="${tab === 'detail'}" data-act="leftTab" data-tab="detail">${t('detail')}</button>
    </div>
    <div class="left-body" id="leftBody"></div>`;
  if (tab === 'work') renderWork();
  else renderDetail();
  applyPane();
}
on('leftTab', (el) => {
  state.leftTab = el.dataset.tab;
  renderLeft();
});

// 「入庫（倉庫へ）」를 두 줄로 나눌 때 괄호 앞에서만 나뉘도록
const nwParen = (s) => esc(s).replace(/^(.*?)([（(].*)$/, '$1<span class="nw">$2</span>');

// 재고가 있는데 소비기한이 비어 있음 = 입력을 빠뜨린 것 (재고 0이면 확정할 때 지워지므로 정상)
// 店頭未出し (2.0.8): 매장에 한 번도 안 내놓고 창고에만 있는 상품. 出庫하면 자동으로 꺼짐, 재고 0이면 표시하지 않음
const isUnshelved = (p) => p.unshelved === true && p.qty > 0;
const shelfBadge = (p) => (isUnshelved(p) ? `<span class="badge shelf">${t('unshelved')}</span>` : '');
// 수량 숫자의 색: 0 = 빨강, 0.5 = 주황 (마지막 반 박스)
const qtyClass = (p) => (p.qty === 0 ? 'zero' : p.qty === 0.5 ? 'half' : '');
const expText = (p) => (p.expiry ? fmtDate(p.expiry) : '—');

function subText(r) {
  const type = t(r.ln.type === 'in' ? 'typeIn' : r.ln.type === 'out' ? 'typeOut' : 'typeAdjust');
  if (r.err === 'deleted') return `${type} · ${t('errDeleted')}`;
  if (r.err === 'qty') return `${type} · ${t(r.ln.type === 'adjust' ? 'errQtyAdj' : 'errQty')}`;
  const u = unitLabel(unitOf(r.p));
  if (r.err === 'over') return `${type} · ${t('errOver', { n: r.before + u })}`;
  return `${type} · ${t('warehouse')} ${r.before}${u} → <b>${r.after}${u}</b>`;
}

function lineHtml(r) {
  const { ln, p } = r;
  const name = p ? p.name : ln.name || '—';
  const dis = p ? '' : 'disabled';
  return `
    <div class="line ${r.err ? 'err' : ''}" data-line="${ln.id}">
      <div class="line-name">${esc(name)}</div>
      <div class="line-sub ${r.err ? 'err' : ''}">${subText(r)}</div>
      <div class="line-ctl">
        <button class="step" data-act="lineStep" data-id="${ln.id}" data-d="-0.5" aria-label="-0.5" ${dis}>${ICON.minus}</button>
        <input class="qty" type="text" inputmode="decimal" autocomplete="off" value="${ln.qty ?? ''}" data-input="lineQty" data-change="lineQtyDone" data-id="${ln.id}" aria-label="${t('qty')}" ${dis}>
        <button class="step" data-act="lineStep" data-id="${ln.id}" data-d="0.5" aria-label="+0.5" ${dis}>${ICON.plus}</button>
        <span class="times">×</span>
        <span class="pricebox">${p && p.price != null ? yen(p.price) : '—'}</span>
        <button class="link" data-act="lineRemove" data-id="${ln.id}">${t('remove')}</button>
      </div>
    </div>`;
}

const footHtml = (ev) =>
  `<span class="pts"><b>${ev.pts}</b> ${t('pts')}</span><span class="breakdown">${t('breakdown', { a: ev.inSum, b: ev.outSum, c: ev.adj })}</span>`;

function renderWork() {
  const body = $('#leftBody');
  const ev = evaluate();
  body.innerHTML = `
    <div class="lines" id="lines">${ev.res.map(lineHtml).join('') || `<div class="empty-note">${ICON.grid}<p>${t('emptyWork')}</p></div>`}</div>
    <div class="left-foot" id="leftFoot">${footHtml(ev)}</div>`;
  const hl = state.highlight;
  state.highlight = null;
  if (hl) {
    const row = body.querySelector(`[data-line="${hl.id}"]`);
    if (row) {
      row.classList.add('hl');
      row.scrollIntoView({ block: 'nearest' });
      setTimeout(() => row.classList.remove('hl'), 1000);
      if (hl.focus) {
        const inp = row.querySelector('.qty');
        inp.focus();
        inp.select();
      }
    }
  }
}

// 입력 중에는 입력칸을 다시 그리지 않고 글자·합계만 바꿈
function refreshWorkStatus() {
  const ev = evaluate();
  for (const r of ev.res) {
    const row = document.querySelector(`.line[data-line="${r.ln.id}"]`);
    if (!row) continue;
    row.classList.toggle('err', !!r.err);
    const sub = row.querySelector('.line-sub');
    sub.className = `line-sub${r.err ? ' err' : ''}`;
    sub.innerHTML = subText(r);
  }
  const f = $('#leftFoot');
  if (f) f.innerHTML = footHtml(ev);
  renderActions();
}

const findLine = (id) => state.worklist.find((l) => l.id === id);
on('lineStep', (el) => {
  const ln = findLine(el.dataset.id);
  if (!ln) return;
  const min = ln.type === 'adjust' ? 0 : QTY_STEP;
  ln.qty = Math.min(MAX_QTY, Math.max(min, (isQty(ln.qty) ? ln.qty : min) + Number(el.dataset.d)));
  el.parentElement.querySelector('.qty').value = ln.qty;
  saveWorklistSoon();
  refreshWorkStatus();
});
on('lineQty', (el) => {
  const ln = findLine(el.dataset.id);
  if (!ln) return;
  ln.qty = toQty(el.value, MAX_QTY);
  saveWorklistSoon();
  refreshWorkStatus();
});
on('lineQtyDone', (el) => {
  const ln = findLine(el.dataset.id);
  if (ln) el.value = ln.qty ?? '';
  saveWorklist();
});
on('lineRemove', (el) => {
  state.worklist = state.worklist.filter((l) => l.id !== el.dataset.id);
  saveWorklist();
  renderLeft();
  renderActions();
});

// ---------- 왼쪽: 상세 ----------
function renderDetail() {
  const body = $('#leftBody');
  const p = product(state.detailId);
  if (!p) {
    body.innerHTML = `<div class="empty-note">${ICON.box}<p>${t('emptyDetail')}</p></div>`;
    return;
  }
  const st = expiryStatus(p.expiry);
  const url = thumbUrl(p);
  const recent = Array.isArray(p.recent) ? p.recent : [];
  body.innerHTML = `
    <div class="detail">
      <button class="detail-photo" data-act="zoomPhoto" data-id="${p.id}" ${url ? '' : 'disabled'} aria-label="${t('zoom')}">
        ${url ? `<img src="${url}" alt="">` : `<span class="ph-empty">${ICON.image}<small>${t('noPhoto')}</small></span>`}
      </button>
      <h2 class="detail-name">${esc(p.name)}</h2>
      ${isUnshelved(p) ? `<div class="detail-shelf">${shelfBadge(p)}</div>` : ''}
      <div class="detail-qty ${qtyClass(p)}"><span>${t('warehouse')}</span><b>${p.qty}</b><span>${unitLabel(unitOf(p))}</span></div>
      ${p.qty === 0 ? `<div class="nostock">${t('noStock')}</div>` : ''}
      <dl class="kv">
        <dt>${t('price')}</dt><dd>${p.price != null ? yen(p.price) : '—'}</dd>
        <dt>${t('arrival')}</dt><dd>${p.arrival ? fmtDate(p.arrival) : '—'}</dd>
        <dt>${t('expiry')}</dt><dd class="${st && st.kind === 'expired' ? 'red' : ''}">${expText(p)} ${badgeHtml(st, true)}</dd>
      </dl>
      <div class="kv-label">${t('note')}</div>
      <div class="note-box">${p.note ? esc(p.note) : '<span class="muted">—</span>'}</div>
      <div class="detail-btns">
        <button class="btn" data-act="addLine" data-id="${p.id}" data-type="in">${ICON.plus}<span>${nwParen(t('typeInLong'))}</span></button>
        <button class="btn" data-act="addLine" data-id="${p.id}" data-type="out" ${p.qty === 0 ? 'disabled' : ''}>${ICON.minus}<span>${nwParen(t('typeOutLong'))}</span></button>
        <button class="btn wide edit" data-act="editProduct" data-id="${p.id}">${ICON.pencil}${t('edit')}</button>
      </div>
      <div class="linkrow plain">
        <button class="link" data-act="productHistory" data-id="${p.id}">${ICON.history}${t('productHistory')}</button>
      </div>
      <div class="kv-label">${t('recent')}</div>
      <ul class="mini-hist">${recent.map((h) => `
        <li><span class="mh-date">${fmtDate(h.at)} ${fmtTime(h.at)}</span><span class="htype ${h.type}">${typeLabel(h.type)}</span><span class="mh-delta">${deltaText(h)}${uSmall(h.unit)}</span><span class="mh-staff">${esc(h.memberName)}</span></li>`).join('')
        || `<li class="muted">${t('noHistory')}</li>`}</ul>
    </div>`;
}
on('addLine', (el) => addLine(el.dataset.id, el.dataset.type));
on('editProduct', (el) => {
  releaseFormPhoto();
  state.form = { mode: 'edit', id: el.dataset.id };
  state.view = 'edit';
  setPane('list');
  applyPane();
  renderRightHead();
  renderRightBody();
});
on('productHistory', (el) => {
  state.hist = { productId: el.dataset.id, type: '', period: 'all', from: '', to: '', limit: 200 };
  go('history');
});
on('zoomPhoto', async (el) => {
  const p = product(el.dataset.id);
  if (!p || !thumbUrl(p)) return;
  let bytes = await db.getPhotoCached(p.id, p.photoAt);
  if (!bytes) {
    const wait = busy(t('loadingPhoto'));
    try {
      bytes = await db.getPhoto(p.id);
    } catch (e) {
      console.warn(e);
    } finally {
      wait.close();
    }
  }
  const own = !!bytes;
  const url = own ? URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) : thumbUrl(p);
  if (!url) return;
  // 사진을 누르거나 「閉じる」를 누르면 닫힘
  const m = openModal(`<div class="zoom"><button type="button" class="zoom-img" data-x="z" aria-label="${t('close')}"><img src="${url}" alt="${esc(p.name)}"></button>
    <div class="zoom-cap"><b>${esc(p.name)}</b><button type="button" class="btn small zoom-close" data-x="z">${ICON.x}${t('close')}</button></div></div>`, {
    wide: true,
    onClose: () => { if (own) URL.revokeObjectURL(url); },
  });
  m.dlg.classList.add('zoom-dlg');
  m.dlg.querySelectorAll('[data-x=z]').forEach((b) => { b.onclick = () => m.close(); });
});

export function badgeHtml(st, inline) {
  if (!st || st.kind === 'ok') return '';
  const cls = inline ? ' inline' : '';
  if (st.kind === 'expired') return `<span class="badge exp${cls}">${t('expired')}</span>`;
  return `<span class="badge soon${cls}">${st.days === 0 ? t('dueToday') : t('daysLeft', { n: st.days })}</span>`;
}

// ---------- 오른쪽: 보기 전환 탭 ----------
const VIEWS = [
  ['list', 'tabList', 'list'],
  ['add', 'tabAdd', 'plus'],
];
function renderRightHead() {
  const h = $('#rightHead');
  if (!h) return;
  h.innerHTML = `<div class="seg" role="tablist">${VIEWS.map(([v, k, ic]) => `<button class="${state.view === v ? 'on' : ''}" role="tab" aria-selected="${state.view === v}" data-act="view" data-view="${v}">${ICON[ic]}<span>${t(k)}</span></button>`).join('')}<button data-act="printStock">${ICON.print}<span>${t('tabPrint')}</span></button></div>${state.view === 'list' ? searchHtml() : ''}`;
  h.classList.toggle('with-search', state.view === 'list');
}
// 검색창 (2.0.8: 검색 탭을 없애고 리스트에 합침). 아이패드는 탭 옆, 아이폰은 탭 아랫줄에 정렬 메뉴와 나란히.
// 탭 줄에 있어서 다른 기기에서 재고가 바뀌어 리스트를 다시 그려도 입력이 끊기지 않음
function searchHtml() {
  return `<div class="searchbar">
      <span class="search-box"><span class="search-ic">${ICON.search}</span>
        <input class="input search" type="search" id="q" value="${esc(state.query)}" placeholder="${t('searchPh')}" aria-label="${t('searchPh')}" data-input="query" enterkeyhint="search" autocomplete="off">
        <button type="button" class="search-x" id="qClear" data-act="clearQuery" aria-label="${t('clear')}" ${state.query ? '' : 'hidden'}>${ICON.x}</button></span>
      ${sortSelectHtml()}
    </div>`;
}
on('view', (el) => {
  const v = el.dataset.view;
  if (v === state.view) return;
  // 편집 중이던 것은 버리고, 새 상품 추가는 입력한 내용을 남겨 둔다 (다시 '商品追加'를 누르면 이어서)
  if (state.form && state.form.mode === 'edit') {
    releaseFormPhoto();
    state.form = null;
  }
  if (v === 'add' && !state.form) state.form = { mode: 'add' };
  state.view = v;
  setPane('list');
  applyPane();
  renderRightHead();
  renderRightBody();
});

function renderRightBody() {
  const b = $('#rightBody');
  if (!b) return;
  closePopover();
  b.dataset.view = state.view;
  // 아이폰 크기에서는 상품 추가·편집 중에 작업 리스트를 숨겨 입력 칸을 넓게 씀 (CSS)
  $('.stock')?.classList.toggle('form-mode', state.view === 'add' || state.view === 'edit');
  if (state.view === 'add' || state.view === 'edit') renderForm(b);
  else renderList(b);
}

// ---------- 필터·정렬 ----------
const SORTS = [['expiry', 'sortExpiry'], ['name', 'sortName'], ['qty', 'sortQty'], ['updated', 'sortUpdated']];
function filtered() {
  let a = state.products.slice();
  if (state.filter === 'soon') a = a.filter(isSoon);
  else if (state.filter === 'zero') a = a.filter((p) => p.qty === 0);
  else if (state.filter === 'in') a = a.filter((p) => p.qty > 0);
  const q = normalize(state.query.trim());
  if (q) a = a.filter((p) => normalize(`${p.name} ${p.note || ''}`).includes(q));
  const byName = (x, y) => x.name.localeCompare(y.name, 'ja');
  const exp = (x) => (x.qty > 0 && x.expiry) || '9999-99-99';
  const cmp = {
    name: byName,
    expiry: (x, y) => (exp(x) < exp(y) ? -1 : exp(x) > exp(y) ? 1 : byName(x, y)),
    qty: (x, y) => x.qty - y.qty || byName(x, y),
    updated: (x, y) => y.updatedAt - x.updatedAt,
  }[state.sort] || byName;
  // 재고 0은 맨 아래로 (「재고 적은 순」만 0이 맨 위)
  if (state.sort === 'qty') return a.sort(cmp);
  return a.sort((x, y) => (x.qty === 0) - (y.qty === 0) || cmp(x, y));
}
const sortSelectHtml = () =>
  `<select class="select" data-change="sort" aria-label="${t('sort')}">${SORTS.map(([k, l]) => `<option value="${k}" ${state.sort === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select>`;
// 기한 지남 또는 기준 일수(관리자 페이지에서 정함) 이하로 남음
const isSoon = (p) => { const s = p.qty > 0 && expiryStatus(p.expiry); return !!s && s.kind !== 'ok'; };
function filtersHtml() {
  const ps = state.products;
  const n = {
    in: ps.filter((p) => p.qty > 0).length,
    zero: ps.filter((p) => p.qty === 0).length,
    soon: ps.filter(isSoon).length,
  };
  const f = state.filter;
  const chip = (k, label, c, cls = '') =>
    `<button class="chip ${cls} ${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-act="filter" data-f="${k}">${label}${c != null ? `<span class="n">${c}</span>` : ''}</button>`;
  const note = f === 'soon' ? t('soonNote', { n: getSoonDays() }) : '';
  const chips = `<div class="filters">${chip('all', t('filterAll'))}${chip('in', t('filterIn'), n.in)}${chip('zero', t('filterZero'), n.zero, n.zero ? 'danger' : '')}${chip('soon', t('filterSoon'), n.soon, n.soon ? 'warn' : '')}</div>`;
  return `<div class="filter-bar">${chips}${sortSelectHtml()}</div>
    ${note ? `<p class="filter-note">${ICON.info}${note}</p>` : ''}`;
}
on('filter', (el) => {
  state.filter = el.dataset.f;
  renderRightBody();
});

// 상품 줄을 누르면 말풍선
on('pickProduct', (el) => {
  const p = product(el.dataset.id);
  if (!p) return;
  el.classList.add('picked');
  openPopover(el, [
    { label: t('typeInLong'), onClick: () => addLine(p.id, 'in') },
    { label: t('typeOutLong'), disabled: p.qty === 0, sub: p.qty === 0 ? t('noStock') : '', onClick: () => addLine(p.id, 'out') },
    { label: t('typeAdjust'), onClick: () => addLine(p.id, 'adjust') },
    { label: t('detail'), onClick: () => { state.detailId = p.id; setPane('detail'); state.leftTab = 'detail'; renderLeft(); } },
  ], () => el.classList.remove('picked'));
});

// ---------- 리스트 / 검색 ----------
// 가격 · 入荷日 · 消費期限 (아이폰은 「入荷」「期限」처럼 짧게, 올해 입하일은 연도 생략 — CSS)
const lab = (full, short) => `<small class="lm-lab"><span class="lf">${full}</span><span class="ls">${short}</span></small>`;
function shortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return y === new Date().getFullYear() ? `${m}/${d}` : `${y}/${m}/${d}`;
}
function metaHtml(p, st) {
  const parts = [];
  if (p.price != null) parts.push(`<span class="lm">${yen(p.price)}</span>`);
  // 재고 0이면 입하일·기한을 안 보임 (2.0.9). 재고가 있는데 안 넣은 날짜는 이름만 두고 빈칸
  if (p.qty > 0) {
    const blank = '<span class="lm-blank"></span>';
    parts.push(`<span class="lm">${lab(t('arrival'), t('arrivalShort'))}${p.arrival ? `<span class="lf">${fmtDate(p.arrival)}</span><span class="ls">${shortDate(p.arrival)}</span>` : blank}</span>`);
    parts.push(`<span class="lm ${st && st.kind === 'expired' ? 'red' : ''}">${lab(t('expiry'), t('expiryShort'))}${p.expiry ? fmtDate(p.expiry) + badgeHtml(st, true) : blank}</span>`);
  }
  return parts.join('');
}
function rowHtml(p) {
  const st = expiryStatus(p.expiry);
  const url = thumbUrl(p);
  return `
    <div class="lrow ${qtyClass(p)}" role="button" tabindex="0" data-act="pickProduct" data-id="${p.id}">
      ${url
        ? `<button type="button" class="lrow-photo zoomable" data-act="zoomPhoto" data-id="${p.id}" aria-label="${t('zoom')}"><img src="${url}" alt="" loading="lazy"><span class="zoom-ic">${ICON.search}</span></button>`
        : `<span class="lrow-photo">${ICON.image}</span>`}
      <span class="lrow-main"><span class="lrow-name">${esc(p.name)} ${shelfBadge(p)}</span>${p.note ? `<span class="lrow-note">${ICON.note}<span><b>${t('noteLabel')}</b>${esc(p.note)}</span></span>` : ''}</span>
      <span class="lrow-meta">${metaHtml(p, st)}</span>
      <span class="lrow-qty">${t('warehouse')} <b>${p.qty}</b>${uSmall(unitOf(p))}</span>
    </div>`;
}
function emptyRows() {
  if (!state.productsReady) return '<div class="center"><div class="spinner"></div></div>';
  const byFilter = { soon: 'emptySoon', in: 'emptyIn', zero: 'emptyZero' }[state.filter];
  const searching = state.query.trim();
  return state.products.length
    ? `<div class="empty-note"><p>${t(byFilter && !searching ? byFilter : 'noMatch')}</p></div>`
    : `<div class="empty-note"><p>${t('noProducts')}</p><button class="btn primary" data-act="view" data-view="add">${ICON.plus}${t('tabAdd')}</button></div>`;
}
function renderList(b) {
  b.innerHTML = `${filtersHtml()}<div class="rows" id="results"></div>`;
  renderResults();
  showActiveChip(b);
}
// 아이폰처럼 좁아서 필터 줄이 옆으로 넘칠 때, 고른 필터가 화면 안에 보이게
function showActiveChip(b) {
  const bar = b.querySelector('.filters');
  const on = bar && bar.querySelector('.chip.on');
  if (!on || bar.scrollWidth <= bar.clientWidth) return;
  const left = on.offsetLeft - bar.offsetLeft;
  if (left < bar.scrollLeft || left + on.offsetWidth > bar.scrollLeft + bar.clientWidth) {
    bar.scrollLeft = left - (bar.clientWidth - on.offsetWidth) / 2;
  }
}
function renderResults() {
  const r = $('#results');
  if (!r) return;
  const items = filtered();
  r.innerHTML = items.map(rowHtml).join('') || emptyRows();
}
on('query', (el) => {
  state.query = el.value;
  $('#qClear').hidden = !el.value;
  renderResults();
  $('#results').scrollTop = 0;
});
on('clearQuery', () => {
  state.query = '';
  const q = $('#q');
  q.value = '';
  $('#qClear').hidden = true;
  renderResults();
  q.focus();
});
// 키보드의 「검색」을 누르면 키보드를 닫음 (글자 변환 중일 때는 그대로)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing && e.target instanceof Element && e.target.id === 'q') e.target.blur();
});
on('sort', (el) => {
  state.sort = el.value;
  // 정렬 메뉴는 두 곳(아이폰은 검색창 옆, 아이패드는 필터 줄)에 있고 화면 크기에 따라 하나만 보임
  document.querySelectorAll('[data-change=sort]').forEach((s) => { s.value = state.sort; });
  renderRightBody();
});

// ---------- 상품 추가 / 편집 ----------
function releaseFormPhoto() {
  const f = state.form;
  if (f && f.photo && f.photo.url) URL.revokeObjectURL(f.photo.url);
}
function renderForm(b) {
  const thisYear = new Date().getFullYear();
  const f = state.form || (state.form = { mode: 'add' });
  const p = f.mode === 'edit' ? product(f.id) : null;
  if (f.mode === 'edit' && !p) {
    state.form = null;
    state.view = 'list';
    renderRightHead();
    renderRightBody();
    return;
  }
  const v = p
    ? { name: p.name, price: p.price ?? '', arrival: p.arrival ?? '', expiry: p.expiry ?? '', note: p.note || '', qty: '0', unit: unitOf(p), unshelved: p.unshelved === true }
    : { name: '', price: '', arrival: ymd(Date.now()), expiry: '', note: '', qty: '0', unit: 'box', unshelved: false }; // 새 상품의 기본 단위는 箱
  // 다른 화면에 다녀오거나 언어를 바꿔도 입력 중인 값이 남도록
  if (f.values) Object.assign(v, f.values);
  b.innerHTML = `
    <form class="pform" id="pform" data-submit="saveProduct" autocomplete="off" novalidate>
      <h2 class="pform-title">${t(f.mode === 'edit' ? 'editTitle' : 'addTitle')}</h2>
      <div class="pform-grid">
        <div class="pform-photo">
          <div class="photo-box" id="photoBox"></div>
          <div class="photo-btns">
            <button type="button" class="btn" data-act="pickPhoto" data-src="camera">${ICON.camera}${t('camera')}</button>
            <button type="button" class="btn" data-act="pickPhoto" data-src="album">${ICON.image}${t('album')}</button>
            <button type="button" class="link danger" data-act="removePhoto" id="removePhoto">${t('removePhoto')}</button>
          </div>
          <input type="file" accept="image/*" capture="environment" id="fileCamera" hidden data-change="photoPicked">
          <input type="file" accept="image/*" id="fileAlbum" hidden data-change="photoPicked">
        </div>
        <div class="pform-fields">
          <label class="field"><span>${t('name')}<em class="req">${t('required')}</em></span>
            <input class="input" name="name" value="${esc(v.name)}" maxlength="80" enterkeyhint="next"></label>
          <p class="field-err" id="nameErr" hidden>${t('nameRequired')}</p>
          <label class="field"><span>${t('priceYen')}</span>
            <input class="input" name="price" inputmode="numeric" pattern="[0-9]*" value="${esc(v.price)}" maxlength="9"></label>
          <div class="field"><span>${t('arrival')}</span>
            <div class="inline-row">${dateSelectHtml('arrival', v.arrival, thisYear - 2, thisYear + 1)}<button type="button" class="link" data-act="clearArrival">${t('clear')}</button></div>
            <small class="hint">${t('arrivalHint')}</small></div>
          <div class="field"><span>${t('expiry')}</span>
            <div class="inline-row">${dateSelectHtml('expiry', v.expiry, thisYear - 1, thisYear + 10)}<button type="button" class="link" data-act="clearExpiry">${t('clear')}</button></div>
            <small class="hint expiry-info" id="expiryInfo">${expiryInfoHtml(v.expiry)}</small></div>
          <label class="field"><span>${t('note')}</span>
            <textarea class="input" name="note" rows="3" maxlength="500" placeholder="${t('notePh')}">${esc(v.note)}</textarea></label>
          <div class="field"><span>${t('unit')}</span>
            <div class="unit-seg" role="radiogroup" aria-label="${t('unit')}">${(UNIT_CHOICES.includes(v.unit) ? UNIT_CHOICES : [...UNIT_CHOICES, v.unit]).map((u) => `<label class="unit-opt"><input type="radio" name="unit" value="${u}" ${v.unit === u ? 'checked' : ''}><span>${unitLabel(u)}</span></label>`).join('')}</div>
            <small class="hint">${t(f.mode === 'edit' ? 'unitChangeHint' : 'unitHint')}</small></div>
          ${f.mode === 'add'
            ? `<div class="field"><span>${t('initialQty')}</span>
                <div class="inline-row"><button type="button" class="step" data-act="formStep" data-d="-0.5" aria-label="-0.5">${ICON.minus}</button><input class="qty" name="qty" inputmode="decimal" value="${esc(v.qty)}" aria-label="${t('initialQty')}"><button type="button" class="step" data-act="formStep" data-d="0.5" aria-label="+0.5">${ICON.plus}</button><span class="qty-unit" id="qtyUnit">${unitLabel(v.unit)}</span></div>
                <small class="hint">${t('initialQtyHint')}</small>
                <p class="restock-tip"><span aria-hidden="true">💡</span><span>${t('restockTip')}</span></p></div>`
            : `<p class="hint box">${ICON.info}${t('qtyNote')}</p>`}
          <div class="field"><span>${t('shelfField')}</span>
            <label class="check-opt"><input type="checkbox" name="unshelved" value="1" ${v.unshelved ? 'checked' : ''}><span>${t('shelfCheck')}</span></label>
            <small class="hint">${t('shelfHint')}</small></div>
        </div>
      </div>
      <div class="pform-foot">
        ${f.mode === 'edit' ? `<button type="button" class="btn danger" data-act="deleteProduct" data-id="${p.id}">${t('deleteProduct')}</button>` : ''}
        <span class="spacer"></span>
        <button type="button" class="btn" data-act="cancelForm">${t('cancel')}</button>
        <button type="submit" class="btn primary" id="formSave">${t(f.mode === 'edit' ? 'save' : 'register')}</button>
      </div>
    </form>`;
  renderPhotoBox();
}
// ---------- 날짜 칸: 연 · 월 · 일 3칸 (2.0.5) ----------
// 아이폰 기본 달력은 연·월을 고르면 닫혀서 일을 고르려면 다시 눌러야 했음 → 칸 3개로 하나씩 고름
// 실제 값은 숨은 칸(name=arrival/expiry)에 'YYYY-MM-DD' (셋 다 고르기 전에는 빈칸)
const daysIn = (y, m) => (y && m ? new Date(y, m, 0).getDate() : 31);
const opt = (v, label, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>${label}</option>`;
function dayOptions(y, m, d) {
  let h = opt('', t('dayUnit'), !d);
  for (let i = 1; i <= daysIn(y, m); i++) h += opt(i, i + t('dayUnit'), i === d);
  return h;
}
function dateSelectHtml(name, iso, from, to) {
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(iso || '');
  const [y, m, d] = ok ? iso.split('-').map(Number) : [0, 0, 0];
  let ys = opt('', t('yearUnit'), !y);
  for (let i = Math.min(from, y || from); i <= Math.max(to, y || to); i++) ys += opt(i, i + t('yearUnit'), i === y);
  let ms = opt('', t('monthUnit'), !m);
  for (let i = 1; i <= 12; i++) ms += opt(i, i + t('monthUnit'), i === m);
  return `<div class="dsel" data-date="${name}">
    <select class="select dsel-y" data-dpart="y" aria-label="${t(name)} ${t('yearUnit')}">${ys}</select>
    <select class="select dsel-m" data-dpart="m" aria-label="${t(name)} ${t('monthUnit')}">${ms}</select>
    <select class="select dsel-d" data-dpart="d" aria-label="${t(name)} ${t('dayUnit')}">${dayOptions(y, m, d)}</select>
    <input type="hidden" name="${name}" value="${ok ? iso : ''}"></div>`;
}
function syncDate(box) {
  const [ys, ms, ds] = box.querySelectorAll('select');
  const y = Number(ys.value) || 0;
  const m = Number(ms.value) || 0;
  let d = Number(ds.value) || 0;
  // 달이 바뀌어 날 수가 달라지면 일 목록을 다시 만듦 (31일 → 2월이면 28/29일로)
  if (ds.options.length - 1 !== daysIn(y, m)) {
    d = Math.min(d, daysIn(y, m));
    ds.innerHTML = dayOptions(y, m, d);
  }
  const pad = (n) => String(n).padStart(2, '0');
  box.querySelector('input[type=hidden]').value = y && m && d ? `${y}-${pad(m)}-${pad(d)}` : '';
}
function clearDate(name) {
  const box = document.querySelector(`#pform .dsel[data-date="${name}"]`);
  if (!box) return;
  box.querySelectorAll('select').forEach((sel) => { sel.value = ''; });
  syncDate(box);
}

function captureForm() {
  const form = document.getElementById('pform');
  if (!form || !state.form) return;
  const g = (n) => {
    const el = form.elements.namedItem(n);
    return el ? el.value : '';
  };
  state.form.values = { name: g('name'), price: g('price'), arrival: g('arrival'), expiry: g('expiry'), note: g('note'), qty: g('qty') || '0', unit: g('unit') || 'box',
    unshelved: !!form.elements.namedItem('unshelved')?.checked };
}
for (const type of ['input', 'change']) {
  document.addEventListener(type, (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('#pform')) return;
    const dbox = e.target.dataset.dpart ? e.target.closest('.dsel') : null;
    if (dbox) syncDate(dbox);
    captureForm();
    if (e.target.name === 'expiry' || (dbox && dbox.dataset.date === 'expiry')) updateExpiryInfo();
    if (e.target.name === 'unit') {
      const q = $('#qtyUnit');
      if (q) q.textContent = unitLabel(e.target.value);
    }
  });
}
// 고른 소비기한을 「2027/4/14（あと122日）」처럼 한 줄 더 보여 준다
function expiryInfoHtml(iso) {
  const st = iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? expiryStatus(iso) : null;
  if (!st) return esc(t('expiryHint'));
  const rel = st.kind === 'expired'
    ? `${t('expired')} · ${t('daysAgo', { n: -st.days })}`
    : st.days === 0 ? t('dueToday') : t('daysLeft', { n: st.days });
  const cls = st.kind === 'expired' ? 'exp' : st.kind === 'soon' ? 'soon' : '';
  return `<span class="${cls}">${esc(t('expiryInfo', { date: fmtDate(iso), rel }))}</span>`;
}
function updateExpiryInfo() {
  const el = $('#expiryInfo');
  const input = document.querySelector('#pform [name=expiry]');
  if (el && input) el.innerHTML = expiryInfoHtml(input.value);
}
function renderPhotoBox() {
  const box = $('#photoBox');
  const f = state.form;
  if (!box || !f) return;
  let url = null;
  if (f.processing) {
    box.innerHTML = `<div class="center"><div class="spinner"></div><p class="hint">${t('processing')}</p></div>`;
  } else {
    if (f.photo) url = f.photo.url;
    else if (f.photo === undefined && f.mode === 'edit') url = thumbUrl(product(f.id));
    box.innerHTML = url ? `<img src="${url}" alt="">` : `<span class="ph-empty">${ICON.camera}<small>${t('noPhoto')}</small></span>`;
  }
  const rm = $('#removePhoto');
  if (rm) rm.hidden = !url;
  const save = $('#formSave');
  if (save) save.disabled = !!f.processing;
}
on('pickPhoto', (el) => $(el.dataset.src === 'camera' ? '#fileCamera' : '#fileAlbum').click());
on('photoPicked', async (el) => {
  const file = el.files && el.files[0];
  el.value = '';
  const f = state.form;
  if (!file || !f) return;
  f.processing = true;
  renderPhotoBox();
  try {
    const ph = await processPhoto(file);
    if (f.photo && f.photo.url) URL.revokeObjectURL(f.photo.url);
    f.photo = { ...ph, url: URL.createObjectURL(ph.thumb) };
  } catch (e) {
    console.error(e);
    toast(t('photoError'));
  } finally {
    f.processing = false;
    if (state.form === f) renderPhotoBox();
  }
});
on('removePhoto', () => {
  const f = state.form;
  if (!f) return;
  if (f.photo && f.photo.url) URL.revokeObjectURL(f.photo.url);
  f.photo = null;
  renderPhotoBox();
});
on('clearArrival', () => {
  clearDate('arrival');
  captureForm();
});
on('clearExpiry', () => {
  clearDate('expiry');
  captureForm();
  updateExpiryInfo();
});
on('formStep', (el) => {
  const i = document.querySelector('#pform [name=qty]');
  i.value = Math.min(MAX_QTY, Math.max(0, (toQty(i.value) || 0) + Number(el.dataset.d)));
  captureForm();
});
on('cancelForm', () => {
  const f = state.form;
  releaseFormPhoto();
  state.form = null;
  state.view = 'list';
  if (f && f.mode === 'edit') {
    state.detailId = f.id;
    setPane('detail');
    renderLeft();
  }
  renderRightHead();
  renderRightBody();
});

on('saveProduct', async (form) => {
  const f = state.form;
  if (!f || f.processing || f.saving) return;
  const fd = new FormData(form);
  const name = String(fd.get('name') || '').trim();
  $('#nameErr').hidden = !!name;
  if (!name) {
    form.elements.namedItem('name').focus();
    return;
  }
  // 인터넷이 없으면 저장하지 않고 알림 (입력한 내용은 그대로 남음)
  if (!requireOnline()) return;
  let expiry = String(fd.get('expiry') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) expiry = null;
  let arrival = String(fd.get('arrival') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(arrival)) arrival = null;
  const unit = UNITS.includes(String(fd.get('unit'))) ? String(fd.get('unit')) : 'pcs';
  const fields = { name, price: toInt(fd.get('price')), arrival, expiry, note: String(fd.get('note') || '').trim(), unit,
    unshelved: fd.get('unshelved') === '1',
    box: '' }; // 박스 번호는 2.0.3에서 없앰 (저장할 때 비움)
  const photo = f.photo === undefined ? undefined : f.photo ? { full: f.photo.full, thumb: f.photo.thumb } : null;
  let id;
  f.saving = true;
  const wait = busy(t('saving'));
  try {
    if (f.mode === 'add') {
      id = await db.createProduct(fields, photo || null, toQty(fd.get('qty'), MAX_QTY) || 0);
    } else {
      await db.updateProduct(f.id, fields, photo);
      id = f.id;
      state.worklist.forEach((l) => { if (l.productId === id) l.name = name; });
      saveWorklist();
    }
  } catch (e) {
    if (e && e.code === 'gone') {
      toast(t('errGone'));
      releaseFormPhoto();
      state.form = null;
      state.view = 'list';
      renderMain();
      return;
    }
    throw e;
  } finally {
    f.saving = false;
    wait.close();
  }
  toast(t(f.mode === 'add' ? 'registered' : 'saved'));
  if (f.mode === 'add') state.query = ''; // 방금 등록한 상품이 검색어 때문에 안 보이지 않게
  releaseFormPhoto();
  state.form = null;
  state.view = 'list';
  state.detailId = id;
  setPane('detail');
  renderMain();
  renderBanners();
});

on('deleteProduct', async (el) => {
  const p = product(el.dataset.id);
  if (!p) return;
  if (!requireOnline()) return;
  const ok = await confirmDialog({
    title: t('deleteProduct'),
    html: `<p class="msg">${esc(t('confirmDelete', { name: p.name }))}</p>
      ${p.qty > 0 ? `<div class="warn-box">${ICON.alert}<span>${esc(t('deleteHasStock', { n: p.qty, u: unitLabel(unitOf(p)) }))}</span></div>` : ''}`,
    ok: t('remove'),
    okClass: 'danger',
  });
  if (!ok) return;
  const wait = busy(t('saving'));
  try {
    await db.deleteProduct(p.id);
  } catch (e) {
    if (!(e && e.code === 'gone')) throw e;
  } finally {
    wait.close();
  }
  const n = state.worklist.length;
  state.worklist = state.worklist.filter((l) => l.productId !== p.id);
  if (state.worklist.length !== n) saveWorklist();
  releaseFormPhoto();
  state.form = null;
  state.view = 'list';
  state.detailId = null;
  renderMain();
  renderBanners();
  toast(t('deleted'));
});

// ---------- 아래 버튼 줄 ----------
function renderActions() {
  const a = $('#actions');
  if (!a) return;
  const empty = !state.worklist.length;
  const d = empty ? 'disabled' : '';
  const n = state.worklist.length;
  a.classList.toggle('empty', empty);
  a.innerHTML = `
    <button class="workbar" data-act="openWork">${ICON.grid}<span class="wb-text">${t('work')}<span class="count">${n}</span></span><span class="wb-pts"><b>${empty ? 0 : evaluate().pts}</b> ${t('pts')}</span><span class="wb-open">${t('wbOpen')}${ICON.chevRight}</span></button>
    <button class="btn danger" data-act="clearWork" ${d}>${t('cancelAll')}</button>
    <span class="spacer"></span>
    <button class="btn primary commit" data-act="commitWork" ${d}>${t('commit')}</button>`;
  applyPane();
}

on('clearWork', async () => {
  if (!state.worklist.length) return;
  const ok = await confirmDialog({ message: t('confirmClear'), ok: t('doClear'), okClass: 'danger' });
  if (!ok) return;
  state.worklist = [];
  saveWorklist();
  renderLeft();
  renderActions();
});

// 確定: 확인 창 → 서버에서 최신 수량으로 한꺼번에 반영 → 결과 창
on('commitWork', async () => {
  if (!state.worklist.length) return;
  const ev = evaluate();
  if (!ev.ok) {
    setPane('work');
    renderLeft();
    toast(t('fixRed'));
    return;
  }
  if (!requireOnline()) return;
  const ok = await confirmCommit(ev);
  if (!ok) return;
  if (!requireOnline()) return;
  const lines = state.worklist.slice();
  const wait = busy(t('committing'));
  let results;
  try {
    results = await db.applyWorklist(lines);
  } catch (e) {
    wait.close();
    if (e && ['deleted', 'qty', 'over'].includes(e.code)) {
      // 다른 사람이 먼저 바꿔서 맞지 않게 됨 → 빨간 줄로 보여 줌
      setPane('work');
      renderLeft();
      renderActions();
      alertDialog({ message: t('changedByOther') });
      return;
    }
    throw e;
  }
  wait.close();
  // 확정하는 동안 새로 담은 줄은 남김
  const done = new Set(lines.map((l) => l.id));
  state.worklist = state.worklist.filter((l) => !done.has(l.id));
  saveWorklist();
  renderMain();
  renderBanners();
  showResult(results);
});

function confirmCommit(ev) {
  const rows = ev.res.map((r) => `
    <li class="sum-row"><span class="htype ${r.ln.type}">${typeLabel(r.ln.type)}</span><span class="sum-name">${esc(r.p.name)}</span>
    <span class="sum-qty">${r.ln.type === 'adjust' ? '' : r.ln.qty + uSmall(unitOf(r.p))}</span><span class="sum-ba">${r.before} → <b>${r.after}</b>${uSmall(unitOf(r.p))}</span></li>`).join('');
  return confirmDialog({
    title: t('confirmTitle'),
    html: `
      <div class="tanto-box"><span>${t('tanto')}</span><b>${esc(state.me.name)}</b></div>
      <ul class="sum-list">${rows}</ul>
      <div class="sum-total"><span>${t('total')}</span><span><b>${ev.pts}</b> ${t('pts')}</span></div>`,
    ok: t('doCommit'),
    cancel: t('back'),
    wide: true,
  });
}

// 확정 결과 창 (창고 재고가 0이 된 상품은 빨간 띠로 표시)
function showResult(results) {
  const finalAfter = new Map();
  results.forEach((r) => finalAfter.set(r.productId, r));
  const zeros = [...finalAfter.values()].filter((r) => r.after === 0).map((r) => r.name);
  const m = openModal(`
    <div class="dlg-title ok">${ICON.check}${t('committed')}</div>
    <div class="dlg-body">
      ${zeros.map((n) => `<div class="nostock big"><b>${esc(n)}</b><span>${t('noStock')}</span></div>`).join('')}
      <p class="msg">${t('committedMsg', { n: results.length })}</p>
    </div>
    <div class="dlg-foot"><button class="btn" data-x="close">${t('close')}</button></div>`);
  m.dlg.querySelector('[data-x=close]').onclick = () => m.close();
}

// ---------- 재고 출력 ----------
// 고르기: 전체 / 재고 있음 / 재고 없음 → 미리보기 → 「印刷する」(아이패드 인쇄 창: 프린터 또는 PDF)
const PRINT_MODES = [['all', 'all'], ['in', 'filterIn'], ['zero', 'filterZero']];
on('printStock', () => {
  const ps = state.products;
  const n = { all: ps.length, in: ps.filter((p) => p.qty > 0).length, zero: ps.filter((p) => p.qty === 0).length };
  const m = openModal(`
    <div class="dlg-title">${ICON.print}${t('printWhich')}</div>
    <div class="dlg-body"><div class="print-pick">${PRINT_MODES.map(([k, label]) => `<button class="btn big" data-x="${k}"><span>${t(label)}</span><b class="cnt">${n[k]}</b></button>`).join('')}</div></div>
    <div class="dlg-foot"><button class="btn" data-x="c">${t('cancel')}</button></div>`);
  m.dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    m.close();
    if (b.dataset.x !== 'c') openPrintView(b.dataset.x).catch(reportError);
  });
});


const byNameP = (a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true });
// 기한이 가까운 순, 기한 없는 상품은 뒤로
const byExpiryP = (a, b) => (!a.expiry - !b.expiry) || (a.expiry || '').localeCompare(b.expiry || '') || byNameP(a, b);

async function openPrintView(mode) {
  // 재고 0이 된 날 (확정할 때 상품에 기록됨)
  const zeroAt = (p) => p.zeroAt || p.updatedAt || 0;
  const byZero = (a, b) => (zeroAt(a) - zeroAt(b)) || byNameP(a, b);
  const stocked = state.products.filter((p) => p.qty > 0);
  const zeros = state.products.filter((p) => p.qty === 0);

  // 구역: { label?, note?, rows, zero }
  let secs;
  if (mode === 'in') {
    secs = [{ rows: stocked.sort(byExpiryP) }];
  } else if (mode === 'zero') {
    secs = [{ rows: zeros.sort(byZero), zero: true }];
  } else {
    secs = [
      { rows: stocked.sort(byExpiryP) },
      { label: t('filterZero'), note: t('printSecZeroNote'), rows: zeros.sort(byZero), zero: true },
    ];
  }
  secs = secs.filter((sc) => sc.rows.length);

  const zeroList = mode === 'zero';
  const cols = zeroList
    ? [['colNo', 8], ['colPhoto', 16], ['colName', 34], ['colQty', 13], ['colPrice', 12], ['colZeroAt', 17]]
    : [['colNo', 5], ['colPhoto', 13], ['colName', 25], ['colQty', 10], ['colPrice', 9], ['arrival', 12], ['colExpiry', 12], ['note', 14]];

  // 표의 줄 (미리보기·인쇄와 이미지가 같은 내용을 씀)
  // { sep, note } = 구분 줄 / { url, v: {칸 이름: 글자} } = 상품 줄
  const lines = [];
  let no = 0;
  for (const sc of secs) {
    if (sc.label) lines.push({ sep: sc.label, note: sc.note || '' });
    for (const p of sc.rows) {
      no++;
      const zText = zeroAt(p) ? fmtDate(zeroAt(p)) : '';
      const exp = sc.zero ? (zText ? `${t('zeroShort')}${zText}` : '') : p.expiry ? fmtDate(p.expiry) : '';
      lines.push({
        url: thumbUrl(p),
        v: {
          colNo: String(no),
          colName: p.name,
          colQty: `${p.qty}${unitLabel(unitOf(p))}`,
          colPrice: p.price != null ? yen(p.price) : '',
          arrival: p.arrival && !sc.zero ? fmtDate(p.arrival) : '',
          colExpiry: exp,
          colZeroAt: zText,
          note: p.note || '',
        },
      });
    }
  }
  const head = {
    meta: t('printMeta', { d: fmtDateTime(Date.now()), n: no }),
    title: t('printTitle_' + mode),
    note: t(zeroList ? 'printNoteZero' : 'printNoteExp'),
  };
  const LEFT = { colName: 1, note: 1 };

  const rowHtml = (ln) => {
    if (ln.sep) return `<tr class="pt-sep"><td colspan="${cols.length}">${esc(ln.sep)}${ln.note ? `<small>（${esc(ln.note)}）</small>` : ''}</td></tr>`;
    return `<tr>${cols.map(([k]) => {
      if (k === 'colPhoto') return `<td class="pt-photo">${ln.url ? `<img src="${ln.url}" alt="">` : ''}</td>`;
      const cls = k === 'note' ? 'l note' : LEFT[k] ? 'l' : '';
      return `<td${cls ? ` class="${cls}"` : ''}>${esc(ln.v[k])}</td>`;
    }).join('')}</tr>`;
  };
  const body = lines.map(rowHtml).join('') || `<tr><td colspan="${cols.length}" class="pt-empty">${t('printEmpty')}</td></tr>`;

  const sheet = `
    <div class="ps-head">
      <div class="ps-meta">${esc(head.meta)}</div>
      <h1>${esc(head.title)}</h1>
      <div class="ps-note">${esc(head.note)}</div>
    </div>
    <table class="ptable">
      <colgroup>${cols.map(([, w]) => `<col style="width:${w}%">`).join('')}</colgroup>
      <thead><tr>${cols.map(([k]) => `<th>${t(k)}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
    </table>`;

  const pv = document.createElement('div');
  pv.id = 'printView';
  pv.className = 'pv';
  pv.innerHTML = `
    <div class="pv-bar"><button class="btn" data-pv="close">${ICON.chevLeft}${t('close')}</button>
      <span class="pv-title">${t('printPreview')}</span>
      <button class="btn" data-pv="img" ${no ? '' : 'disabled'}>${ICON.image}<span>${t('printImg')}</span></button>
      <button class="btn primary" data-pv="print">${ICON.print}<span>${t('printDo')}</span></button></div>
    <div class="pv-scroll"><div class="psheet">${sheet}</div></div>`;
  document.body.appendChild(pv);
  document.documentElement.classList.add('printing');
  // 좁은 화면(아이폰)에서는 미리보기만 화면 폭에 맞게 줄임 (인쇄는 원래 크기)
  const sheetEl = pv.querySelector('.psheet');
  const fit = () => {
    sheetEl.style.zoom = '';
    const room = pv.querySelector('.pv-scroll').clientWidth - 32;
    const w = sheetEl.offsetWidth;
    if (w > room && room > 0) sheetEl.style.zoom = String(room / w);
  };
  fit();
  window.addEventListener('resize', fit);
  pv.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pv]');
    if (!b) return;
    if (b.dataset.pv === 'print') {
      window.print();
      return;
    }
    if (b.dataset.pv === 'img') {
      saveAsImages(mode, head, cols, lines).catch(reportError);
      return;
    }
    window.removeEventListener('resize', fit);
    pv.remove();
    document.documentElement.classList.remove('printing');
  });
}

// ---------- 재고 출력: 이미지로 저장 ----------
// 미리보기와 같은 표를 캔버스에 직접 그려 JPG로 만듦 (인터넷·외부 프로그램 없이)
// 아이폰·아이패드는 이미지 한 장의 크기에 한도가 있어서, 길면 여러 장으로 나눔
const IMG = {
  W: 1200, PAD: 40, HEAD: 76, TH: 50, ROW: 112, SEP: 46, PHOTO: 96,
  MAX_H: 12000, // 1200 × 12000 = 1440만 화소 (Safari 한도 약 1670만 화소 아래)
  FS: 19, FS_NOTE: 17, LH: 1.32,
};

function loadImg(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = url;
  });
}

// 글자를 칸 폭에 맞게 줄바꿈 (공백이 있으면 공백에서, 없으면 글자 단위)
function wrapText(ctx, text, maxW, maxLines) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width <= maxW || !line) {
        line += ch;
        continue;
      }
      const sp = line.lastIndexOf(' ');
      if (sp > 0) {
        out.push(line.slice(0, sp));
        line = line.slice(sp + 1) + ch;
      } else {
        out.push(line);
        line = ch;
      }
    }
    out.push(line);
  }
  if (out.length > maxLines) {
    const cut = out.slice(0, maxLines);
    let last = cut[maxLines - 1];
    while (last && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
    cut[maxLines - 1] = last + '…';
    return cut;
  }
  return out;
}

async function buildImages(mode, head, cols, lines) {
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const F = (size, bold) => `${bold ? '600 ' : ''}${size}px ${font}`;
  const tw = IMG.W - IMG.PAD * 2;
  const total = cols.reduce((n, [, w]) => n + w, 0);
  let x = IMG.PAD;
  const cx = cols.map(([k, w]) => {
    const c = { k, x, w: (tw * w) / total };
    x += c.w;
    return c;
  });

  // 줄 높이 미리 계산 (긴 상품명·특이사항은 줄바꿈해서 줄이 높아짐)
  const meas = document.createElement('canvas').getContext('2d');
  const items = lines.map((ln) => {
    if (ln.sep) return { ln, h: IMG.SEP };
    const wrapped = {};
    let maxLines = 1;
    for (const c of cx) {
      if (c.k === 'colPhoto') continue;
      const fs = c.k === 'note' ? IMG.FS_NOTE : IMG.FS;
      meas.font = F(fs);
      wrapped[c.k] = wrapText(meas, c.k === 'note' ? ln.v[c.k] : ln.v[c.k].replace(/\n/g, ' '), c.w - 16, 5);
      maxLines = Math.max(maxLines, wrapped[c.k].length);
    }
    return { ln, wrapped, h: Math.max(IMG.ROW, Math.ceil(maxLines * IMG.FS * IMG.LH) + 20) };
  });

  // 여러 장으로 나누기
  const top = IMG.PAD + IMG.HEAD + IMG.TH;
  const pages = [[]];
  let y = top;
  for (const it of items) {
    if (y + it.h + IMG.PAD > IMG.MAX_H && pages[pages.length - 1].length) {
      pages.push([]);
      y = top;
    }
    pages[pages.length - 1].push(it);
    y += it.h;
  }

  const photos = new Map();
  for (const ln of lines) if (ln.url && !photos.has(ln.url)) photos.set(ln.url, await loadImg(ln.url));

  const blobs = [];
  for (let pi = 0; pi < pages.length; pi++) {
    const rows = pages[pi];
    const H = top + rows.reduce((n, it) => n + it.h, 0) + IMG.PAD;
    const cv = document.createElement('canvas');
    cv.width = IMG.W;
    cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, IMG.W, H);
    g.textBaseline = 'middle';

    // 머리: 왼쪽 출력 날짜 · 가운데 제목 · 오른쪽 설명
    const hy = IMG.PAD + IMG.HEAD / 2;
    g.fillStyle = '#1C1C1E';
    g.font = F(34, true);
    g.textAlign = 'center';
    const title = pages.length > 1 ? `${head.title}（${pi + 1}/${pages.length}）` : head.title;
    g.fillText(title, IMG.W / 2, hy - 6);
    g.fillStyle = '#5F6670';
    g.font = F(16);
    g.textAlign = 'left';
    g.fillText(head.meta, IMG.PAD, hy + 6);
    g.textAlign = 'right';
    g.fillText(head.note, IMG.W - IMG.PAD, hy + 6);

    // 머리줄
    let ty = IMG.PAD + IMG.HEAD;
    g.fillStyle = '#E3F2FB';
    g.fillRect(IMG.PAD, ty, tw, IMG.TH);
    g.fillStyle = '#0070AD';
    g.font = F(18, true);
    g.textAlign = 'center';
    for (const c of cx) g.fillText(t(c.k), c.x + c.w / 2, ty + IMG.TH / 2);
    g.fillStyle = '#CDD3D9';
    g.fillRect(IMG.PAD, ty + IMG.TH - 1, tw, 1);
    ty += IMG.TH;

    for (const it of rows) {
      const { ln, h } = it;
      if (ln.sep) {
        g.fillStyle = '#F3F5F7';
        g.fillRect(IMG.PAD, ty, tw, h);
        g.textAlign = 'left';
        g.fillStyle = '#5F6670';
        g.font = F(18, true);
        g.fillText(ln.sep, IMG.PAD + 14, ty + h / 2);
        if (ln.note) {
          const lw = g.measureText(ln.sep).width;
          g.font = F(15);
          g.fillText(`（${ln.note}）`, IMG.PAD + 20 + lw, ty + h / 2);
        }
      } else {
        for (const c of cx) {
          if (c.k === 'colPhoto') {
            const im = photos.get(ln.url);
            if (!im) continue;
            const bw = c.w - 12;
            const bh = Math.min(IMG.PHOTO, h - 12);
            const s = Math.min(bw / im.naturalWidth, bh / im.naturalHeight);
            const w = im.naturalWidth * s;
            const hh = im.naturalHeight * s;
            g.drawImage(im, c.x + (c.w - w) / 2, ty + (h - hh) / 2, w, hh);
            continue;
          }
          const fs = c.k === 'note' ? IMG.FS_NOTE : IMG.FS;
          const lh = fs * IMG.LH;
          const ws = it.wrapped[c.k];
          g.font = F(fs);
          g.fillStyle = '#1C1C1E';
          const left = c.k === 'colName' || c.k === 'note';
          g.textAlign = left ? 'left' : 'center';
          const tx = left ? c.x + 8 : c.x + c.w / 2;
          let ly = ty + h / 2 - ((ws.length - 1) * lh) / 2;
          for (const s of ws) {
            g.fillText(s, tx, ly);
            ly += lh;
          }
        }
      }
      ty += h;
      g.fillStyle = '#E3E6EA';
      g.fillRect(IMG.PAD, ty - 1, tw, 1);
    }
    // 바깥 테두리
    g.strokeStyle = '#CDD3D9';
    g.lineWidth = 1.5;
    g.strokeRect(IMG.PAD + 0.75, IMG.PAD + IMG.HEAD + 0.75, tw - 1.5, ty - IMG.PAD - IMG.HEAD - 1.5);

    const blob = await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', 0.9));
    cv.width = 0; // 아이패드 메모리 해제
    cv.height = 0;
    blobs.push(blob);
  }
  const stamp = fileStamp(Date.now());
  return blobs.map((b, i) => new File([b], `souko-${mode}-${stamp}${blobs.length > 1 ? `-${i + 1}` : ''}.jpg`, { type: 'image/jpeg' }));
}

async function saveAsImages(mode, head, cols, lines) {
  const wait = busy(t('imgMaking'));
  let files;
  try {
    files = await buildImages(mode, head, cols, lines);
  } finally {
    wait.close();
  }
  const touch = navigator.maxTouchPoints > 1 && typeof navigator.canShare === 'function' && navigator.canShare({ files });
  const m = openModal(`
    <div class="dlg-title">${ICON.image}${t('imgReady')}</div>
    <div class="dlg-body">
      <div class="img-files">${files.map((f) => `<p class="filename">${ICON.image}<span>${esc(f.name)}</span></p>`).join('')}</div>
      <p class="hint">${files.length > 1 ? t('imgSplit', { n: files.length }) : t('imgCount', { n: 1 })} · ${fmtBytes(files.reduce((n, f) => n + f.size, 0))}</p>
      <p class="msg">${touch ? t('imgHintPad') : t('downloadHint')}</p>
    </div>
    <div class="dlg-foot"><button class="btn" data-x="c">${t('cancel')}</button><button class="btn primary" data-x="s">${ICON.download}${t('saveFile')}</button></div>`);
  m.dlg.querySelector('[data-x=c]').onclick = () => m.close();
  // 공유 창은 버튼을 누른 바로 그 처리 안에서 열어야 함
  m.dlg.querySelector('[data-x=s]').onclick = async () => {
    if (touch) {
      try {
        await navigator.share({ files });
        m.close();
        toast(t('imgSaved'));
      } catch (e) {
        if (e && e.name === 'AbortError') toast(t('imgCancelled'));
        else reportError(e);
      }
      return;
    }
    for (const f of files) {
      const url = URL.createObjectURL(f);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    m.close();
    toast(t('imgSaved'));
  };
}

// ---------- 실시간 반영 ----------
// 다른 기기에서 재고가 바뀌면 화면을 다시 그림. 입력 중인 칸·상품 추가 화면·말풍선은 건드리지 않음
let pendingRefresh = false;
const keepScroll = (sel, draw) => {
  const before = document.querySelector(sel);
  const top = before ? before.scrollTop : 0;
  draw();
  const after = document.querySelector(sel);
  if (after) after.scrollTop = top;
};
export function refreshStock() {
  if (state.screen !== 'stock' || !$('#left')) return;
  if (popoverOpen()) {
    pendingRefresh = true;
    return;
  }
  pendingRefresh = false;
  const b = $('#rightBody');
  if (b) {
    if (state.view === 'list') {
      const bar = b.querySelector('.filters');
      const sl = bar ? bar.scrollLeft : 0;
      keepScroll('#results', () => renderList(b));
      const nb = b.querySelector('.filters');
      if (nb) nb.scrollLeft = sl;
    } else if (state.form && state.form.mode === 'edit' && !product(state.form.id) && !state.form.saving) {
      toast(t('errGone'));
      releaseFormPhoto();
      state.form = null;
      state.view = 'list';
      renderRightHead();
      renderRightBody();
    }
  }
  if (state.leftTab === 'work') {
    const a = document.activeElement;
    if (a && a.classList.contains('qty') && a.closest('#lines')) {
      refreshWorkStatus();
    } else {
      keepScroll('#lines', renderWork);
      renderActions();
    }
  } else {
    keepScroll('#left .detail', renderDetail);
  }
  applyPane();
}
onPopoverClosed(() => { if (pendingRefresh) refreshStock(); });

// 화면 크기가 바뀌면 말풍선 닫기
window.addEventListener('resize', () => closePopover());
