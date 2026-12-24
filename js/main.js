// 앱 본체 (2.0): 로그인 상태에 따라 화면을 바꾸고, Firebase에서 데이터를 실시간으로 받습니다.
// app.js가 서비스 워커를 등록한 뒤 이 파일을 불러옵니다.
import { auth, db, FA, FS, IS_TEST } from './fb.js';
import {
  state, registerScreen, on, render, renderMain, renderTopbar, renderBanners, resetTo, go, toast, alertDialog,
  openModal, busy, loadWorklist, setThumb, pruneThumbs, memberFrom, isAdmin, tempAdminLeft, modalOpen, closeAllModals,
} from './core.js';
import { refreshStock } from './stock.js';
import * as dbx from './db.js';
import { forgetHistory } from './pages.js';
import { refreshAdmin } from './admin.js';
import { lookup, signIn, firstLogin, claim, idOf, getAutoLogin, setAutoLogin, LoginError, MIN_PW } from './auth.js';
import { t } from './i18n.js';
import { $, esc, isQty, setSoonDays } from './util.js';
import { ICON } from './icons.js';

if (IS_TEST) console.info('[souko] テスト用 Firebase (souko-test) に接続しています');

// ---------- 로그인 화면 ----------
registerScreen('login', (main) => {
  const guide = t('loginGuide');
  main.innerHTML = `
    <div class="page-wrap login-wrap">
      <form class="login" data-submit="login" autocomplete="on" novalidate>
        <img class="login-logo" src="icons/icon.svg" alt="" width="96" height="96">
        <h2 class="login-title">${t('appName')}</h2>
        ${IS_TEST ? '<p class="test-tag">TEST (souko-test)</p>' : ''}
        <label class="field"><span>${t('loginId')}</span>
          <input class="input" name="username" autocomplete="username" placeholder="${t('loginIdPh')}" maxlength="30" autocapitalize="off" spellcheck="false" enterkeyhint="next"></label>
        <label class="field"><span>${t('password')}</span>
          <input class="input" type="password" name="password" autocomplete="current-password" maxlength="64" enterkeyhint="go"></label>
        <label class="check"><input type="checkbox" name="remember" ${getAutoLogin() ? 'checked' : ''}><span>${t('autoLogin')}</span></label>
        <button class="btn primary big" type="submit">${t('login')}</button>
        ${guide ? `<p class="hint login-guide">${ICON.info}<span>${esc(guide)}</span></p>` : ''}
      </form>
    </div>`;
});

// 로그인 확인 중 (오프라인에서 오래 걸리면 로그아웃도 할 수 있게)
registerScreen('boot', (main) => {
  main.innerHTML = `<div class="page-wrap center boot"><div class="spinner"></div><p class="hint">${t('connecting')}</p>
    ${sessionEmail ? `<button class="link" data-act="bootLogout">${ICON.logout}${t('logout')}</button>` : ''}</div>`;
});
on('bootLogout', () => FA.signOut(auth));

const loginMsg = (code) => t({ offline: 'needNet', tooMany: 'loginTooMany', weak: 'pwShort' }[code] || 'loginBad');
function loginError(code) {
  alertDialog({ message: loginMsg(code), icon: code === 'offline' ? ICON.wifiOff : ICON.alert });
}

let loggingIn = false;
on('login', async (form) => {
  if (loggingIn) return;
  const name = form.elements.namedItem('username').value.trim();
  const pw = form.elements.namedItem('password').value;
  const remember = form.elements.namedItem('remember').checked;
  setAutoLogin(remember);
  if (!name || !pw) {
    alertDialog({ message: t('loginEmpty') });
    return;
  }
  loggingIn = true;
  let wait = busy(t('loggingIn'));
  try {
    const info = await lookup(name);
    if (info.state === 'pending') {
      wait.close();
      wait = null;
      if (pw.length < MIN_PW) {
        alertDialog({ message: t('pwShort') });
        return;
      }
      const again = await askPasswordAgain(info.name);
      if (again === null) return;
      if (again !== pw) {
        alertDialog({ message: t('pwMismatch'), icon: ICON.alert });
        return;
      }
      wait = busy(t('loggingIn'));
      await firstLogin(info, pw, remember);
    } else {
      await signIn(info, pw, remember);
    }
  } catch (e) {
    if (!(e instanceof LoginError)) console.error(e);
    if (wait) wait.close();
    wait = null;
    loginError(e && e.code);
  } finally {
    if (wait) wait.close();
    loggingIn = false;
  }
});

// 첫 로그인: 비밀번호를 한 번 더 입력
function askPasswordAgain(name) {
  return new Promise((resolve) => {
    const m = openModal(`
      <form class="pw-again" autocomplete="off">
        <div class="dlg-title">${t('firstTitle')}</div>
        <div class="dlg-body">
          <p class="msg">${esc(t('firstMsg', { name }))}</p>
          <label class="field"><span>${t('pwAgain')}</span>
            <input class="input" type="password" name="again" autocomplete="new-password" maxlength="64" enterkeyhint="done"></label>
        </div>
        <div class="dlg-foot"><button type="button" class="btn" data-x="c">${t('cancel')}</button><button type="submit" class="btn primary">${t('firstOk')}</button></div>
      </form>`, { dismissable: false, onClose: (v) => resolve(v ?? null) });
    const form = m.dlg.querySelector('form');
    m.dlg.querySelector('[data-x=c]').onclick = () => m.close(null);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      m.close(form.elements.namedItem('again').value);
    });
    setTimeout(() => form.elements.namedItem('again').focus(), 50);
  });
}

// ---------- 로그인 상태 ----------
let subs = [];
let meUnsub = null;
let sessionEmail = null;
let kicked = false;

function stopData() {
  subs.forEach((u) => u());
  subs = [];
  if (meUnsub) meUnsub();
  meUnsub = null;
}

function clearSession() {
  stopData();
  sessionEmail = null;
  Object.assign(state, {
    me: null, products: [], productsReady: false, staff: [], members: null, worklist: [],
    lastBackupAt: null, handoverUsed: false, offline: false,
    view: 'list', filter: 'all', query: '', leftTab: 'work', detailId: null, form: null, highlight: null,
  });
  setSoonDays(null);
  pruneThumbs(new Set());
  fromCacheSince = 0;
}

// 초기화·퇴사로 이 로그인이 더 이상 맞지 않을 때
async function kick() {
  if (kicked) return;
  kicked = true;
  stopData();
  try {
    await FA.signOut(auth);
  } catch (e) {
    console.warn(e);
  }
}

FA.onAuthStateChanged(auth, (user) => {
  if (!user || !user.email) {
    const wasKicked = kicked;
    kicked = false;
    clearSession();
    resetTo('login');
    if (wasKicked) alertDialog({ title: t('kickedTitle'), message: t('kicked'), icon: ICON.logout });
    return;
  }
  if (sessionEmail === user.email) return;
  clearSession();
  sessionEmail = user.email;
  watchMe(user);
});

// 내 멤버 문서: 역할·30분 관리자·초기화·퇴사를 실시간으로 확인
function watchMe(user) {
  const id = idOf(user.email);
  if (state.screen !== 'boot') resetTo('boot');
  meUnsub = FS.onSnapshot(FS.doc(db, 'members', id), (snap) => {
    if (!snap.exists()) {
      // 오프라인이라 아직 모르는 것뿐이면 기다림
      if (snap.metadata.fromCache) return;
      kick();
      return;
    }
    const d = snap.data();
    if (d.email !== user.email) {
      kick();
      return;
    }
    const first = !state.me;
    const before = state.me;
    state.me = memberFrom(id, d);
    scheduleAdminEnd();
    if (first) {
      startData();
      loadWorklist();
      // 첫 로그인 등록이 중간에 끊겼던 경우 다시 등록 (지금 로그인 화면에서 등록 중이면 그쪽이 함)
      if (d.state === 'pending' && d.nameKey && !loggingIn) claim({ email: user.email, key: d.nameKey }).catch((e) => console.warn('claim', e));
      resetTo('stock');
      return;
    }
    const roleChanged = before.role !== state.me.role || before.adminUntil !== state.me.adminUntil || before.name !== state.me.name;
    if (roleChanged) onRoleChanged();
  }, (e) => {
    console.warn('me', e);
    if (e && e.code === 'permission-denied') kick();
  });
}

// 30분 관리자 시간이 끝나면 화면을 다시 그림
let adminTimer = null;
function scheduleAdminEnd() {
  clearTimeout(adminTimer);
  const left = tempAdminLeft();
  if (!left) return;
  adminTimer = setTimeout(() => {
    onRoleChanged();
    toast(t('tempAdminOver'));
  }, Math.min(left + 500, 2 ** 31 - 1));
}
// 남은 분 표시 갱신 (홈)
setInterval(() => {
  if (state.screen === 'home' && tempAdminLeft() && !modalOpen()) renderMain();
}, 60000);

function onRoleChanged() {
  renderTopbar();
  renderBanners();
  if (state.screen === 'admin') {
    if (!isAdmin()) go('home');
    else refreshAdmin();
  } else if (state.screen === 'home') {
    renderMain();
  } else if (state.screen === 'stock') {
    // 삭제 버튼(관리자만) 표시가 바뀜
    if (state.view === 'edit') return;
    refreshStock();
  }
}

// ---------- 데이터 실시간 받기 ----------
let fromCacheSince = 0;
let cacheTimer = null;
function setFromCache(v) {
  if (v) {
    if (!fromCacheSince) {
      fromCacheSince = Date.now();
      clearTimeout(cacheTimer);
      cacheTimer = setTimeout(updateOnline, 5200);
    }
  } else {
    fromCacheSince = 0;
    clearTimeout(cacheTimer);
  }
  updateOnline();
}
function updateOnline() {
  const off = !navigator.onLine || (fromCacheSince > 0 && Date.now() - fromCacheSince >= 5000);
  if (off === state.offline) return;
  state.offline = off;
  renderBanners();
}
window.addEventListener('online', updateOnline);
window.addEventListener('offline', updateOnline);

function startData() {
  // 상품 (목록 사진 포함)
  subs.push(FS.onSnapshot(FS.collection(db, 'products'), { includeMetadataChanges: true }, (snap) => {
    setFromCache(snap.metadata.fromCache);
    // 기기에 저장된 것이 없으면 서버에서 받을 때까지 기다림 (빈 목록을 잠깐 보여 주지 않도록)
    if (!state.productsReady && snap.empty && snap.metadata.fromCache) return;
    if (state.productsReady && !snap.docChanges().length) return;
    const ids = new Set();
    state.products = snap.docs.map((d) => {
      const { thumb, ...p } = d.data();
      ids.add(d.id);
      setThumb(d.id, p.photoAt || null, thumb && typeof thumb.toUint8Array === 'function' ? thumb.toUint8Array() : null);
      return { id: d.id, ...p, qty: isQty(p.qty) ? p.qty : 0, name: String(p.name || '') };
    });
    pruneThumbs(ids);
    const first = !state.productsReady;
    state.productsReady = true;
    if (state.detailId && !ids.has(state.detailId)) state.detailId = null;
    if (!snap.metadata.fromCache) clearOldBoxNumbers();
    onDataChanged(first);
    forgetHistory();
  }, (e) => console.warn('products', e)));

  // 스태프 목록 (이름만)
  subs.push(FS.onSnapshot(FS.collection(db, 'staff'), (snap) => {
    state.staff = snap.docs.map((d) => ({ id: d.id, name: String(d.data().name || ''), at: d.data().at || 0 }));
    if (state.screen === 'stafflist' || state.screen === 'home') renderMain();
  }, (e) => console.warn('staff', e)));
  ensureStaffSelf();

  // 설정 (마지막 백업, 관리자 넘기기 사용 여부, 기한 임박 일수)
  subs.push(FS.onSnapshot(FS.doc(db, 'meta', 'app'), (snap) => {
    const d = snap.exists() ? snap.data() : {};
    state.lastBackupAt = typeof d.lastBackupAt === 'number' ? d.lastBackupAt : null;
    state.handoverUsed = d.handoverUsed === true;
    const soonChanged = setSoonDays(d.soonDays);
    renderBanners();
    refreshAdmin();
    if (soonChanged && state.screen === 'stock') refreshStock();
  }, (e) => console.warn('meta', e)));
}

// 관리자 본인이 スタッフ一覧에 없으면 넣음 (첫 관리자는 Firebase 사이트에서 직접 만들어서 빠져 있음)
async function ensureStaffSelf() {
  const me = state.me;
  if (!me || !isAdmin()) return;
  try {
    const ref = FS.doc(db, 'staff', me.id);
    if (!(await FS.getDocFromServer(ref)).exists()) await FS.setDoc(ref, { name: me.name, at: Date.now() });
  } catch (e) {
    console.warn('staff self', e);
  }
}

// 2.0.3: 박스 번호 기능을 없앰. 예전 번호가 남은 상품이 있으면 관리자 기기에서 비움
let boxCleaning = false;
async function clearOldBoxNumbers() {
  if (boxCleaning || !isAdmin() || !navigator.onLine) return;
  const ids = state.products.filter((p) => p.box).map((p) => p.id);
  if (!ids.length) return;
  boxCleaning = true;
  try {
    await dbx.clearBoxNumbers(ids);
  } catch (e) {
    console.warn('box clear', e);
  } finally {
    boxCleaning = false;
  }
}

function onDataChanged(first) {
  renderBanners();
  if (state.screen === 'stock') {
    if (first) renderMain();
    else refreshStock();
  } else if (state.screen === 'home') {
    if (!modalOpen()) renderMain();
  } else if (state.screen === 'admin') {
    refreshAdmin();
  }
}

// ---------- 그 밖의 동작 ----------
let renderedDay = new Date().toDateString();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  // 날짜가 바뀌었으면 기한 표시를 다시 계산
  const today = new Date().toDateString();
  if (today !== renderedDay) {
    renderedDay = today;
    if (state.screen === 'stock') refreshStock();
    else if (!modalOpen()) renderMain();
  }
  updateOnline();
  renderBanners();
});

// 처음 화면 (로그인 상태를 확인하는 동안)
if (state.screen === 'boot') render();

// 개발 확인용 (맥 테스트에서만)
if (IS_TEST) window.__souko = { state, auth, db, FS, FA, closeAllModals };
