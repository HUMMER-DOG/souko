// 홈(메뉴) / 이력 / 스태프 관리 / 백업 화면
import {
  state, registerScreen, on, render, renderMain, renderTopbar, renderBanners, openModal, confirmDialog, busy,
  toast, setTanto, loadData, go, backupStatus, typeLabel, deltaText, reportError, uSmall,
} from './core.js';
import * as db from './db.js';
import { t, setLang } from './i18n.js';
import { $, esc, fmtDate, fmtTime, fmtDateTime, fmtBytes, normalize, ymd } from './util.js';
import { ICON } from './icons.js';
import { VERSION } from './version.js';
import { buildBackup, saveBackupFile, readBackup, applyRestore } from './backup.js';

// ---------- 홈 ----------
registerScreen('home', (main) => {
  const b = backupStatus();
  main.innerHTML = `
    <div class="page-wrap home">
      <div class="home-grid">
        <button class="htile" data-act="go" data-to="stock">${ICON.grid}<span>${t('stockTitle')}</span><small>${t('nProducts', { n: state.products.length })}</small></button>
        <button class="htile" data-act="goHistory">${ICON.history}<span>${t('historyTitle')}</span><small>${t('historyDesc')}</small></button>
        <button class="htile" data-act="go" data-to="staff">${ICON.users}<span>${t('staffTitle')}</span><small>${t('nStaff', { n: state.staff.length })}</small></button>
        <button class="htile ${b.warn ? 'warn' : ''}" data-act="go" data-to="backup">${ICON.save}<span>${t('backupTitle')}</span>
          <small>${state.lastBackupAt ? `${t('lastBackup')}：${fmtDate(state.lastBackupAt)}` : t('never')}</small></button>
      </div>
      <p class="hint center">${t('version')} ${VERSION}</p>
    </div>`;
});

// ---------- 이력 ----------
registerScreen('history', async (main) => {
  main.innerHTML = `<div class="page-wrap"><div class="hfilters" id="hfilters"></div><div id="hbody"><div class="spinner"></div></div></div>`;
  if (!state.history) {
    const all = await db.getAll('history');
    all.sort((a, b) => b.at - a.at);
    state.history = all;
  }
  if (state.screen !== 'history') return;
  renderHistFilters();
  renderHistBody();
});

function renderHistFilters() {
  const h = state.hist;
  const names = new Map();
  for (const e of state.history) if (!names.has(e.productId)) names.set(e.productId, e.productName);
  for (const p of state.products) names.set(p.id, p.name);
  const live = new Set(state.products.map((p) => p.id));
  const opts = [...names.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ja'));
  const types = [['', 'all'], ['in', 'typeIn'], ['out', 'typeOut'], ['adjust', 'typeAdjust'], ['create', 'typeCreate'], ['delete', 'typeDelete']];
  const periods = [['today', 'pToday'], ['yesterday', 'pYesterday'], ['range', 'pRange'], ['all', 'pAll']];
  $('#hfilters').innerHTML = `
    <label class="hf"><span>${t('hProduct')}</span><select class="select" data-change="hProduct">
      <option value="">${t('all')}</option>
      ${opts.map(([id, name]) => `<option value="${id}" ${h.productId === id ? 'selected' : ''}>${esc(name)}${live.has(id) ? '' : t('deletedMark')}</option>`).join('')}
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

// 'YYYY-MM-DD' → 그날 0시(기기 시간)
const dayStart = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
// 지금 고른 기간: [시작, 끝) — 끝은 마지막 날 다음 날 0시
function histSpan(h) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const nextDay = (ts) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(); };
  if (h.period === 'today') return [today, Infinity];
  if (h.period === 'yesterday') { const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime(); return [y, today]; }
  if (h.period === 'range' && h.from && h.to) return [dayStart(h.from), nextDay(dayStart(h.to))];
  return [0, Infinity];
}

function renderHistBody() {
  const h = state.hist;
  const [since, until] = histSpan(h);
  const list = state.history.filter((e) => (!h.productId || e.productId === h.productId) && (!h.type || e.type === h.type) && e.at >= since && e.at < until);
  const body = $('#hbody');
  // 기간 설정일 때는 지금 보고 있는 기간을 함께 표시
  const rangeText = h.period === 'range' && h.from && h.to
    ? `${fmtDate(dayStart(h.from))}${h.from === h.to ? '' : ` 〜 ${fmtDate(dayStart(h.to))}`} · ` : '';
  if (!list.length) {
    body.innerHTML = `${rangeText ? `<p class="hint">${rangeText}${t('nEntries', { n: 0 })}</p>` : ''}<div class="empty-note"><p>${t('noHistory')}</p></div>`;
    return;
  }
  const shown = list.slice(0, h.limit);
  let html = `<p class="hint">${rangeText}${t('nEntries', { n: list.length })}</p>`;
  let day = '';
  for (const e of shown) {
    const d = fmtDate(e.at);
    if (d !== day) {
      if (day) html += '</div>';
      day = d;
      html += `<h3 class="hday">${d}</h3><div class="hlist">`;
    }
    html += `
      <div class="hrow">
        <span class="h-time">${fmtTime(e.at)}</span>
        <span class="htype ${e.type}">${typeLabel(e.type)}</span>
        <span class="h-delta ${e.delta < 0 ? 'neg' : 'pos'}">${deltaText(e)}${uSmall(e.unit)}</span>
        <span class="h-name">${esc(e.productName)}</span>
        <span class="h-ba">${e.before} → ${e.after}${uSmall(e.unit)}</span>
        <span class="h-staff">${esc(e.staffName)}</span>
      </div>`;
  }
  html += '</div>';
  if (list.length > shown.length) html += `<div class="center"><button class="btn" data-act="hMore">${t('more')}（${list.length - shown.length}）</button></div>`;
  body.innerHTML = html;
}
on('hProduct', (el) => { state.hist.productId = el.value; state.hist.limit = 200; renderHistBody(); });
on('hType', (el) => { state.hist.type = el.value; state.hist.limit = 200; renderHistBody(); });
on('hPeriod', (el) => {
  const h = state.hist;
  h.period = el.dataset.v;
  // 기간 설정을 처음 누르면 오늘~오늘로 시작
  if (h.period === 'range' && !(h.from && h.to)) h.from = h.to = ymd(Date.now());
  h.limit = 200;
  renderHistFilters();
  renderHistBody();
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
  renderHistFilters();
  renderHistBody();
});
on('hMore', () => { state.hist.limit += 200; renderHistBody(); });

// ---------- 스태프 관리 ----------
registerScreen('staff', (main) => {
  const list = state.staff;
  main.innerHTML = `
    <div class="page-wrap">
      <div class="card">
        <h2>${t('staffTitle')}</h2>
        <form class="staff-add" data-submit="addStaff" autocomplete="off">
          <input class="input" name="staffName" placeholder="${t('staffName')}" maxlength="20" enterkeyhint="done" aria-label="${t('staffName')}">
          <button class="btn primary" type="submit">${ICON.plus}${t('add')}</button>
        </form>
        <p class="field-err" id="staffErr" hidden></p>
        <p class="hint">${t('staffHint')}</p>
        <div class="staff-list">${list.map((s, i) => `
          <div class="staff-row">
            <span class="name">${esc(s.name)}${s.id === state.tantoId ? `<span class="tag">${t('tantoNow')}</span>` : ''}</span>
            <button class="iconbtn" data-act="staffMove" data-id="${s.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="${t('up')}">${ICON.up}</button>
            <button class="iconbtn" data-act="staffMove" data-id="${s.id}" data-d="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="${t('down')}">${ICON.down}</button>
            <button class="btn small danger" data-act="staffDel" data-id="${s.id}">${t('remove')}</button>
          </div>`).join('') || `<p class="msg muted">${t('noStaffYet')}</p>`}
        </div>
      </div>
    </div>`;
});
on('addStaff', async (form) => {
  const input = form.elements.namedItem('staffName');
  const name = input.value.trim();
  const err = $('#staffErr');
  if (!name) {
    err.textContent = t('emptyName');
    err.hidden = false;
    return;
  }
  if (state.staff.some((s) => normalize(s.name) === normalize(name))) {
    err.textContent = t('dupStaff');
    err.hidden = false;
    return;
  }
  input.value = '';
  err.hidden = true;
  const order = state.staff.length ? Math.max(...state.staff.map((s) => s.order)) + 1 : 0;
  const s = await db.addStaff(name, order);
  state.staff.push(s);
  renderMain();
  toast(t('staffAdded', { name }));
  const next = document.querySelector('.staff-add input');
  if (next) next.focus();
});
on('staffMove', async (el) => {
  const list = state.staff.slice();
  const i = list.findIndex((s) => s.id === el.dataset.id);
  const j = i + Number(el.dataset.d);
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await db.putStaffList(list);
  state.staff = list.map((s, k) => ({ ...s, order: k }));
  renderMain();
});
on('staffDel', async (el) => {
  const s = state.staff.find((x) => x.id === el.dataset.id);
  if (!s) return;
  const ok = await confirmDialog({ message: t('confirmStaffDel', { name: s.name }), ok: t('remove'), okClass: 'danger' });
  if (!ok) return;
  await db.deleteStaff(s.id);
  state.staff = state.staff.filter((x) => x.id !== s.id);
  if (state.tantoId === s.id) {
    setTanto(null);
    renderTopbar();
  }
  renderMain();
});

// ---------- 백업 ----------
registerScreen('backup', (main) => {
  const b = backupStatus();
  const last = state.lastBackupAt;
  main.innerHTML = `
    <div class="page-wrap">
      <div class="card">
        <h2>${t('lastBackup')}</h2>
        <div class="big-date ${b.warn ? 'old' : ''}">${last ? `${fmtDateTime(last)}<small>（${b.days === 0 ? t('today') : t('daysAgo', { n: b.days })}）</small>` : t('never')}</div>
        <p class="hint">${t('backupRule')}</p>
      </div>
      <div class="card">
        <h2>${t('exportBtn')}</h2>
        <p class="hint">${t('exportDesc')}</p>
        <button class="btn primary big" data-act="exportBackup">${ICON.download}${t('exportBtn')}</button>
      </div>
      <div class="card">
        <h2>${t('importBtn')}</h2>
        <p class="hint">${t('importDesc')}</p>
        <button class="btn big" data-act="importBackup">${ICON.upload}${t('importBtn')}</button>
        <input type="file" id="restoreFile" accept=".json,application/json" hidden data-change="restorePicked">
      </div>
      <div class="card warn-box">${ICON.alert}<span>${t('iconWarn')}</span></div>
      <p class="hint center" id="storageInfo">${t('version')} ${VERSION}</p>
    </div>`;
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then(({ usage }) => {
      const el = $('#storageInfo');
      if (el && usage != null) el.textContent = `${t('storage')} ${fmtBytes(usage)} · ${t('version')} ${VERSION}`;
    }).catch(() => {});
  }
});

on('exportBackup', async () => {
  const wait = busy(t('preparing'));
  let prep;
  try {
    prep = await buildBackup();
  } catch (e) {
    wait.close();
    console.error(e);
    toast(e && e.code === 'noCrypto' ? t('rErr_noCrypto') : t('errGeneric'));
    return;
  }
  wait.close();
  const isPad = navigator.maxTouchPoints > 1;
  const c = prep.counts;
  const m = openModal(`
    <div class="dlg-title">${t('ready')}</div>
    <div class="dlg-body">
      <p class="filename">${ICON.save}<span>${esc(prep.filename)}</span></p>
      <p class="hint">${fmtBytes(prep.size)} · ${t('restoreCounts', { p: c.products, ph: c.photos, h: c.history, s: c.staff })}</p>
      ${isPad ? stepsHtml('saveStep', 4) : `<p class="msg">${t('downloadHint')}</p>`}
    </div>
    <div class="dlg-foot"><button class="btn" data-x="c">${t('cancel')}</button><button class="btn primary" data-x="s">${ICON.download}${t('saveFile')}</button></div>`);
  m.dlg.querySelector('[data-x=c]').onclick = () => m.close();
  // 저장 창은 버튼을 누른 바로 그 처리 안에서 열어야 함
  m.dlg.querySelector('[data-x=s]').onclick = async () => {
    try {
      const r = await saveBackupFile(prep);
      if (r === 'cancelled') {
        toast(t('backupCancelled'));
        return;
      }
      await db.setMeta('lastBackupAt', prep.exportedAt);
      state.lastBackupAt = prep.exportedAt;
      m.close();
      toast(t('backupSaved'));
      renderMain();
      renderBanners();
    } catch (e) {
      reportError(e);
    }
  };
});

// 불러오기: 먼저 순서 안내 창 → 「読み込む」를 누르면 파일 선택 화면
const stepsHtml = (prefix, n) => `<ol class="save-steps">${Array.from({ length: n }, (_, i) => `<li><span>${t(prefix + (i + 1))}</span></li>`).join('')}</ol>`;
on('importBackup', () => {
  const m = openModal(`
    <div class="dlg-title">${t('importBtn')}</div>
    <div class="dlg-body">
      ${stepsHtml('readStep', 5)}
      <p class="hint steps-note">${t('readTanto')}</p>
    </div>
    <div class="dlg-foot"><button class="btn" data-x="c">${t('cancel')}</button><button class="btn primary" data-x="r">${ICON.upload}${t('readBtn')}</button></div>`);
  m.dlg.querySelector('[data-x=c]').onclick = () => m.close();
  // 파일 선택 화면은 버튼을 누른 바로 그 처리 안에서 열어야 함
  m.dlg.querySelector('[data-x=r]').onclick = () => {
    const input = $('#restoreFile');
    input.value = '';
    input.click();
    m.close();
  };
});

function restoreError(e) {
  const code = (e && e.code) || 'read';
  const m = openModal(`
    <div class="dlg-title err">${ICON.alert}${t('restoreFail')}</div>
    <div class="dlg-body">
      <p class="msg">${t('reason')}：${esc(t(`rErr_${code}`, { d: (e && e.detail) || '' }))}</p>
      <div class="ok-box">${ICON.check}<span>${t('unchanged')}</span></div>
    </div>
    <div class="dlg-foot"><button class="btn primary" data-x="ok">${t('close')}</button></div>`);
  m.dlg.querySelector('[data-x=ok]').onclick = () => m.close();
}

on('restorePicked', async (el) => {
  const file = el.files && el.files[0];
  el.value = '';
  if (!file) return;
  const wait = busy(t('checking'));
  let prep;
  try {
    prep = await readBackup(file, (i, n) => {
      const msg = wait.dlg.querySelector('[data-x=msg]');
      if (msg) msg.textContent = `${t('checking')} ${i}/${n}`;
    });
  } catch (e) {
    wait.close();
    if (!e || !e.code) console.error(e);
    restoreError(e);
    return;
  }
  wait.close();
  const c = prep.counts;
  const ok = await confirmDialog({
    title: t('importBtn'),
    html: `
      <p class="msg"><b>${t('restoreSummary', { date: fmtDateTime(prep.exportedAt) })}</b></p>
      <p class="hint">${t('restoreCounts', { p: c.products, ph: c.photos, h: c.history, s: c.staff })}</p>
      <div class="warn-box">${ICON.alert}<span>${t('restoreWarn')}</span></div>`,
    ok: t('replace'),
    okClass: 'danger',
  });
  if (!ok) return;
  const wait2 = busy(t('restoring'));
  try {
    await applyRestore(prep);
  } catch (e) {
    wait2.close();
    console.error(e);
    restoreError({ code: 'write' });
    return;
  }
  setLang(prep.lang);
  Object.assign(state, {
    view: 'list', filter: 'all', query: '', leftTab: 'work', detailId: null, form: null,
    hist: { productId: '', type: '', period: 'today', from: '', to: '', limit: 200 },
  });
  await loadData({ withWorklist: true });
  wait2.close();
  render();
  const m = openModal(`
    <div class="dlg-title ok">${ICON.check}${t('restoredTitle')}</div>
    <div class="dlg-body"><p class="msg">${t('restored', { date: fmtDateTime(prep.exportedAt) })}</p></div>
    <div class="dlg-foot"><button class="btn primary" data-x="ok">${t('toStock')}</button></div>`);
  m.dlg.querySelector('[data-x=ok]').onclick = () => {
    m.close();
    go('stock');
  };
});
