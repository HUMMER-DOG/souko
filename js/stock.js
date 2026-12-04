// 재고 화면: 왼쪽 작업 리스트/상세, 오른쪽 리스트·검색·상품 추가, 아래 버튼 줄
import {
  state, registerScreen, on, renderMain, renderTopbar, renderBanners, openModal, confirmDialog,
  openPopover, closePopover, toast, pickStaff, requireTanto, tanto, setTanto, saveWorklist, saveWorklistSoon,
  loadData, thumbUrl, go, copyText, reportError, typeLabel, deltaText,
  UNITS, UNIT_CHOICES, unitOf, unitLabel, unitJa, uSmall,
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

// 「入庫（倉庫へ）」를 두 줄로 나눌 때 괄호 앞에서만 나뉘도록
const nwParen = (s) => esc(s).replace(/^(.*?)([（(].*)$/, '$1<span class="nw">$2</span>');

// 가격·소비기한이 둘 다 비어 있으면 소모품(화장지·일회용 컵 등)으로 표시
const isSupply = (p) => p.price == null && !p.expiry;
const expText = (p) => (p.expiry ? fmtDate(p.expiry) : isSupply(p) ? `<span class="supply">${t('supply')}</span>` : t('noExpiry'));

// 박스 번호 표시 (없으면 빈 문자열)
export function boxChip(p) {
  const b = p && p.box ? String(p.box).trim() : '';
  return b ? `<span class="boxno" title="${t('boxNo')} ${esc(b)}">${ICON.box}${esc(b)}</span>` : '';
}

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
      <div class="line-name">${esc(name)}${boxChip(p)}</div>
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
      <div class="detail-qty ${p.qty === 0 ? 'zero' : ''}"><span>${t('warehouse')}</span><b>${p.qty}</b><span>${unitLabel(unitOf(p))}</span></div>
      ${p.qty === 0 ? `<div class="nostock">${t('noStock')}</div>` : ''}
      <dl class="kv">
        <dt>${t('boxNo')}</dt><dd>${p.box ? boxChip(p) : '—'}</dd>
        <dt>${t('price')}</dt><dd>${p.price != null ? yen(p.price) : '—'}</dd>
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
      <ul class="mini-hist" id="miniHist"><li class="muted">…</li></ul>
    </div>`;
  db.historyFor(p.id).then((list) => {
    const ul = $('#miniHist');
    if (!ul) return;
    list.sort((a, b) => b.at - a.at);
    ul.innerHTML = list.slice(0, 5).map((h) => `
      <li><span class="mh-date">${fmtDate(h.at)} ${fmtTime(h.at)}</span><span class="htype ${h.type}">${typeLabel(h.type)}</span><span class="mh-delta">${deltaText(h)}${uSmall(h.unit)}</span><span class="mh-staff">${esc(h.staffName)}</span></li>`).join('')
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
  // 사진을 누르거나 「閉じる」를 누르면 닫힘
  const m = openModal(`<div class="zoom"><button type="button" class="zoom-img" data-x="z" aria-label="${t('close')}"><img src="${url}" alt="${esc(p.name)}"></button>
    <div class="zoom-cap"><b>${esc(p.name)}${boxChip(p)}</b><button type="button" class="btn small zoom-close" data-x="z">${ICON.x}${t('close')}</button></div></div>`, {
    wide: true,
    onClose: () => URL.revokeObjectURL(url),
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

function renderRightBody() {
  const b = $('#rightBody');
  if (!b) return;
  closePopover();
  b.dataset.view = state.view;
  // 아이폰 크기에서는 상품 추가·편집 중에 작업 리스트를 숨겨 입력 칸을 넓게 씀 (CSS)
  $('.stock')?.classList.toggle('form-mode', state.view === 'add' || state.view === 'edit');
  if (state.view === 'search') renderSearch(b);
  else if (state.view === 'add' || state.view === 'edit') renderForm(b);
  else renderList(b);
}

// ---------- 필터·정렬 ----------
const SORTS = [['name', 'sortName'], ['box', 'sortBox'], ['expiry', 'sortExpiry'], ['qty', 'sortQty'], ['updated', 'sortUpdated']];
function filtered() {
  let a = state.products.slice();
  if (state.filter === 'soon') a = a.filter(isSoon);
  else if (state.filter === 'zero') a = a.filter((p) => p.qty === 0);
  else if (state.filter === 'in') a = a.filter((p) => p.qty > 0);
  else if (state.filter === 'supply') a = a.filter(isSupply);
  if (state.view === 'search') {
    const q = normalize(state.query.trim());
    if (q) a = a.filter((p) => normalize(`${p.name} ${p.note || ''} ${p.box || ''}`).includes(q));
  }
  const byName = (x, y) => x.name.localeCompare(y.name, 'ja');
  const exp = (x) => x.expiry || '9999-99-99';
  const cmp = {
    name: byName,
    expiry: (x, y) => (exp(x) < exp(y) ? -1 : exp(x) > exp(y) ? 1 : byName(x, y)),
    qty: (x, y) => x.qty - y.qty || byName(x, y),
    updated: (x, y) => y.updatedAt - x.updatedAt,
    // 박스 번호: 숫자는 숫자 크기대로(2 < 10), 번호 없는 상품은 맨 뒤
    box: (x, y) => (!x.box - !y.box) || String(x.box || '').localeCompare(String(y.box || ''), 'ja', { numeric: true }) || byName(x, y),
  }[state.sort] || byName;
  return a.sort(cmp);
}
// 기한 지남 또는 3개월 미만 남음
const isSoon = (p) => { const s = expiryStatus(p.expiry); return !!s && s.kind !== 'ok'; };
function filtersHtml() {
  const ps = state.products;
  const n = {
    in: ps.filter((p) => p.qty > 0).length,
    zero: ps.filter((p) => p.qty === 0).length,
    soon: ps.filter(isSoon).length,
    supply: ps.filter(isSupply).length,
  };
  const f = state.filter;
  const chip = (k, label, c, cls = '') =>
    `<button class="chip ${cls} ${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-act="filter" data-f="${k}">${label}${c != null ? `<span class="n">${c}</span>` : ''}</button>`;
  const note = f === 'soon' ? t('soonNote') : f === 'supply' ? t('supplyNote') : '';
  return `<div class="filters">${chip('all', t('filterAll'))}${chip('in', t('filterIn'), n.in)}${chip('zero', t('filterZero'), n.zero, n.zero ? 'danger' : '')}${chip('soon', t('filterSoon'), n.soon, n.soon ? 'warn' : '')}${chip('supply', t('filterSupply'), n.supply)}</div>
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
    { label: t('detail'), onClick: () => { state.detailId = p.id; state.leftTab = 'detail'; renderLeft(); } },
  ], () => el.classList.remove('picked'));
});

// ---------- 리스트 / 검색 ----------
function rowHtml(p) {
  const st = expiryStatus(p.expiry);
  const url = thumbUrl(p.photoId);
  return `
    <div class="lrow ${p.qty === 0 ? 'zero' : ''}" role="button" tabindex="0" data-act="pickProduct" data-id="${p.id}">
      ${url
        ? `<button type="button" class="lrow-photo zoomable" data-act="zoomPhoto" data-id="${p.id}" aria-label="${t('zoom')}"><img src="${url}" alt="" loading="lazy"><span class="zoom-ic">${ICON.search}</span></button>`
        : `<span class="lrow-photo">${ICON.image}</span>`}
      <span class="lrow-main"><span class="lrow-name">${esc(p.name)}${boxChip(p)}</span>${p.note ? `<span class="lrow-note">${ICON.note}<span>${esc(p.note)}</span></span>` : ''}</span>
      <span class="lrow-price">${p.price != null ? yen(p.price) : isSupply(p) ? '' : '—'}</span>
      <span class="lrow-exp ${st && st.kind === 'expired' ? 'red' : ''}">${expText(p)}${badgeHtml(st, true)}</span>
      <span class="lrow-qty">${t('warehouse')} <b>${p.qty}</b>${uSmall(unitOf(p))}</span>
    </div>`;
}
function emptyRows() {
  const byFilter = { soon: 'emptySoon', in: 'emptyIn', zero: 'emptyZero', supply: 'emptySupply' }[state.filter];
  const searching = state.view === 'search' && state.query.trim();
  return state.products.length
    ? `<div class="empty-note"><p>${t(byFilter && !searching ? byFilter : 'noMatch')}</p></div>`
    : `<div class="empty-note"><p>${t('noProducts')}</p><button class="btn primary" data-act="view" data-view="add">${ICON.plus}${t('tabAdd')}</button></div>`;
}
function renderList(b) {
  const items = filtered();
  b.innerHTML = `${filtersHtml()}<div class="rows">${items.map(rowHtml).join('') || emptyRows()}</div>`;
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
  showActiveChip(b);
}
function renderResults() {
  const r = $('#results');
  if (!r) return;
  const items = filtered();
  r.innerHTML = items.map(rowHtml).join('') || emptyRows();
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
    state.view = 'list';
    renderRightHead();
    renderRightBody();
    return;
  }
  const v = p
    ? { name: p.name, box: p.box || '', price: p.price ?? '', expiry: p.expiry ?? '', note: p.note || '', qty: '0', unit: unitOf(p) }
    : { name: '', box: '', price: '', expiry: '', note: '', qty: '0', unit: 'box' }; // 새 상품의 기본 단위는 箱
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
          <label class="field"><span>${t('boxNo')}</span>
            <input class="input boxno-input" name="box" value="${esc(v.box)}" maxlength="20" placeholder="${t('boxNoPh')}" enterkeyhint="next">
            <small class="hint">${t('boxNoHint')}</small></label>
          <label class="field"><span>${t('priceYen')}</span>
            <input class="input" name="price" inputmode="numeric" pattern="[0-9]*" value="${esc(v.price)}" maxlength="9"></label>
          <div class="field"><span>${t('expiry')}</span>
            <div class="inline-row"><input class="input" type="date" name="expiry" value="${esc(v.expiry)}" aria-label="${t('expiry')}"><button type="button" class="link" data-act="clearExpiry">${t('clear')}</button></div>
            <small class="hint expiry-info" id="expiryInfo">${expiryInfoHtml(v.expiry)}</small></div>
          <label class="field"><span>${t('note')}</span>
            <textarea class="input" name="note" rows="3" maxlength="500" placeholder="${t('notePh')}">${esc(v.note)}</textarea></label>
          <div class="field"><span>${t('unit')}</span>
            <div class="unit-seg" role="radiogroup" aria-label="${t('unit')}">${(UNIT_CHOICES.includes(v.unit) ? UNIT_CHOICES : [...UNIT_CHOICES, v.unit]).map((u) => `<label class="unit-opt"><input type="radio" name="unit" value="${u}" ${v.unit === u ? 'checked' : ''}><span>${unitLabel(u)}</span></label>`).join('')}</div>
            <small class="hint">${t(f.mode === 'edit' ? 'unitChangeHint' : 'unitHint')}</small></div>
          ${f.mode === 'add'
            ? `<div class="field"><span>${t('initialQty')}</span>
                <div class="inline-row"><button type="button" class="step" data-act="formStep" data-d="-1" aria-label="-1">${ICON.minus}</button><input class="qty" name="qty" inputmode="numeric" pattern="[0-9]*" value="${esc(v.qty)}" aria-label="${t('initialQty')}"><button type="button" class="step" data-act="formStep" data-d="1" aria-label="+1">${ICON.plus}</button><span class="qty-unit" id="qtyUnit">${unitLabel(v.unit)}</span></div>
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
  state.form.values = { name: g('name'), box: g('box'), price: g('price'), expiry: g('expiry'), note: g('note'), qty: g('qty') || '0', unit: g('unit') || 'box' };
}
for (const type of ['input', 'change']) {
  document.addEventListener(type, (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('#pform')) return;
    captureForm();
    if (e.target.name === 'expiry') updateExpiryInfo();
    if (e.target.name === 'unit') {
      const q = $('#qtyUnit');
      if (q) q.textContent = unitLabel(e.target.value);
    }
  });
}
// 날짜 선택 창은 기기 언어로 나오므로, 고른 날짜를 앱 언어로 한 줄 더 보여 준다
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
  updateExpiryInfo();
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
  state.view = 'list';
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
  const unit = UNITS.includes(String(fd.get('unit'))) ? String(fd.get('unit')) : 'pcs';
  const fields = { name, price: toInt(fd.get('price')), expiry, note: String(fd.get('note') || '').trim(), unit,
    box: String(fd.get('box') || '').trim().slice(0, 20) };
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
  state.view = 'list';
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
  state.view = 'list';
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
      <li class="sum-row"><span class="htype ${r.ln.type}">${typeLabel(r.ln.type)}</span><span class="sum-name">${esc(r.p.name)}${boxChip(r.p)}</span>
      <span class="sum-qty">${r.ln.type === 'adjust' ? '' : r.ln.qty + uSmall(unitOf(r.p))}</span><span class="sum-ba">${r.before} → <b>${r.after}</b>${uSmall(unitOf(r.p))}</span></li>`).join('');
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
    const o = outs.get(r.productId) || { name: r.name, qty: 0, u: unitJa(r.unit) };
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
      : `【倉庫在庫】${o.name} を${o.qty}${o.u}店内へ移しました（倉庫残り${after}${o.u}／${who}）`;
  }
  return [
    `【倉庫在庫】店内へ移しました（${who}）`,
    ...list.map(([pid, o]) => {
      const after = finalAfter.get(pid);
      return after === 0 ? `・${o.name} 全て（倉庫在庫なし）` : `・${o.name} ${o.qty}${o.u}（倉庫残り${after}${o.u}）`;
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

function shareModal(titleHtml, zeros, text, count) {
  const m = openModal(`
    ${titleHtml}
    <div class="dlg-body">
      ${zeros.map((n) => `<div class="nostock big"><b>${esc(n)}</b><span>${t('noStock')}</span></div>`).join('')}
      ${text
        ? `<div class="kv-label">${t('shareFor')}</div><pre class="share-text" id="shareText">${esc(text)}</pre>`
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
