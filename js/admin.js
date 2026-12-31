// 관리자 페이지 (관리자 + 30분 관리자)
// ① 스태프 관리: 입사 / 역할(관리자만. 일반·30분 관리자·관리자) / 비밀번호 초기화 / 퇴사
// ② 백업: 내보내기(관리자) / 불러오기(관리자만, 불러오기 전에 자동 백업)
// ③ 기한 임박 기준 일수 (관리자)
// ④ 정보: 상품 수·사진 용량·버전
// 화면에서 버튼을 숨기는 것과 별도로, Firebase 보안 규칙이 같은 조건을 서버에서 다시 확인합니다.
import { db, FS } from './fb.js';
import {
  state, registerScreen, on, onLeave, go, render, openModal, confirmDialog, alertDialog, busy, toast,
  reportError, isOwner, isAdmin, tempAdminLeft, minutesLeft, requireOnline, backupStatus, memberFrom,
} from './core.js';
import * as dbx from './db.js';
import { buildBackup, saveBackupFile, readBackup, applyRestore } from './backup.js';
import { t, setLang } from './i18n.js';
import { $, esc, fmtDateTime, fmtBytes, nameKey, badName, toInt, getSoonDays, setSoonDays, SOON_MAX } from './util.js';
import { ICON } from './icons.js';
import { VERSION } from './version.js';

const TEMP_MIN = 30;
// 관리자는 2명으로 정해져서 「管理者（ずっと）」 주기·내리기를 화면에서 감춤 (2.0.11). 관리자를 바꿔야 하면 true로
const CAN_CHANGE_ADMINS = false;
const dev = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : 'iPad');

// ---------- 명단 실시간 받기 (이 화면을 여는 동안만) ----------
let unsub = null;
let tick = null;
function startMembers() {
  if (unsub) return;
  unsub = FS.onSnapshot(FS.collection(db, 'members'), (snap) => {
    state.members = snap.docs.map((d) => memberFrom(d.id, d.data()));
    if (state.screen === 'admin') renderStaffCard();
  }, (e) => {
    console.warn('members', e);
    stopMembers();
    if (state.screen === 'admin') {
      const box = $('#staffCard');
      if (box) box.innerHTML = `<h2>${t('staffMgmt')}</h2><p class="msg muted">${t(e && e.code === 'permission-denied' ? 'errDenied' : 'histOffline')}</p>`;
    }
  });
  // 30분 관리자의 남은 시간 표시를 갱신
  tick = setInterval(() => { if (state.screen === 'admin') renderStaffCard(); }, 30000);
}
function stopMembers() {
  if (unsub) unsub();
  unsub = null;
  clearInterval(tick);
  tick = null;
  state.members = null;
}
onLeave('admin', stopMembers);

// ---------- 화면 ----------
registerScreen('admin', (main) => {
  if (!isAdmin()) {
    go('home');
    return;
  }
  main.innerHTML = `
    <div class="page-wrap admin">
      <div id="tempBar"></div>
      <div class="card" id="staffCard"></div>
      <div class="card" id="soonCard"></div>
      <div class="card" id="backupCard"></div>
      <div class="card" id="infoCard"></div>
    </div>`;
  renderTempBar();
  renderStaffCard();
  renderSoonCard();
  renderBackupCard();
  renderInfoCard();
  startMembers();
});

// 관리자 페이지에서 쓰는 다른 데이터(상품·명단·백업 날짜)가 바뀌었을 때
export function refreshAdmin() {
  if (state.screen !== 'admin') return;
  if (!isAdmin()) {
    go('home');
    return;
  }
  renderTempBar();
  renderStaffCard();
  renderSoonCard();
  renderBackupCard();
  renderInfoCard();
}

function renderTempBar() {
  const el = $('#tempBar');
  if (!el) return;
  const left = tempAdminLeft();
  el.innerHTML = left
    ? `<div class="temp-bar">${ICON.shield}<span>${t('tempAdminBar', { n: minutesLeft(left) })}</span><span class="spacer"></span><button class="btn small" data-act="endMyAdmin">${t('roleEnd')}</button></div>`
    : '';
}

function roleHtml(m) {
  if (m.role === 'admin') return `<span class="role owner">${ICON.shield}${t('roleOwner')}</span>`;
  const left = m.adminUntil && m.adminUntil > Date.now() ? m.adminUntil - Date.now() : 0;
  if (left) return `<span class="role temp">${ICON.shield}${t('roleTemp', { n: minutesLeft(left) })}</span>`;
  return `<span class="role">${t('roleMember')}</span>`;
}

function renderStaffCard() {
  const box = $('#staffCard');
  if (!box) return;
  const me = state.me;
  const list = state.members;
  const head = `<div class="card-head"><h2>${t('staffMgmt')}${list ? ` <small class="muted">${t('nStaff', { n: list.length })}</small>` : ''}</h2>
    <button class="btn small primary" data-act="hire">${ICON.userPlus}${t('hire')}</button></div>`;
  if (!list) {
    box.innerHTML = `${head}<div class="center"><div class="spinner"></div><p class="hint">${t('membersLoading')}</p></div>`;
    return;
  }
  const sorted = list.slice().sort((a, b) => (a.role !== b.role ? (a.role === 'admin' ? -1 : 1) : a.name.localeCompare(b.name, 'ja')));
  const rows = sorted.map((m) => {
    const self = m.id === me.id;
    const other = !self && m.role !== 'admin';
    return `
      <div class="mrow">
        <div class="m-main">
          <div class="m-name">${esc(m.name)}${self ? `<span class="tag">${t('you')}</span>` : ''}</div>
          <div class="m-sub">${roleHtml(m)}<span class="st ${m.state}">${t(m.state === 'pending' ? 'stPending' : 'stActive')}</span></div>
        </div>
        <div class="m-btns">
          ${(CAN_CHANGE_ADMINS ? !self : other) && isOwner() ? `<button class="btn small" data-act="mRole" data-id="${m.id}">${t('role')}</button>` : ''}
          ${other ? `<button class="btn small" data-act="mReset" data-id="${m.id}">${ICON.key}${t('resetPw')}</button>` : ''}
          ${other ? `<button class="btn small danger" data-act="mLeave" data-id="${m.id}">${t('leave')}</button>` : ''}
        </div>
      </div>`;
  }).join('');
  box.innerHTML = `${head}<div class="mlist">${rows}</div>
    ${CAN_CHANGE_ADMINS && isOwner() ? `<p class="hint">${t('roleSelfHint')}</p>` : ''}`;
}

// ---------- 기한 임박 기준 일수 ----------
function renderSoonCard(force) {
  const box = $('#soonCard');
  if (!box) return;
  const input = box.querySelector('input');
  // 입력하는 중이면 다른 데이터가 바뀌어도 지우지 않음
  if (!force && input && (document.activeElement === input || input.value !== input.defaultValue)) return;
  const n = getSoonDays();
  box.innerHTML = `
    <h2>${t('soonTitle')}</h2>
    <form class="soon-form" data-submit="saveSoon" autocomplete="off" novalidate>
      <span>${t('soonBefore')}</span>
      <input class="input" name="days" value="${n}" inputmode="numeric" maxlength="3" enterkeyhint="done" aria-label="${t('soonTitle')}">
      <span>${t('soonAfter')}</span>
      <button class="btn primary" type="submit">${t('save')}</button>
    </form>
    <p class="field-err" data-x="err" hidden></p>
    <p class="hint">${t('soonHint')}</p>`;
}
on('saveSoon', async (form) => {
  if (!isAdmin() || !requireOnline()) return;
  const input = form.elements.days;
  const err = $('#soonCard [data-x=err]');
  const n = toInt(input.value);
  const bad = n == null || n < 1 || n > SOON_MAX;
  err.hidden = !bad;
  err.textContent = bad ? t('soonErr', { max: SOON_MAX }) : '';
  if (bad) {
    input.focus();
    return;
  }
  input.blur();
  if (n !== getSoonDays()) {
    const wait = busy(t('saving'));
    try {
      await dbx.setSoonDaysAll(n);
      setSoonDays(n);
    } finally {
      wait.close();
    }
  }
  renderSoonCard(true);
  toast(t('saved'));
});

function renderBackupCard() {
  const box = $('#backupCard');
  if (!box) return;
  const b = backupStatus();
  const last = state.lastBackupAt;
  box.innerHTML = `
    <h2>${t('backupTitle')}</h2>
    <div class="kv-label">${t('lastBackup')}</div>
    <div class="big-date ${b.warn ? 'old' : ''}">${last ? `${fmtDateTime(last)}<small>（${b.days === 0 ? t('today') : t('daysAgo', { n: b.days })}）</small>` : t('never')}</div>
    <p class="hint">${t('backupRule')}</p>
    <div class="backup-btns">
      <button class="btn primary big" data-act="exportBackup">${ICON.download}${t('exportBtn')}</button>
      <p class="hint">${t('exportDesc')}</p>
      ${isOwner()
        ? `<button class="btn big" data-act="importBackup">${ICON.upload}${t('importBtn')}</button>
           <p class="hint">${t('importDesc')}</p>
           <input type="file" id="restoreFile" accept=".json,application/json" hidden data-change="restorePicked">`
        : `<p class="hint">${ICON.info} ${t('importOwnerOnly')}</p>`}
    </div>`;
}

function renderInfoCard() {
  const box = $('#infoCard');
  if (!box) return;
  const withPhoto = state.products.filter((p) => p.photoAt);
  const size = withPhoto.reduce((n, p) => n + (p.photoSize || 0), 0);
  box.innerHTML = `
    <h2>${t('infoTitle')}</h2>
    <p class="msg">${t('nProducts', { n: state.products.length })} · ${t('photoTotal', { n: withPhoto.length, size: fmtBytes(size) })}</p>
    <p class="hint">${t('version')} ${VERSION}</p>`;
}

const findMember = (id) => (state.members || []).find((m) => m.id === id) || null;

// ---------- 입사 ----------
on('hire', () => {
  if (!requireOnline()) return;
  const m = openModal(`
    <form class="hire-form" autocomplete="off">
      <div class="dlg-title">${ICON.userPlus}${t('hireTitle')}</div>
      <div class="dlg-body">
        <label class="field"><span>${t('hireName')}</span>
          <input class="input" name="name" maxlength="20" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <p class="field-err" data-x="err" hidden></p>
        <p class="hint">${t('hireHint')}</p>
      </div>
      <div class="dlg-foot"><button type="button" class="btn" data-x="c">${t('cancel')}</button><button type="submit" class="btn primary" data-x="ok">${t('add')}</button></div>
    </form>`);
  const form = m.dlg.querySelector('form');
  const input = form.elements.namedItem('name');
  const err = m.dlg.querySelector('[data-x=err]');
  const showErr = (k) => { err.textContent = t(k); err.hidden = false; };
  m.dlg.querySelector('[data-x=c]').onclick = () => m.close();
  setTimeout(() => input.focus(), 50);
  let sending = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    const name = input.value.normalize('NFKC').trim().replace(/\s+/g, ' ');
    const key = nameKey(name);
    if (!key) return showErr('emptyName');
    if (badName(key)) return showErr('badNameMsg');
    if ((state.members || []).some((x) => x.nameKey === key)) return showErr('dupName');
    if (!requireOnline()) return;
    sending = true;
    const okBtn = m.dlg.querySelector('[data-x=ok]');
    okBtn.disabled = true;
    try {
      if (await dbx.loginTaken(key)) {
        showErr('dupName');
        return;
      }
      await dbx.hireMember(name, key);
      m.close();
      toast(t('hireDone', { name }));
    } catch (er) {
      reportError(er);
    } finally {
      sending = false;
      okBtn.disabled = false;
    }
  });
});

// ---------- 역할 (관리자만. 30분 관리자는 안 됨) ----------
on('mRole', (el) => {
  const mem = findMember(el.dataset.id);
  if (!mem || !isOwner()) return;
  const perm = mem.role === 'admin';
  if (perm && !CAN_CHANGE_ADMINS) return;
  const left = !perm && mem.adminUntil && mem.adminUntil > Date.now() ? mem.adminUntil - Date.now() : 0;
  const never = mem.state !== 'active'; // 아직 로그인한 적 없는 사람은 관리자로 못 함 (이름만 알면 비밀번호를 정할 수 있어서)
  const m = openModal(`
    <div class="dlg-title">${esc(t('roleTitle', { name: mem.name }))}</div>
    <div class="dlg-body">
      <div class="role-pick">
        <button class="btn big ${left || perm ? '' : 'sel'}" data-x="member">${left || perm ? '' : ICON.check}${t('roleMember')}</button>
        ${perm ? '' : `<button class="btn big ${left ? 'sel' : ''}" data-x="admin">${left ? ICON.check : ICON.shield}${left ? t('roleTemp', { n: minutesLeft(left) }) : t('roleAdmin30')}</button>`}
        ${CAN_CHANGE_ADMINS ? `<button class="btn big ${perm ? 'sel' : ''}" data-x="perm" ${never ? 'disabled' : ''}>${perm ? ICON.check : ICON.shield}${t('rolePerm')}</button>` : ''}
      </div>
      ${CAN_CHANGE_ADMINS && never ? `<p class="hint">${t('rolePermNever')}</p>` : ''}
      ${perm ? '' : `<p class="hint">${t('roleAdminCan')}</p>`}
      ${CAN_CHANGE_ADMINS ? `<p class="hint">${t('rolePermCan')}</p>` : ''}
    </div>
    <div class="dlg-foot"><button class="btn" data-x="c">${t('close')}</button></div>`);
  m.dlg.querySelector('[data-x=c]').onclick = () => m.close();
  m.dlg.querySelector('[data-x=member]').onclick = async () => {
    if (!left && !perm) { m.close(); return; }
    if (!requireOnline()) return;
    m.close();
    if (perm) {
      const ok = await confirmDialog({ title: t('roleMember'), message: t('confirmDemote', { name: mem.name }), ok: t('doDemote'), okClass: 'danger' });
      if (!ok || !requireOnline()) return;
      await run(() => dbx.setPermanentAdmin(mem.id, false), t('demoteDone', { name: mem.name }));
      return;
    }
    await run(() => dbx.setAdminUntil(mem.id, null), t('roleEnded'));
  };
  const permBtn = m.dlg.querySelector('[data-x=perm]');
  if (permBtn) permBtn.onclick = async () => {
    if (perm) { m.close(); return; }
    if (!requireOnline()) return;
    m.close();
    const ok = await confirmDialog({ title: t('rolePerm'), message: t('confirmPerm', { name: mem.name }), ok: t('doPerm') });
    if (!ok || !requireOnline()) return;
    await run(() => dbx.setPermanentAdmin(mem.id, true), t('permDone', { name: mem.name }));
  };
  const temp = m.dlg.querySelector('[data-x=admin]');
  if (temp) temp.onclick = async () => {
    if (left) { m.close(); return; }
    if (!requireOnline()) return;
    m.close();
    const ok = await confirmDialog({ title: t('roleAdmin30'), message: t('roleAdminNote'), ok: t('roleAdmin30') });
    if (!ok || !requireOnline()) return;
    await run(() => dbx.setAdminUntil(mem.id, Date.now() + TEMP_MIN * 60000), t('roleAdminDone', { name: mem.name }));
    alertDialog({ title: t('roleAdmin30'), message: t('roleAdminNote'), icon: ICON.shield });
  };
});

// 30분 관리자 본인이 미리 끝내기
on('endMyAdmin', async () => {
  if (!requireOnline()) return;
  await run(() => dbx.setAdminUntil(state.me.id, null), t('roleEnded'));
});

async function run(fn, doneMsg) {
  const wait = busy(t('saving'));
  try {
    await fn();
    wait.close();
    if (doneMsg) toast(doneMsg);
    return true;
  } catch (e) {
    wait.close();
    reportError(e);
    return false;
  }
}

// ---------- 비밀번호 초기화 / 퇴사 ----------
on('mReset', async (el) => {
  const mem = findMember(el.dataset.id);
  if (!mem || !requireOnline()) return;
  const ok = await confirmDialog({ title: t('resetPw'), message: t('confirmReset', { name: mem.name }), ok: t('doReset'), okClass: 'danger' });
  if (!ok || !requireOnline()) return;
  await run(() => dbx.resetMember(mem), t('resetDone', { name: mem.name }));
});
on('mLeave', async (el) => {
  const mem = findMember(el.dataset.id);
  if (!mem || !requireOnline()) return;
  const ok = await confirmDialog({ title: t('leave'), message: t('confirmLeave', { name: mem.name }), ok: t('doLeave'), okClass: 'danger' });
  if (!ok || !requireOnline()) return;
  await run(() => dbx.leaveMember(mem), t('leaveDone', { name: mem.name }));
});

// ---------- 백업: 내보내기 ----------
on('goBackup', () => {
  if (!isAdmin()) return;
  if (state.screen !== 'admin') go('admin');
  const card = $('#backupCard');
  if (card) card.scrollIntoView({ block: 'start' });
});

const stepsHtml = (prefix, n) => `<ol class="save-steps">${Array.from({ length: n }, (_, i) => `<li><span>${t(prefix + (i + 1), { dev: dev() })}</span></li>`).join('')}</ol>`;
const countsText = (c) => t('restoreCounts', { p: c.products, ph: c.photos, h: c.entries, d: c.history, s: c.members });

// 파일을 만든 뒤 「保存する」를 누르면 저장 (아이패드·아이폰은 공유 시트를 버튼을 누른 그 순간에 열어야 함)
// 저장했으면 true, 취소했으면 false
function saveDialog(prep, title) {
  return new Promise((resolve) => {
    const touch = navigator.maxTouchPoints > 1;
    const m = openModal(`
      <div class="dlg-title">${title || t('ready')}</div>
      <div class="dlg-body">
        ${title ? `<p class="msg">${t('autoSaveMsg')}</p>` : ''}
        <p class="filename">${ICON.save}<span>${esc(prep.filename)}</span></p>
        <p class="hint">${fmtBytes(prep.size)} · ${countsText(prep.counts)}</p>
        ${touch ? stepsHtml('saveStep', 4) : `<p class="msg">${t('downloadHint')}</p>`}
      </div>
      <div class="dlg-foot"><button class="btn" data-x="c">${t('cancel')}</button><button class="btn primary" data-x="s">${ICON.download}${t('saveFile')}</button></div>`,
    { dismissable: false, onClose: (v) => resolve(v === true) });
    m.dlg.querySelector('[data-x=c]').onclick = () => m.close(false);
    m.dlg.querySelector('[data-x=s]').onclick = async () => {
      try {
        const r = await saveBackupFile(prep);
        if (r === 'cancelled') {
          toast(t('backupCancelled'));
          return;
        }
        m.close(true);
      } catch (e) {
        reportError(e);
      }
    };
  });
}

async function prepareBackup() {
  const wait = busy(t('preparing'));
  try {
    return await buildBackup();
  } finally {
    wait.close();
  }
}

on('exportBackup', async () => {
  if (!isAdmin() || !requireOnline()) return;
  let prep;
  try {
    prep = await prepareBackup();
  } catch (e) {
    if (e && e.code === 'noCrypto') toast(t('rErr_noCrypto'));
    else reportError(e && e.code === 'unavailable' ? { code: 'offline' } : e);
    return;
  }
  if (!(await saveDialog(prep))) return;
  try {
    await dbx.setLastBackup(prep.exportedAt);
  } catch (e) {
    console.warn('lastBackupAt', e);
  }
  toast(t('backupSaved'));
});

// ---------- 백업: 불러오기 (관리자만) ----------
on('importBackup', () => {
  if (!isOwner() || !requireOnline()) return;
  const m = openModal(`
    <div class="dlg-title">${t('importBtn')}</div>
    <div class="dlg-body">${stepsHtml('readStep', 5)}</div>
    <div class="dlg-foot"><button class="btn" data-x="c">${t('cancel')}</button><button class="btn primary" data-x="r">${ICON.upload}${t('readBtn')}</button></div>`);
  m.dlg.querySelector('[data-x=c]').onclick = () => m.close();
  // 파일 선택 화면은 버튼을 누른 바로 그 처리 안에서 열어야 함
  m.dlg.querySelector('[data-x=r]').onclick = () => {
    const input = $('#restoreFile');
    if (!input) return;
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
  if (!file || !isOwner()) return;
  const wait = busy(t('checking'));
  let prep;
  try {
    prep = await readBackup(file);
  } catch (e) {
    wait.close();
    if (!e || !e.code) console.error(e);
    restoreError(e);
    return;
  }
  wait.close();
  const ok = await confirmDialog({
    title: t('importBtn'),
    html: `
      <p class="msg"><b>${t('restoreSummary', { date: fmtDateTime(prep.exportedAt) })}</b></p>
      <p class="hint">${countsText(prep.counts)}</p>
      <div class="warn-box">${ICON.alert}<span>${t('restoreWarn')}</span></div>
      <div class="warn-box">${ICON.users}<span>${t('restoreMembers')}</span></div>`,
    ok: t('replace'),
    okClass: 'danger',
  });
  if (!ok || !requireOnline()) return;

  // 1) 지금 데이터를 먼저 파일로 저장 (취소하면 아무것도 바꾸지 않음)
  let cur;
  try {
    cur = await prepareBackup();
  } catch (e) {
    reportError(e);
    return;
  }
  if (!(await saveDialog(cur, t('autoSaveTitle')))) {
    alertDialog({ message: t('autoSaveCancelled') });
    return;
  }
  if (!requireOnline()) return;

  // 2) 서버 데이터를 백업 내용으로 교체
  const wait2 = busy(t('restoring'));
  let started = false;
  try {
    await applyRestore(prep, cur.exportedAt, (i, n) => {
      started = true;
      const msg = wait2.dlg.querySelector('[data-x=msg]');
      if (msg) msg.textContent = `${t('restoring')} ${Math.round((i / n) * 100)}%`;
    });
  } catch (e) {
    wait2.close();
    console.error(e);
    if (started) alertDialog({ title: t('importBtn'), message: t('restoreHalf'), icon: ICON.alert, tone: 'err' });
    else restoreError({ code: 'write' });
    return;
  }
  wait2.close();
  setLang(prep.lang);
  Object.assign(state, {
    view: 'list', filter: 'all', query: '', leftTab: 'work', detailId: null, form: null,
    hist: { productId: '', type: '', period: 'today', from: '', to: '', limit: 200 },
  });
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

