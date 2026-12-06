// 로그인 (2.0)
// 멤버는 카타카나 이름 + 비밀번호로 로그인합니다. Firebase 로그인에는 이메일이 필요해서,
// 앱이 멤버마다 보이지 않는 내부용 주소 「<멤버ID>-<세대>@souko.invalid」를 씁니다 (메일은 보내지 않음).
// 비밀번호 초기화 때마다 세대가 바뀌어서, 예전 비밀번호로 로그인한 기기는 바로 막힙니다.
import { auth, db, FA, FS } from './fb.js';
import { nameKey, badName } from './util.js';

export const DOMAIN = 'souko.invalid';
export const idOf = (email) => String(email || '').split('@')[0].split('-')[0];
export const makeEmail = (id, gen) => `${id}-${gen}@${DOMAIN}`;
export const MIN_PW = 6;

export class LoginError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // bad | offline | tooMany | weak
  }
}

// 「自動ログイン」 체크 상태 (기기마다 기억)
const AUTO_KEY = 'souko.autoLogin';
export function getAutoLogin() {
  try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch { return true; }
}
export function setAutoLogin(v) {
  try { localStorage.setItem(AUTO_KEY, v ? '1' : '0'); } catch { /* 저장 못 해도 계속 */ }
}

function netCode(e) {
  const c = e && e.code;
  if (c === 'auth/network-request-failed' || c === 'unavailable' || c === 'deadline-exceeded') return 'offline';
  if (c === 'auth/too-many-requests') return 'tooMany';
  return null;
}

// 1단계: 이름 확인 (없는 이름·퇴사한 이름은 「bad」)
export async function lookup(name) {
  const key = nameKey(name);
  if (!key || badName(key) || key.length > 40) throw new LoginError('bad');
  if (!navigator.onLine) throw new LoginError('offline');
  let snap;
  try {
    snap = await FS.getDocFromServer(FS.doc(db, 'logins', key));
  } catch (e) {
    console.warn(e);
    throw new LoginError(netCode(e) || (e && e.code === 'permission-denied' ? 'bad' : 'offline'));
  }
  if (!snap.exists()) throw new LoginError('bad');
  const d = snap.data();
  if (typeof d.email !== 'string' || !d.email.endsWith('@' + DOMAIN)) throw new LoginError('bad');
  return { key, email: d.email, state: d.state === 'pending' ? 'pending' : 'active', name: String(name).trim() };
}

async function usePersistence(remember) {
  await FA.setPersistence(auth, remember ? FA.indexedDBLocalPersistence : FA.browserSessionPersistence);
}

// 2단계: 비밀번호로 로그인
export async function signIn(info, password, remember) {
  await usePersistence(remember);
  try {
    await FA.signInWithEmailAndPassword(auth, info.email, password);
  } catch (e) {
    throw new LoginError(netCode(e) || 'bad');
  }
}

// 첫 로그인: 계정 만들기 → 명단에 「사용 중」으로 등록
export async function firstLogin(info, password, remember) {
  await usePersistence(remember);
  try {
    await FA.createUserWithEmailAndPassword(auth, info.email, password);
  } catch (e) {
    const n = netCode(e);
    if (n) throw new LoginError(n);
    if (e && e.code === 'auth/weak-password') throw new LoginError('weak');
    // 계정이 이미 있음 (지난번 등록이 중간에 끊긴 경우) → 같은 비밀번호로 로그인해 봄
    try {
      await FA.signInWithEmailAndPassword(auth, info.email, password);
    } catch (e2) {
      throw new LoginError(netCode(e2) || 'bad');
    }
  }
  try {
    await claim(info);
  } catch (e) {
    // 로그인은 된 상태. 등록은 다음 로그인 때 다시 함
    console.warn('claim', e);
  }
}

// 명단·로그인 이름을 「비밀번호 미설정 → 사용 중」으로 (본인만 가능, 보안 규칙이 확인)
export function claim(info) {
  const id = idOf(info.email);
  return FS.runTransaction(db, async (tx) => {
    tx.update(FS.doc(db, 'members', id), { state: 'active' });
    tx.update(FS.doc(db, 'logins', info.key), { state: 'active' });
  }, { maxAttempts: 2 });
}

export const logout = () => FA.signOut(auth);
