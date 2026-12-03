// 재고 화면: 왼쪽 작업 리스트/상세, 오른쪽 타일·리스트·검색·상품 추가, 아래 버튼 줄
import {
  state, registerScreen, on, renderMain, renderTopbar, renderBanners, openModal, confirmDialog,
  openPopover, closePopover, toast, pickStaff, requireTanto, tanto, setTanto, saveWorklist, saveWorklistSoon,
  loadData, thumbUrl, go, copyText, reportError, typeLabel, deltaText,
} from './core.js';
import * as db from './db.js';
import { t } from './i18n.js';
import { $, esc, uid, yen, fmtDate, fmtTime, fmtDateTime, expiryStatus, normalize, toInt } from './util.js';
import { ICON } from './icons.js';
import { processPhoto } from './photo.js';

const MAX_QTY = 99999;
const product = (id) => state.products.find((p) => p.id === id) || null;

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
      if (!Number.isInteger(q) || q < 0) {
        res.push({ ln, p, before, err: 'qty' });
        ok = false;
        continue;
      }
      sim.set(p.id, q);
      res.push({ ln, p, before, after: q });
      adj++;
      continue;
    }
    if (!Number.isInteger(q) || q < 1) {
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
    <div class="utabs" role="tablist">
      <button class="utab ${tab === 'work' ? 'on' : ''}" role="tab" aria-selected="${tab === 'work'}" data-act="leftTab" data-tab="work">${t('work')}${n ? `<span class="count">${n}</span>` : ''}</button>
      <button class="utab ${tab === 'detail' ? 'on' : ''}" role="tab" aria-selected="${tab === 'detail'}" data-act="leftTab" data-tab="detail">${t('detail')}</button>
    </div>
    <div class="left-body" id="leftBody"></div>`;
  if (tab === 'work') renderWork();
  else renderDetail();
}
on('leftTab', (el) => {
  state.leftTab = el.dataset.tab;
  renderLeft();
});

function subText(r) {
  const type = t(r.ln.type === 'in' ? 'typeIn' : r.ln.type === 'out' ? 'typeOut' : 'typeAdjust');
  if (r.err === 'deleted') return `${type} · ${t('errDeleted')}`;
  if (r.err === 'qty') return `${type} · ${t(r.ln.type === 'adjust' ? 'errQtyAdj' : 'errQty')}`;
  if (r.err === 'over') return `${type} · ${t('errOver', { n: r.before })}`;
  return `${type} · ${t('warehouse')} ${r.before} → <b>${r.after}</b>`;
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
        <button class="step" data-act="lineStep" data-id="${ln.id}" data-d="-1" aria-label="-1" ${dis}>${ICON.minus}</button>
        <input class="qty" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${ln.qty ?? ''}" data-input="lineQty" data-change="lineQtyDone" data-id="${ln.id}" aria-label="${t('qty')}" ${dis}>
        <button class="step" data-act="lineStep" data-id="${ln.id}" data-d="1" aria-label="+1" ${dis}>${ICON.plus}</button>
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
    <div class="linkrow"><button class="link" data-act="openDrafts">${ICON.save}${t('draftsLink', { n: state.drafts.length })}</button></div>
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
  const min = ln.type === 'adjust' ? 0 : 1;
  ln.qty = Math.min(MAX_QTY, Math.max(min, (ln.qty ?? min) + Number(el.dataset.d)));
  el.parentElement.querySelector('.qty').value = ln.qty;
  saveWorklistSoon();
  refreshWorkStatus();
});
on('lineQty', (el) => {
  const ln = findLine(el.dataset.id);
  if (!ln) return;
  ln.qty = toInt(el.value, MAX_QTY);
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
  const url = thumbUrl(p.photoId);
  body.innerHTML = `
    <div class="detail">
      <button class="detail-photo" data-act="zoomPhoto" data-id="${p.id}" ${p.photoId ? '' : 'disabled'} aria-label="${t('zoom')}">
        ${url ? `<img src="${url}" alt="">` : `<span class="ph-empty">${ICON.image}<small>${t('noPhoto')}</small></span>`}
      </button>
      <h2 class="detail-name">${esc(p.name)}</h2>
      <div class="detail-qty ${p.qty === 0 ? 'zero' : ''}"><span>${t('warehouse')}</span><b>${p.qty}</b><span>${t('pieces')}</span></div>
      ${p.qty === 0 ? `<div class="nostock">${t('noStock')}</div>
        <button class="btn small zero-share" data-act="copyZero" data-id="${p.id}">${ICON.copy}${t('zeroShareBtn')}</button>` : ''}
      <dl class="kv">
        <dt>${t('price')}</dt><dd>${p.price != null ? yen(p.price) : '—'}</dd>
        <dt>${t('expiry')}</dt><dd class="${st && st.kind === 'expired' ? 'red' : ''}">${p.expiry ? fmtDate(p.expiry) : t('noExpiry')} ${badgeHtml(st, true)}</dd>
      </dl>
      <div class="kv-label">${t('note')}</div>
      <div class="note-box">${p.note ? esc(p.note) : '<span class="muted">—</span>'}</div>
      <div class="detail-btns">
        <button class="btn" data-act="addLine" data-id="${p.id}" data-type="in">${ICON.plus}${t('typeIn')}</button>
        <button class="btn" data-act="addLine" data-id="${p.id}" data-type="out" ${p.qty === 0 ? 'disabled' : ''}>${ICON.minus}${t('typeOutLong')}</button>
        <button class="btn wide" data-act="addLine" data-id="${p.id}" data-type="adjust">${ICON.pencil}${t('typeAdjust')}</button>
      </div>
      <div class="linkrow plain">
        <button class="link" data-act="editProduct" data-id="${p.id}">${ICON.pencil}${t('edit')}</button>
        <button class="link" data-act="productHistory" data-id="${p.id}">${ICON.history}${t('productHistory')}</button>
      </div>
      <div class="kv-label">${t('recent')}</div>
      <ul class="mini-hist" id="miniHist"><li class="muted">…</li></ul>
    </div>`;
  db.historyFor(p.id).then((list) => {
    const ul = $('#miniHist');
    if (!ul) return;
    list.sort((a, b) => b.at - a.at);
    ul.innerHTML = list.slice(0, 5).map((h) => `
      <li><span class="mh-date">${fmtDate(h.at)} ${fmtTime(h.at)}</span><span class="htype ${h.type}">${typeLabel(h.type)}</span><span class="mh-delta">${deltaText(h)}</span><span class="mh-staff">${esc(h.staffName)}</span></li>`).join('')
      || `<li class="muted">${t('noHistory')}</li>`;
  }).catch(reportError);
}
on('addLine', (el) => addLine(el.dataset.id, el.dataset.type));
on('editProduct', (el) => {
  releaseFormPhoto();
  state.form = { mode: 'edit', id: el.dataset.id };
  state.view = 'edit';
  renderRightHead();
  renderRightBody();
});
on('productHistory', (el) => {
  state.hist = { productId: el.dataset.id, type: '', period: 'all', limit: 200 };
  go('history');
});
on('zoomPhoto', async (el) => {
  const p = product(el.dataset.id);
  if (!p || !p.photoId) return;
  const rec = await db.getPhoto(p.photoId);
  if (!rec) return;
  const url = URL.createObjectURL(rec.full);
  const m = openModal(`<button class="zoom" data-x="z" aria-label="${t('close')}"><img src="${url}" alt="${esc(p.name)}"></button>`, {
    wide: true,
    onClose: () => URL.revokeObjectURL(url),
  });
  m.dlg.classList.add('zoom-dlg');
  m.dlg.querySelector('[data-x=z]').onclick = () => m.close();
});

export function badgeHtml(st, inline) {
  if (!st || st.kind === 'ok') return '';
  const cls = inline ? ' inline' : '';
  if (st.kind === 'expired') return `<span class="badge exp${cls}">${t('expired')}</span>`;
  return `<span class="badge soon${cls}">${st.days === 0 ? t('dueToday') : t('daysLeft', { n: st.days })}</span>`;
}

// ---------- 오른쪽: 보기 전환 탭 ----------
const VIEWS = [
  ['tile', 'tabTile', 'grid'],
  ['list', 'tabList', 'list'],
  ['search', 'tabSearch', 'search'],
  ['add', 'tabAdd', 'plus'],
];
function renderRightHead() {
  const h = $('#rightHead');
  if (!h) return;
  h.innerHTML = `<div class="seg" role="tablist">${VIEWS.map(([v, k, ic]) => `<button class="${state.view === v ? 'on' : ''}" role="tab" aria-selected="${state.view === v}" data-act="view" data-view="${v}">${ICON[ic]}<span>${t(k)}</span></button>`).join('')}</div>`;
}
on('view', (el) => {
  const v = el.dataset.view;
  if (v === state.view && v !== 'search') return;
  // 편집 중이던 것은 버리고, 새 상품 추가는 입력한 내용을 남겨 둔다 (다시 '商品追加'를 누르면 이어서)
  if (state.form && state.form.mode === 'edit') {
    releaseFormPhoto();
    state.form = null;
  }
  if (v === 'add' && !state.form) state.form = { mode: 'add' };
  state.view = v;
  renderRightHead();
  renderRightBody();
  if (v === 'search') {
    const q = $('#q');
    if (q) q.focus();
  }
});

let ro = null;
let lastGrid = '';
function renderRightBody() {
  const b = $('#rightBody');
  if (!b) return;
  if (ro) {
    ro.disconnect();
    ro = null;
  }
  closePopover();
  b.dataset.view = state.view;
  if (state.view === 'tile') renderTiles(b);
  else if (state.view === 'list') renderList(b);
  else if (state.view === 'search') renderSearch(b);
  else renderForm(b);
}

// ---------- 필터·정렬 ----------
const SORTS = [['name', 'sortName'], ['expiry', 'sortExpiry'], ['qty', 'sortQty'], ['updated', 'sortUpdated']];
function filtered() {
  let a = state.products.slice();
  if (state.filter === 'soon') a = a.filter((p) => { const s = expiryStatus(p.expiry); return s && s.kind !== 'ok'; });
  else if (state.filter === 'zero') a = a.filter((p) => p.qty === 0);
  if (state.view === 'search') {
    const q = normalize(state.query.trim());
    if (q) a = a.filter((p) => normalize(`${p.name} ${p.note || ''}`).includes(q));
  }
  const byName = (x, y) => x.name.localeCompare(y.name, 'ja');
  const exp = (x) => x.expiry || '9999-99-99';
  const cmp = {
    name: byName,
    expiry: (x, y) => (exp(x) < exp(y) ? -1 : exp(x) > exp(y) ? 1 : byName(x, y)),
    qty: (x, y) => x.qty - y.qty || byName(x, y),
    updated: (x, y) => y.updatedAt - x.updatedAt,
  }[state.sort] || byName;
  return a.sort(cmp);
}
function filtersHtml() {
  let soon = 0;
  let zero = 0;
  for (const p of state.products) {
    const s = expiryStatus(p.expiry);
    if (s && s.kind !== 'ok') soon++;
    if (p.qty === 0) zero++;
  }
  const f = state.filter;
  const chip = (k, label, n, cls = '') =>
    `<button class="chip ${cls} ${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-act="filter" data-f="${k}">${label}${n != null ? `<span class="n">${n}</span>` : ''}</button>`;
  return `<div class="filters">${chip('all', t('filterAll'))}${chip('soon', t('filterSoon'), soon, soon ? 'warn' : '')}${chip('zero', t('filterZero'), zero, zero ? 'danger' : '')}</div>`;
}
on('filter', (el) => {
  state.filter = el.dataset.f;
  state.tilePage = 0;
  renderRightBody();
});

// ---------- 타일 ----------
function tileHtml(p) {
  const st = expiryStatus(p.expiry);
  const url = thumbUrl(p.photoId);
  return `
    <button class="tile ${p.qty === 0 ? 'zero' : ''} ${url ? 'has-photo' : 'no-photo'}" data-act="tile" data-id="${p.id}">
      ${url ? `<span class="tile-photo"><img src="${url}" alt="" draggable="false"></span>` : ''}
      ${badgeHtml(st)}
      <span class="tile-name"><span class="clamp">${esc(p.name)}</span></span>
      <span class="tile-qty">${t('warehouse')} <b>${p.qty}</b></span>
      ${p.note ? `<span class="tile-note" title="${esc(t('note'))}">${ICON.note}</span>` : ''}
    </button>`;
}

function emptyOverlay(count) {
  if (!state.products.length) {
    return `<div class="empty-over"><p>${t('noProducts')}</p><button class="btn primary" data-act="view" data-view="add">${ICON.plus}${t('tabAdd')}</button></div>`;
  }
  if (!count) return `<div class="empty-over"><p>${t('noMatch')}</p></div>`;
  return '';
}

function renderTiles(b) {
  const items = filtered();
  b.innerHTML = `${filtersHtml()}
    <div class="tiles-wrap"><div class="pager" id="pager"></div>${emptyOverlay(items.length)}</div>
    <div class="hscroll" id="hscroll"><div class="hthumb"></div></div>`;
  lastGrid = '';
  const pager = $('#pager');
  const update = bindScrollbar(pager, $('#hscroll'));
  ro = new ResizeObserver(() => layoutTiles(update));
  ro.observe(pager);
  layoutTiles(update);
}

// POS처럼 한 화면(페이지)씩 가로로 넘김. 칸 수는 화면 크기에 맞춰 계산
function layoutTiles(update) {
  const pager = $('#pager');
  if (!pager) return;
  const w = pager.clientWidth;
  const h = pager.clientHeight;
  if (!w || !h) return;
  const gap = 10;
  const cols = Math.max(2, Math.floor((w - 4 + gap) / (136 + gap)));
  const rows = Math.max(1, Math.floor((h - 8 + gap) / (122 + gap)));
  const items = filtered();
  const key = `${cols}x${rows}:${items.map((p) => p.id).join(',')}`;
  if (key === lastGrid) {
    update();
    return;
  }
  lastGrid = key;
  const per = cols * rows;
  const pages = Math.max(1, Math.ceil(items.length / per));
  let html = '';
  for (let pi = 0; pi < pages; pi++) {
    html += `<div class="page" style="grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${rows},minmax(0,1fr))">`;
    for (let i = 0; i < per; i++) {
      const p = items[pi * per + i];
      html += p ? tileHtml(p) : '<div class="tile empty" aria-hidden="true"></div>';
    }
    html += '</div>';
  }
  pager.innerHTML = html;
  state.tilePage = Math.min(state.tilePage, pages - 1);
  pager.scrollLeft = state.tilePage * pager.clientWidth;
  update();
}

function bindScrollbar(pager, track) {
  const thumb = track.firstElementChild;
  const update = () => {
    const sw = pager.scrollWidth;
    const cw = pager.clientWidth;
    const tw = track.clientWidth;
    const thw = Math.max(48, tw * Math.min(1, cw / Math.max(1, sw)));
    const max = sw - cw;
    const x = max > 0 ? (pager.scrollLeft / max) * (tw - thw) : 0;
    thumb.style.width = `${thw}px`;
    thumb.style.transform = `translateX(${x}px)`;
  };
  pager.addEventListener('scroll', () => {
    update();
    state.tilePage = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
  }, { passive: true });
  let drag = null;
  thumb.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, s: pager.scrollLeft };
    thumb.setPointerCapture(e.pointerId);
    pager.classList.add('dragging');
    e.stopPropagation();
  });
  thumb.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const room = Math.max(1, track.clientWidth - thumb.offsetWidth);
    pager.scrollLeft = drag.s + (e.clientX - drag.x) * ((pager.scrollWidth - pager.clientWidth) / room);
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    pager.classList.remove('dragging');
    const page = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
    pager.scrollTo({ left: page * pager.clientWidth, behavior: 'smooth' });
  };
  thumb.addEventListener('pointerup', end);
  thumb.addEventListener('pointercancel', end);
  track.addEventListener('pointerdown', (e) => {
    if (e.target !== track) return;
    const r = thumb.getBoundingClientRect();
    pager.scrollBy({ left: (e.clientX < r.left ? -1 : 1) * pager.clientWidth, behavior: 'smooth' });
  });
  return update;
}

// 타일·줄을 누르면 말풍선
on('tile', (el) => {
  const p = product(el.dataset.id);
  if (!p) return;
  el.classList.add('picked');
  openPopover(el, [
    { label: t('typeIn'), onClick: () => addLine(p.id, 'in') },
    { label: t('typeOutLong'), disabled: p.qty === 0, sub: p.qty === 0 ? t('noStock') : '', onClick: () => addLine(p.id, 'out') },
    { label: t('typeAdjust'), onClick: () => addLine(p.id, 'adjust') },
    { label: t('detail'), onClick: () => { state.detailId = p.id; state.leftTab = 'detail'; renderLeft(); } },
  ], () => el.classList.remove('picked'));
});

// ---------- 리스트 / 검색 ----------
function rowHtml(p) {
  const st = expiryStatus(p.expiry);
  const url = thumbUrl(p.photoId);
  return `
    <button class="lrow ${p.qty === 0 ? 'zero' : ''}" data-act="tile" data-id="${p.id}">
      <span class="lrow-photo">${url ? `<img src="${url}" alt="" loading="lazy">` : ICON.image}</span>
      <span class="lrow-main"><span class="lrow-name">${esc(p.name)}</span>${p.note ? `<span class="lrow-note">${ICON.note}<span>${esc(p.note)}</span></span>` : ''}</span>
      <span class="lrow-price">${p.price != null ? yen(p.price) : '—'}</span>
      <span class="lrow-exp ${st && st.kind === 'expired' ? 'red' : ''}">${p.expiry ? fmtDate(p.expiry) : t('noExpiry')}${badgeHtml(st, true)}</span>
      <span class="lrow-qty">${t('warehouse')} <b>${p.qty}</b></span>
    </button>`;
}
function renderList(b) {
  const items = filtered();
  b.innerHTML = `${filtersHtml()}<div class="rows">${items.map(rowHtml).join('') || `<div class="empty-note"><p>${state.products.length ? t('noMatch') : t('noProducts')}</p></div>`}</div>`;
}
function renderSearch(b) {
  b.innerHTML = `
    <div class="searchbar">
      <span class="search-ic">${ICON.search}</span>
      <input class="input search" type="search" id="q" value="${esc(state.query)}" placeholder="${t('searchPh')}" data-input="query" enterkeyhint="search" autocomplete="off">
      <select class="select" data-change="sort" aria-label="${t('sort')}">${SORTS.map(([k, l]) => `<option value="${k}" ${state.sort === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select>
    </div>
    ${filtersHtml()}
    <div class="rows" id="results"></div>`;
  renderResults();
}
function renderResults() {
  const r = $('#results');
  if (!r) return;
  const items = filtered();
  r.innerHTML = items.map(rowHtml).join('') || `<div class="empty-note"><p>${state.products.length ? t('noMatch') : t('noProducts')}</p></div>`;
}
on('query', (el) => {
  state.query = el.value;
  renderResults();
});
on('sort', (el) => {
  state.sort = el.value;
  renderRightBody();
});

// ---------- 상품 추가 / 편집 ----------
function releaseFormPhoto() {
  const f = state.form;
  if (f && f.photo && f.photo.url) URL.revokeObjectURL(f.photo.url);
}
function renderForm(b) {
  const f = state.form || (state.form = { mode: 'add' });
  const p = f.mode === 'edit' ? product(f.id) : null;
  if (f.mode === 'edit' && !p) {
    state.form = null;
    state.view = 'tile';
    renderRightHead();
    renderRightBody();
    return;
  }
  const v = p
    ? { name: p.name, price: p.price ?? '', expiry: p.expiry ?? '', note: p.note || '', qty: '0' }
    : { name: '', price: '', expiry: '', note: '', qty: '0' };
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
          <div class="field"><span>${t('expiry')}</span>
            <div class="inline-row"><input class="input" type="date" name="expiry" value="${esc(v.expiry)}" aria-label="${t('expiry')}"><button type="button" class="link" data-act="clearExpiry">${t('clear')}</button></div>
            <small class="hint">${t('expiryHint')}</small></div>
          <label class="field"><span>${t('note')}</span>
            <textarea class="input" name="note" rows="3" maxlength="500" placeholder="${t('notePh')}">${esc(v.note)}</textarea></label>
          ${f.mode === 'add'
            ? `<div class="field"><span>${t('initialQty')}</span>
                <div class="inline-row"><button type="button" class="step" data-act="formStep" data-d="-1" aria-label="-1">${ICON.minus}</button><input class="qty" name="qty" inputmode="numeric" pattern="[0-9]*" value="${esc(v.qty)}" aria-label="${t('initialQty')}"><button type="button" class="step" data-act="formStep" data-d="1" aria-label="+1">${ICON.plus}</button></div>
                <small class="hint">${t('initialQtyHint')}</small></div>`
            : `<p class="hint box">${ICON.info}${t('qtyNote')}</p>`}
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
function captureForm() {
  const form = document.getElementById('pform');
  if (!form || !state.form) return;
  const g = (n) => {
    const el = form.elements.namedItem(n);
    return el ? el.value : '';
  };
  state.form.values = { name: g('name'), price: g('price'), expiry: g('expiry'), note: g('note'), qty: g('qty') || '0' };
}
for (const type of ['input', 'change']) {
  document.addEventListener(type, (e) => {
    if (e.target instanceof Element && e.target.closest('#pform')) captureForm();
  });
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
    else if (f.photo === undefined && f.mode === 'edit') url = thumbUrl(product(f.id)?.photoId);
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
on('clearExpiry', () => {
  const i = document.querySelector('#pform [name=expiry]');
  if (i) i.value = '';
  captureForm();
});
on('formStep', (el) => {
  const i = document.querySelector('#pform [name=qty]');
  i.value = Math.min(MAX_QTY, Math.max(0, (toInt(i.value) || 0) + Number(el.dataset.d)));
  captureForm();
});
on('cancelForm', () => {
  const f = state.form;
  releaseFormPhoto();
  state.form = null;
  state.view = 'tile';
  if (f && f.mode === 'edit') {
    state.detailId = f.id;
    state.leftTab = 'detail';
    renderLeft();
  }
  renderRightHead();
  renderRightBody();
});

on('saveProduct', async (form) => {
  const f = state.form;
  if (!f || f.processing) return;
  const fd = new FormData(form);
  const name = String(fd.get('name') || '').trim();
  $('#nameErr').hidden = !!name;
  if (!name) {
    form.elements.namedItem('name').focus();
    return;
  }
  let expiry = String(fd.get('expiry') || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) expiry = null;
  const fields = { name, price: toInt(fd.get('price')), expiry, note: String(fd.get('note') || '').trim() };
  const photo = f.photo === undefined ? undefined : f.photo ? { full: f.photo.full, thumb: f.photo.thumb } : null;
  const btn = $('#formSave');
  let id;
  if (f.mode === 'add') {
    const staff = await requireTanto();
    if (!staff) return;
    btn.disabled = true;
    try {
      const p = await db.createProduct(fields, photo || null, staff, toInt(fd.get('qty'), MAX_QTY) || 0);
      id = p.id;
    } catch (e) {
      btn.disabled = false;
      throw e;
    }
    toast(t('registered'));
  } else {
    btn.disabled = true;
    try {
      await db.updateProduct(f.id, fields, photo);
    } catch (e) {
      btn.disabled = false;
      throw e;
    }
    id = f.id;
    state.worklist.forEach((l) => { if (l.productId === id) l.name = name; });
    await saveWorklist();
    toast(t('saved'));
  }
  releaseFormPhoto();
  await loadData();
  state.form = null;
  state.view = 'tile';
  state.detailId = id;
  state.leftTab = 'detail';
  renderMain();
  renderBanners();
});

on('deleteProduct', async (el) => {
  const p = product(el.dataset.id);
  if (!p) return;
  const staff = await requireTanto();
  if (!staff) return;
  const ok = await confirmDialog({
    title: t('deleteProduct'),
    html: `<p class="msg">${esc(t('confirmDelete', { name: p.name }))}</p><p class="hint">${esc(t('tantoLabel', { name: staff.name }))}</p>`,
    ok: t('remove'),
    okClass: 'danger',
  });
  if (!ok) return;
  await db.deleteProduct(p.id, staff);
  const n = state.worklist.length;
  state.worklist = state.worklist.filter((l) => l.productId !== p.id);
  if (state.worklist.length !== n) await saveWorklist();
  releaseFormPhoto();
  state.form = null;
  state.view = 'tile';
  state.detailId = null;
  await loadData();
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
  a.innerHTML = `
    <button class="btn danger" data-act="clearWork" ${d}>${t('cancelAll')}</button>
    <button class="btn hold" data-act="holdWork" ${d}>${t('hold')}</button>
    <span class="spacer"></span>
    <button class="btn primary commit" data-act="commitWork" ${d}>${t('commit')}</button>`;
}

on('clearWork', async () => {
  if (!state.worklist.length) return;
  const ok = await confirmDialog({ message: t('confirmClear'), ok: t('doClear'), okClass: 'danger' });
  if (!ok) return;
  state.worklist = [];
  await saveWorklist();
  renderLeft();
  renderActions();
});

on('holdWork', async () => {
  if (!state.worklist.length) return;
  const d = { id: uid('d'), savedAt: Date.now(), staffName: tanto()?.name ?? null, lines: state.worklist };
  await db.putDraft(d);
  state.drafts.unshift(d);
  state.worklist = [];
  await saveWorklist();
  renderLeft();
  renderActions();
  toast(t('held'));
});

function draftPts(d) {
  return d.lines.filter((l) => l.type !== 'adjust').reduce((s, l) => s + (l.qty || 0), 0);
}
function openDrafts() {
  const ds = state.drafts;
  const body = ds.length
    ? `<ul class="draft-list">${ds.map((d) => {
      const names = d.lines.slice(0, 3).map((l) => esc(product(l.productId)?.name || l.name || '—')).join('、')
        + (d.lines.length > 3 ? ` ${t('andMore', { n: d.lines.length - 3 })}` : '');
      return `<li class="draft">
          <div class="draft-main"><div class="draft-head">${fmtDateTime(d.savedAt)}${d.staffName ? ` · ${esc(d.staffName)}` : ''}</div>
          <div class="hint">${t('draftInfo', { n: d.lines.length, p: draftPts(d) })}</div><div class="draft-names">${names}</div></div>
          <button class="btn small" data-x="open" data-id="${d.id}">${t('open')}</button>
          <button class="btn small danger" data-x="del" data-id="${d.id}">${t('remove')}</button>
        </li>`;
    }).join('')}</ul>${state.worklist.length ? `<p class="hint">${t('openSwapHint')}</p>` : ''}`
    : `<p class="msg">${t('noDrafts')}</p>`;
  const m = openModal(
    `<div class="dlg-title">${t('draftsTitle')}</div><div class="dlg-body">${body}</div><div class="dlg-foot"><button class="btn" data-x="close">${t('close')}</button></div>`,
    { wide: true },
  );
  m.dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    if (b.dataset.x === 'close') {
      m.close();
      return;
    }
    const d = state.drafts.find((z) => z.id === b.dataset.id);
    if (!d) return;
    try {
      if (b.dataset.x === 'del') {
        const ok = await confirmDialog({ message: t('confirmDraftDel'), ok: t('remove'), okClass: 'danger' });
        if (!ok) return;
        await db.deleteDraft(d.id);
        state.drafts = state.drafts.filter((z) => z.id !== d.id);
        m.close();
        renderLeft();
        openDrafts();
        return;
      }
      if (state.worklist.length) {
        const cur = { id: uid('d'), savedAt: Date.now(), staffName: tanto()?.name ?? null, lines: state.worklist };
        await db.putDraft(cur);
        state.drafts.unshift(cur);
        toast(t('swappedDraft'));
      }
      await db.deleteDraft(d.id);
      state.drafts = state.drafts.filter((z) => z.id !== d.id);
      state.worklist = d.lines;
      await saveWorklist();
      state.leftTab = 'work';
      m.close();
      renderLeft();
      renderActions();
    } catch (err) {
      reportError(err);
    }
  });
}
on('openDrafts', openDrafts);

// 確定: 담당자 확인 → 한꺼번에 반영 → 출고분 공유 문구
on('commitWork', async () => {
  if (!state.worklist.length) return;
  const ev = evaluate();
  if (!ev.ok) {
    state.leftTab = 'work';
    renderLeft();
    toast(t('fixRed'));
    return;
  }
  let staff = await requireTanto();
  if (!staff) return;
  const ans = await confirmCommit(ev, staff);
  if (!ans) return;
  staff = ans.staff;
  let results;
  try {
    results = await db.applyWorklist(state.worklist, staff);
  } catch (e) {
    await loadData();
    renderMain();
    if (e && e.code) toast(t('fixRed'));
    else reportError(e);
    return;
  }
  const at = Date.now();
  state.worklist = [];
  await saveWorklist();
  await loadData();
  renderMain();
  renderBanners();
  showResult(results, staff, at);
});

function confirmCommit(ev, staff) {
  return new Promise((resolve) => {
    let cur = staff;
    const rows = ev.res.map((r) => `
      <li class="sum-row"><span class="htype ${r.ln.type}">${typeLabel(r.ln.type)}</span><span class="sum-name">${esc(r.p.name)}</span>
      <span class="sum-qty">${r.ln.type === 'adjust' ? '' : r.ln.qty}</span><span class="sum-ba">${r.before} → <b>${r.after}</b></span></li>`).join('');
    const m = openModal(`
      <div class="dlg-title">${t('confirmTitle')}</div>
      <div class="dlg-body">
        <div class="tanto-box"><span>${t('tanto')}</span><b id="ctName">${esc(cur.name)}</b><span class="spacer"></span><button class="link" data-x="chg">${t('changeTanto')}</button></div>
        <ul class="sum-list">${rows}</ul>
        <div class="sum-total"><span>${t('total')}</span><span><b>${ev.pts}</b> ${t('pts')}</span></div>
      </div>
      <div class="dlg-foot"><button class="btn" data-x="back">${t('back')}</button><button class="btn primary" data-x="ok">${t('doCommit')}</button></div>`,
    { wide: true, onClose: (v) => resolve(v || null) });
    m.dlg.querySelector('[data-x=back]').onclick = () => m.close(null);
    m.dlg.querySelector('[data-x=ok]').onclick = () => m.close({ staff: cur });
    m.dlg.querySelector('[data-x=chg]').onclick = async () => {
      const s = await pickStaff();
      if (!s || s === 'clear') return;
      cur = s;
      setTanto(s.id);
      renderTopbar();
      m.dlg.querySelector('#ctName').textContent = s.name;
    };
  });
}

// 그룹 채팅용 문구 (화면 언어와 상관없이 일본어)
function shareText(results, staff, at) {
  const outs = new Map();
  const finalAfter = new Map();
  for (const r of results) {
    finalAfter.set(r.productId, r.after);
    if (r.type !== 'out') continue;
    const o = outs.get(r.productId) || { name: r.name, qty: 0 };
    o.qty += r.qty;
    outs.set(r.productId, o);
  }
  if (!outs.size) return null;
  const who = `${staff.name} ${fmtTime(at)}`;
  const list = [...outs.entries()];
  if (list.length === 1) {
    const [pid, o] = list[0];
    const after = finalAfter.get(pid);
    return after === 0
      ? `【倉庫在庫】${o.name} の倉庫分を全て店内へ移しました（${who}）`
      : `【倉庫在庫】${o.name} を${o.qty}個店内へ移しました（倉庫残り${after}個／${who}）`;
  }
  return [
    `【倉庫在庫】店内へ移しました（${who}）`,
    ...list.map(([pid, o]) => {
      const after = finalAfter.get(pid);
      return after === 0 ? `・${o.name} 全て（倉庫在庫なし）` : `・${o.name} ${o.qty}個（倉庫残り${after}個）`;
    }),
  ].join('\n');
}

function showResult(results, staff, at) {
  const text = shareText(results, staff, at);
  const finalAfter = new Map();
  results.forEach((r) => finalAfter.set(r.productId, r));
  const zeros = [...finalAfter.values()].filter((r) => r.after === 0).map((r) => r.name);
  shareModal(`<div class="dlg-title ok">${ICON.check}${t('committed')}</div>`, zeros, text, results.length);
}

// 재고 0 상품: 그룹 채팅용 문장 (마지막으로 0이 된 기록의 담당자·시각)
on('copyZero', async (el) => {
  const p = product(el.dataset.id);
  if (!p) return;
  const hist = (await db.historyFor(p.id)).filter((h) => h.after === 0).sort((a, b) => b.at - a.at);
  const last = hist[0];
  const name = last ? last.staffName : (tanto() ? tanto().name : '');
  const at = last ? last.at : Date.now();
  const who = name ? `${name} ${fmtTime(at)}` : fmtTime(at);
  const text = `【倉庫在庫】${p.name} の倉庫分を全て店内へ移しました（${who}）`;
  shareModal(`<div class="dlg-title">${ICON.copy}${t('shareFor')}</div>`, [p.name], text, 0, false);
});

function shareModal(titleHtml, zeros, text, count, showLabel = true) {
  const m = openModal(`
    ${titleHtml}
    <div class="dlg-body">
      ${zeros.map((n) => `<div class="nostock big"><b>${esc(n)}</b><span>${t('noStock')}</span></div>`).join('')}
      ${text
        ? `${showLabel ? `<div class="kv-label">${t('shareFor')}</div>` : ''}<pre class="share-text" id="shareText">${esc(text)}</pre>`
        : `<p class="msg">${t('committedMsg', { n: count })}</p>`}
    </div>
    <div class="dlg-foot">${text ? `<button class="btn primary" data-x="copy">${ICON.copy}${t('copy')}</button>` : ''}<button class="btn" data-x="close">${t('close')}</button></div>`,
  { wide: !!text });
  m.dlg.querySelector('[data-x=close]').onclick = () => m.close();
  const cp = m.dlg.querySelector('[data-x=copy]');
  if (cp) {
    cp.onclick = async () => {
      const ok = await copyText(text);
      cp.innerHTML = ok ? `${ICON.check}${t('copied')}` : t('copyFail');
      if (!ok) {
        const pre = $('#shareText');
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    };
  }
}

// 화면 크기가 바뀌면 말풍선 닫기
window.addEventListener('resize', () => closePopover());
