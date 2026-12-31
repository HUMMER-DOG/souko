// 데이터 읽기·쓰기 (2.0: Firebase Firestore)
// 상품·이력·멤버는 모두 Firebase에 있고, 모든 기기가 같은 데이터를 봅니다.
// 쓰기는 「트랜잭션」으로 해서, 인터넷이 없으면 쌓아 두지 않고 바로 실패합니다 (화면에 알림).
import { db, FS } from './fb.js';
import { state } from './core.js';
import { uid, ymd, randomId, isQty } from './util.js';
import { blobBytes } from './photo.js';
import { makeEmail } from './auth.js';

const col = (c) => FS.collection(db, c);
const ref = (c, id) => FS.doc(db, c, id);

export class WorkError extends Error {
  constructor(code, lineId) {
    super(code);
    this.code = code; // deleted | qty | over | gone | dup
    this.lineId = lineId;
  }
}
export class NetError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // offline | slow
  }
}

// 오래 걸리면 「slow」 (보통은 Firebase가 먼저 실패를 알려 줌)
function withTimeout(p, ms) {
  let timer;
  return Promise.race([
    p,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new NetError('slow')), ms); }),
  ]).finally(() => clearTimeout(timer));
}
const NET_CODES = ['unavailable', 'deadline-exceeded'];
function mapErr(e) {
  if (e && NET_CODES.includes(e.code)) return new NetError('offline');
  return e;
}
// 쓰기 묶음 실행 (한 번에 전부 되거나, 하나도 안 되거나)
export async function run(fn, { attempts = 5, ms = 45000 } = {}) {
  try {
    return await withTimeout(FS.runTransaction(db, fn, { maxAttempts: attempts }), ms);
  } catch (e) {
    throw mapErr(e);
  }
}

// ---------- 이력 ----------
export const dayKey = (ts) => ymd(ts);
function histEntry(type, p, before, after, at) {
  return {
    id: uid('h'), at, type,
    productId: p.id, productName: p.name,
    before, after, delta: after - before,
    unit: p.unit || 'pcs', // 기록 당시 단위
    memberId: state.me.id, memberName: state.me.name,
  };
}
// 그날의 이력 카드에 덧붙이기
function addToDay(tx, entries, at) {
  const day = dayKey(at);
  tx.set(ref('history', day), { day, entries: FS.arrayUnion(...entries), updatedAt: at }, { merge: true });
}
// 상품마다 최근 이력 5건 (상세 화면용)
const RECENT = 5;
const withRecent = (p, entries) => [...entries.slice().reverse(), ...(Array.isArray(p.recent) ? p.recent : [])].slice(0, RECENT);

// 기간(YYYY-MM-DD, 양 끝 포함)의 이력. from·to가 없으면 전체
export async function loadHistory(from, to) {
  let docs;
  if (from && from === to) {
    const s = await FS.getDoc(ref('history', from));
    docs = s.exists() ? [s] : [];
  } else {
    const cons = [];
    if (from) cons.push(FS.where('day', '>=', from));
    if (to) cons.push(FS.where('day', '<=', to));
    docs = (await FS.getDocs(FS.query(col('history'), ...cons))).docs;
  }
  const out = [];
  for (const s of docs) {
    const d = s.data();
    if (Array.isArray(d.entries)) out.push(...d.entries);
  }
  out.sort((a, b) => b.at - a.at);
  return out;
}

// ---------- 상품 ----------
async function photoData(photo) {
  if (!photo) return photo; // undefined(그대로) / null(삭제)
  const full = await blobBytes(photo.full);
  const thumb = await blobBytes(photo.thumb);
  return { full: FS.Bytes.fromUint8Array(full), thumb: FS.Bytes.fromUint8Array(thumb), size: full.length + thumb.length };
}

// 상품 등록 (처음 수량은 이력에 「新規登録」으로 남음)
export async function createProduct(fields, photo, qty) {
  const ph = await photoData(photo);
  const pref = FS.doc(col('products'));
  return run(async (tx) => {
    const now = Date.now();
    const entry = histEntry('create', { id: pref.id, name: fields.name, unit: fields.unit }, 0, qty, now);
    tx.set(pref, {
      name: fields.name,
      qty,
      unit: fields.unit || 'pcs',
      box: fields.box || '',
      price: fields.price,
      arrival: fields.arrival ?? null,
      expiry: fields.expiry,
      note: fields.note,
      thumb: ph ? ph.thumb : null,
      photoAt: ph ? now : null,
      photoSize: ph ? ph.size : 0,
      createdAt: now,
      updatedAt: now,
      updatedBy: state.me.name,
      zeroAt: qty === 0 ? now : null,
      recent: [entry],
      ...(fields.unshelved ? { unshelved: true } : {}), // 店頭未出し (2.0.8): 켠 상품에만 저장
    });
    if (ph) tx.set(ref('photos', pref.id), { full: ph.full, updatedAt: now });
    addToDay(tx, [entry], now);
    return pref.id;
  });
}

// photo: undefined = 그대로 / null = 삭제 / {full, thumb} = 교체
export async function updateProduct(id, fields, photo) {
  const ph = await photoData(photo);
  return run(async (tx) => {
    const pref = ref('products', id);
    const snap = await tx.get(pref);
    if (!snap.exists()) throw new WorkError('gone');
    const p = snap.data();
    const now = Date.now();
    const upd = { ...fields, updatedAt: now, updatedBy: state.me.name };
    if (!!p.unshelved === !!fields.unshelved) delete upd.unshelved; // 바뀔 때만 저장
    if (ph) {
      Object.assign(upd, { thumb: ph.thumb, photoAt: now, photoSize: ph.size });
      tx.set(ref('photos', id), { full: ph.full, updatedAt: now });
    } else if (ph === null) {
      Object.assign(upd, { thumb: null, photoAt: null, photoSize: 0 });
      if (p.photoAt) tx.delete(ref('photos', id));
    }
    tx.update(pref, upd);
  });
}

// 2.0.3: 박스 번호를 없앰 — 예전에 넣어 둔 번호를 비움 (관리자 기기에서 한 번)
export async function clearBoxNumbers(ids) {
  const b = FS.writeBatch(db);
  ids.slice(0, 400).forEach((id) => b.update(ref('products', id), { box: '' }));
  await withTimeout(b.commit(), 20000);
}

// 상품 삭제 (관리자만 — 보안 규칙이 확인). 이력은 남음
export function deleteProduct(id) {
  return run(async (tx) => {
    const pref = ref('products', id);
    const snap = await tx.get(pref);
    if (!snap.exists()) throw new WorkError('gone');
    const p = { id, ...snap.data() };
    const now = Date.now();
    tx.delete(pref);
    if (p.photoAt) tx.delete(ref('photos', id));
    addToDay(tx, [histEntry('delete', p, p.qty, 0, now)], now);
  });
}

// 큰 사진 (상세에서 사진을 누를 때만 읽음). 한 번 본 사진은 기기에 남아서 오프라인에서도 보임
const photoBytes = (s) => {
  const full = s.exists() ? s.data().full : null;
  return full && typeof full.toUint8Array === 'function' ? full.toUint8Array() : null;
};
// 한 번 본 큰 사진은 기기에 남아 있음 (Firebase 오프라인 캐시). 사진이 바뀌지 않았으면 다시 받지 않음
export async function getPhotoCached(id, photoAt) {
  try {
    const s = await FS.getDocFromCache(ref('photos', id));
    if (photoAt && s.exists() && s.data().updatedAt === photoAt) return photoBytes(s);
  } catch {
    /* 기기에 없음 */
  }
  return null;
}
export async function getPhoto(id) {
  return photoBytes(await withTimeout(FS.getDoc(ref('photos', id)), 15000));
}

// 작업 리스트를 한꺼번에 반영. 한 줄이라도 문제가 있으면 아무것도 바뀌지 않음.
// 서버의 최신 수량으로 다시 계산하므로, 두 사람이 동시에 출고해도 숫자가 맞습니다.
export function applyWorklist(lines) {
  const ids = [...new Set(lines.map((l) => l.productId))];
  return run(async (tx) => {
    const snaps = await Promise.all(ids.map((id) => tx.get(ref('products', id))));
    const prods = new Map();
    snaps.forEach((s, i) => prods.set(ids[i], s.exists() ? { id: s.id, ...s.data() } : null));
    const at = Date.now();
    const sim = new Map();
    const entries = [];
    const results = [];
    for (const ln of lines) {
      const p = prods.get(ln.productId);
      if (!p) throw new WorkError('deleted', ln.id);
      const before = sim.has(p.id) ? sim.get(p.id) : p.qty;
      let after;
      if (ln.type === 'adjust') {
        if (!isQty(ln.qty)) throw new WorkError('qty', ln.id);
        after = ln.qty;
      } else {
        if (!isQty(ln.qty) || ln.qty < 0.5) throw new WorkError('qty', ln.id);
        if (ln.type === 'out' && ln.qty > before) throw new WorkError('over', ln.id);
        after = ln.type === 'in' ? before + ln.qty : before - ln.qty;
      }
      if (after > 99999) throw new WorkError('qty', ln.id);
      sim.set(p.id, after);
      entries.push(histEntry(ln.type, p, before, after, at));
      results.push({ productId: p.id, name: p.name, unit: p.unit || 'pcs', type: ln.type, qty: ln.qty, before, after });
    }
    for (const [id, q] of sim) {
      const p = prods.get(id);
      const upd = {
        qty: q,
        updatedAt: at,
        updatedBy: state.me.name,
        recent: withRecent(p, entries.filter((e) => e.productId === id)),
        // 재고 0이 된 날 (출력용). 다시 들어오면 지움
        zeroAt: q === 0 ? (p.qty === 0 && p.zeroAt ? p.zeroAt : at) : null,
      };
      // 재고를 다 쓰면 입하일·소비기한·특기사항은 지움 (다시 입고할 때 편집에서 새로 입력). 사진·가격은 남김
      if (q === 0) Object.assign(upd, { arrival: null, expiry: null, box: '', note: '' });
      // 매장으로 꺼냈거나 창고가 비면 「店頭未出し」는 자동으로 꺼짐
      if (p.unshelved && (q === 0 || lines.some((l) => l.productId === id && l.type === 'out'))) upd.unshelved = false;
      tx.update(ref('products', id), upd);
    }
    addToDay(tx, entries, at);
    return results;
  });
}

// ---------- 멤버 (관리자 페이지) ----------
// 같은 이름(로그인 이름)이 이미 있는지
export async function loginTaken(key) {
  const s = await withTimeout(FS.getDocFromServer(ref('logins', key)), 15000).catch((e) => { throw mapErr(e); });
  return s.exists();
}

// 입사: 명단(비밀번호 미설정) + 로그인 이름 + 스태프 목록
export function hireMember(name, key) {
  const id = randomId(8);
  const email = makeEmail(id, randomId(6));
  const now = Date.now();
  return run(async (tx) => {
    tx.set(ref('members', id), { name, nameKey: key, role: 'member', state: 'pending', email, adminUntil: null, createdAt: now });
    tx.set(ref('logins', key), { email, state: 'pending' });
    tx.set(ref('staff', id), { name, at: now });
  }, { attempts: 2, ms: 20000 });
}

// 비밀번호 초기화: 새 내부 주소 + 「비밀번호 미설정」 → 그 사람이 쓰던 기기는 바로 로그아웃
export function resetMember(m) {
  const email = makeEmail(m.id, randomId(6));
  return run(async (tx) => {
    tx.update(ref('members', m.id), { email, state: 'pending' });
    tx.set(ref('logins', m.nameKey), { email, state: 'pending' });
  }, { attempts: 2, ms: 20000 });
}

// 퇴사: 명단·로그인 이름·스태프 목록에서 지움 (이력의 이름은 남음)
export function leaveMember(m) {
  return run(async (tx) => {
    tx.delete(ref('members', m.id));
    tx.delete(ref('logins', m.nameKey));
    tx.delete(ref('staff', m.id));
  }, { attempts: 2, ms: 20000 });
}

// 30분 관리자 주기(until: ms) / 끝내기(null)
export function setAdminUntil(id, until) {
  return run(async (tx) => {
    tx.update(ref('members', id), { adminUntil: until ? FS.Timestamp.fromMillis(until) : null });
  }, { attempts: 2, ms: 20000 });
}

// 관리자로 하기(true) / 일반으로 되돌리기(false). 관리자만, 자기 자신은 안 됨
// 두 관리자가 동시에 서로를 내려도 한쪽만 되도록 내 문서도 같이 확인함
export function setPermanentAdmin(id, on) {
  return run(async (tx) => {
    const mine = await tx.get(ref('members', state.me.id));
    const target = await tx.get(ref('members', id));
    if (!mine.exists() || mine.data().role !== 'admin' || !target.exists()) throw Object.assign(new Error('role'), { code: 'permission-denied' });
    tx.update(ref('members', id), { role: on ? 'admin' : 'member', adminUntil: null });
  }, { attempts: 3, ms: 20000 });
}

export function setLastBackup(ts) {
  return run(async (tx) => {
    tx.set(ref('meta', 'app'), { lastBackupAt: ts }, { merge: true });
  }, { attempts: 2, ms: 20000 });
}

// 기한 임박 기준 일수 (관리자)
export function setSoonDaysAll(n) {
  return run(async (tx) => {
    tx.set(ref('meta', 'app'), { soonDays: n }, { merge: true });
  }, { attempts: 2, ms: 20000 });
}
