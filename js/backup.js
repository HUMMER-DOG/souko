// 백업 내보내기 / 불러오기 (2.0, 파일 형식 2)
// 파일 하나(souko-backup-YYYY-MM-DD_HH-mm.json)에 상품·사진·이력(하루치 묶음)·멤버 명단·언어 설정을 담습니다.
// 비밀번호는 Firebase가 따로 보관해서 백업에 들어가지 않습니다 (명단만 들어감).
import { db, FS } from './fb.js';
import { state } from './core.js';
import { run } from './db.js';
import { idOf, DOMAIN } from './auth.js';
import { getLang } from './i18n.js';
import { isoLocal, fileStamp, bytesToBase64, base64ToBytes, isQty } from './util.js';

export const APP_ID = 'souko';
export const FORMAT = 2;

export class BackupError extends Error {
  constructor(code, detail = '') {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

async function sha256Hex(str) {
  if (!globalThis.crypto || !crypto.subtle) throw new BackupError('noCrypto');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

const col = (c) => FS.collection(db, c);
const ref = (c, id) => FS.doc(db, c, id);
const u8 = (b) => (b && typeof b.toUint8Array === 'function' ? b.toUint8Array() : null);

// 서버에서 최신 상태를 통째로 읽기 (관리자만 가능)
async function readServer() {
  const [p, ph, h, m, s] = await Promise.all(['products', 'photos', 'history', 'members', 'staff'].map((c) => FS.getDocsFromServer(col(c))));
  return { products: p.docs, photos: ph.docs, history: h.docs, members: m.docs, staff: s.docs };
}

// ---------- 내보내기 ----------
export async function buildBackup() {
  const sv = await readServer();
  const now = Date.now();
  const fullById = new Map(sv.photos.map((d) => [d.id, u8(d.data().full)]));
  const products = [];
  const photos = [];
  for (const d of sv.products) {
    const p = d.data();
    const thumb = p.photoAt ? u8(p.thumb) : null;
    products.push({
      id: d.id,
      name: p.name,
      qty: p.qty,
      unit: p.unit || 'pcs',
      box: p.box || '',
      price: p.price ?? null,
      arrival: p.arrival || null,
      expiry: p.expiry || null,
      note: p.note || '',
      photo: !!thumb,
      createdAt: p.createdAt || 0,
      updatedAt: p.updatedAt || 0,
      updatedBy: p.updatedBy || '',
      zeroAt: p.zeroAt ?? null,
      recent: Array.isArray(p.recent) ? p.recent : [],
      ...(p.unshelved === true ? { unshelved: true } : {}),
    });
    if (thumb) {
      const full = fullById.get(d.id) || thumb;
      photos.push({ id: d.id, type: 'image/jpeg', data: bytesToBase64(full), thumb: bytesToBase64(thumb) });
    }
  }
  const history = sv.history
    .map((d) => ({ day: d.id, entries: Array.isArray(d.data().entries) ? d.data().entries : [] }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));
  const members = sv.members.map((d) => {
    const m = d.data();
    return { id: d.id, name: m.name, nameKey: m.nameKey, role: m.role, state: m.state, email: m.email, createdAt: m.createdAt || 0 };
  });
  const data = { settings: { lang: getLang() }, products, photos, history, members };
  const json = JSON.stringify(data);
  const checksum = 'sha256:' + (await sha256Hex(json));
  const counts = {
    products: products.length,
    photos: photos.length,
    history: history.length,
    entries: history.reduce((n, x) => n + x.entries.length, 0),
    members: members.length,
  };
  const text =
    `{"app":"${APP_ID}","format":${FORMAT},"exportedAt":${JSON.stringify(isoLocal(now))},` +
    `"counts":${JSON.stringify(counts)},"checksum":"${checksum}","data":${json}}`;
  const blob = new Blob([text], { type: 'application/json' });
  return { blob, filename: `souko-backup-${fileStamp(now)}.json`, exportedAt: now, counts, size: blob.size };
}

// 아이패드·아이폰: 저장 창(공유 시트) → 「ファイルに保存」 / 그 밖의 기기: 다운로드
// 반드시 버튼을 누른 그 처리 안에서 바로 불러야 합니다 (공유 시트 제한).
export async function saveBackupFile(prep) {
  if (navigator.maxTouchPoints > 1 && typeof navigator.canShare === 'function') {
    let file = new File([prep.blob], prep.filename, { type: 'application/json' });
    if (!navigator.canShare({ files: [file] })) {
      file = new File([prep.blob], prep.filename, { type: 'text/plain' });
      if (!navigator.canShare({ files: [file] })) file = null;
    }
    if (file) {
      try {
        await navigator.share({ files: [file] });
        return 'shared';
      } catch (e) {
        if (e && e.name === 'AbortError') return 'cancelled';
        // 그 밖의 오류는 다운로드로 대체
      }
    }
  }
  const url = URL.createObjectURL(prep.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = prep.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}

// ---------- 불러오기: 검사 ----------
const isStr = (v) => typeof v === 'string';
const isId = (v) => isStr(v) && v.length > 0 && v.length < 200 && !v.includes('/');
const isInt0 = (v) => Number.isInteger(v) && v >= 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HIST_TYPES = ['in', 'out', 'adjust', 'create', 'delete'];
const UNIT_KEYS = ['pcs', 'box', 'bag', 'pack', 'bottle'];
const EMAIL = new RegExp(`^[a-z0-9]+-[a-z0-9]+@${DOMAIN.replace('.', '[.]')}$`);

const vProduct = (p) => p && isId(p.id) && isStr(p.name) && p.name.trim() !== '' && p.name.length <= 80 &&
  isQty(p.qty) && p.qty <= 99999 && UNIT_KEYS.includes(p.unit) && isStr(p.box) && p.box.length <= 40 &&
  (p.price === null || isInt0(p.price)) && (p.expiry === null || (isStr(p.expiry) && DATE.test(p.expiry))) &&
  (p.arrival == null || (isStr(p.arrival) && DATE.test(p.arrival))) &&
  (p.unshelved === undefined || typeof p.unshelved === 'boolean') &&
  isStr(p.note) && typeof p.photo === 'boolean' && isNum(p.createdAt) && isNum(p.updatedAt) &&
  isStr(p.updatedBy) && (p.zeroAt === null || isNum(p.zeroAt)) && Array.isArray(p.recent) && p.recent.length <= 20;
const vPhoto = (p) => p && isId(p.id) && isStr(p.type) && p.type.startsWith('image/') &&
  isStr(p.data) && p.data.length > 0 && isStr(p.thumb) && p.thumb.length > 0;
const vEntry = (h) => h && isStr(h.id) && isNum(h.at) && HIST_TYPES.includes(h.type) && isStr(h.productId) &&
  isStr(h.productName) && isNum(h.delta) && Number.isInteger(h.delta * 2) && isQty(h.before) && isQty(h.after) &&
  isStr(h.memberId) && isStr(h.memberName) && (h.unit === undefined || UNIT_KEYS.includes(h.unit));
const vDay = (d) => d && isStr(d.day) && DATE.test(d.day) && Array.isArray(d.entries) && d.entries.every(vEntry);
const vMember = (m) => m && isStr(m.id) && /^[a-z0-9]+$/.test(m.id) && isStr(m.name) && m.name.trim() !== '' &&
  m.name.length <= 30 && isStr(m.nameKey) && m.nameKey !== '' && !m.nameKey.includes('/') &&
  ['admin', 'member'].includes(m.role) && ['pending', 'active'].includes(m.state) &&
  isStr(m.email) && EMAIL.test(m.email) && idOf(m.email) === m.id && isNum(m.createdAt);

function checkList(name, list, valid, key = 'id') {
  if (!Array.isArray(list)) throw new BackupError('invalid', name);
  const ids = new Set();
  list.forEach((x, i) => {
    if (!valid(x)) throw new BackupError('invalid', `${name}[${i + 1}]`);
    if (ids.has(x[key])) throw new BackupError('invalid', `${name}[${i + 1}]`);
    ids.add(x[key]);
  });
  return ids;
}

const MAX_FULL = 900000;
const MAX_THUMB = 150000;
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

// 파일을 검사해서 복원할 내용을 준비합니다. 이 단계에서는 현재 데이터를 건드리지 않습니다.
export async function readBackup(file) {
  let text;
  try {
    text = await file.text();
  } catch {
    throw new BackupError('read');
  }
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new BackupError('notJson');
  }
  if (!obj || typeof obj !== 'object' || obj.app !== APP_ID || !obj.data || typeof obj.data !== 'object') {
    throw new BackupError('notBackup');
  }
  if (!Number.isInteger(obj.format) || obj.format < 1) throw new BackupError('notBackup');
  if (obj.format < FORMAT) throw new BackupError('old');
  if (obj.format > FORMAT) throw new BackupError('newer');

  const hash = await sha256Hex(JSON.stringify(obj.data));
  if (obj.checksum !== 'sha256:' + hash) throw new BackupError('checksum');

  const d = obj.data;
  checkList('products', d.products, vProduct);
  const photoIds = checkList('photos', d.photos, vPhoto);
  checkList('history', d.history, vDay, 'day');
  checkList('members', d.members, vMember);
  const keys = new Set();
  d.members.forEach((m, i) => {
    if (keys.has(m.nameKey)) throw new BackupError('invalid', `members[${i + 1}]`);
    keys.add(m.nameKey);
  });

  const c = obj.counts || {};
  if (c.products !== d.products.length || c.photos !== d.photos.length || c.history !== d.history.length ||
      c.members !== d.members.length) {
    throw new BackupError('counts');
  }
  d.products.forEach((p, i) => {
    if (p.photo && !photoIds.has(p.id)) throw new BackupError('invalid', `products[${i + 1}].photo`);
  });
  const lang = d.settings && d.settings.lang === 'ko' ? 'ko' : 'ja';
  const exportedAt = Date.parse(obj.exportedAt);
  if (!Number.isFinite(exportedAt)) throw new BackupError('invalid', 'exportedAt');

  // 사진: 글자(base64)를 바이트로 되돌리면서 깨졌는지·너무 큰지 확인
  const photos = new Map();
  d.photos.forEach((p, i) => {
    let full;
    let thumb;
    try {
      full = base64ToBytes(p.data);
      thumb = base64ToBytes(p.thumb);
    } catch {
      throw new BackupError('photo', String(i + 1));
    }
    if (!isJpeg(full) || !isJpeg(thumb) || full.length > MAX_FULL || thumb.length > MAX_THUMB) {
      throw new BackupError('photo', String(i + 1));
    }
    photos.set(p.id, { full, thumb });
  });

  return {
    exportedAt,
    lang,
    counts: {
      products: d.products.length,
      photos: photos.size,
      history: d.history.length,
      entries: d.history.reduce((n, x) => n + x.entries.length, 0),
      members: d.members.length,
    },
    data: d,
    photos,
  };
}

// ---------- 불러오기: 서버 데이터를 백업 내용으로 교체 (관리자만) ----------
// 한 번에 보낼 수 있는 양에 한도가 있어서 여러 번에 나눠 보냅니다.
const CHUNK_BYTES = 5 * 1024 * 1024; // 한도 10MiB (전송할 때 글자로 바뀌어 커지므로 여유 있게)
const CHUNK_OPS = 400;

function chunk(ops, maxOps = CHUNK_OPS) {
  const out = [];
  let cur = [];
  let size = 0;
  for (const op of ops) {
    if (cur.length && (cur.length + op.n > maxOps || size + op.size > CHUNK_BYTES)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(op);
    size += op.size;
  }
  if (cur.length) out.push(cur);
  return out;
}

// op = { n: 쓰기 수, size: 대략 크기, apply(tx) }
const setOp = (r, data, size) => ({ n: 1, size: size || 2000, apply: (tx) => tx.set(r, data) });
const delOp = (r) => ({ n: 1, size: 200, apply: (tx) => tx.delete(r) });

export async function applyRestore(prep, lastBackupAt, onProgress) {
  const me = state.me;
  const d = prep.data;
  const sv = await readServer();
  const now = Date.now();
  const ops = [];

  // 상품 + 큰 사진
  const keepProducts = new Set(d.products.map((p) => p.id));
  for (const p of d.products) {
    const ph = p.photo ? prep.photos.get(p.id) : null;
    const { id, photo, ...rest } = p;
    ops.push(setOp(ref('products', id), {
      ...rest,
      thumb: ph ? FS.Bytes.fromUint8Array(ph.thumb) : null,
      photoAt: ph ? now : null,
      photoSize: ph ? ph.full.length + ph.thumb.length : 0,
    }, 3000 + (ph ? ph.thumb.length : 0)));
    if (ph) ops.push(setOp(ref('photos', id), { full: FS.Bytes.fromUint8Array(ph.full), updatedAt: now }, ph.full.length + 200));
  }
  for (const s of sv.products) if (!keepProducts.has(s.id)) ops.push(delOp(ref('products', s.id)));
  const keepPhotos = new Set(d.products.filter((p) => p.photo).map((p) => p.id));
  for (const s of sv.photos) if (!keepPhotos.has(s.id)) ops.push(delOp(ref('photos', s.id)));

  // 이력 (하루치 묶음)
  const keepDays = new Set(d.history.map((h) => h.day));
  for (const h of d.history) {
    ops.push(setOp(ref('history', h.day), { day: h.day, entries: h.entries, updatedAt: now }, JSON.stringify(h.entries).length + 200));
  }
  for (const s of sv.history) if (!keepDays.has(s.id)) ops.push(delOp(ref('history', s.id)));

  // 스태프 목록 (나와 지금의 다른 관리자는 그대로)
  const admins = sv.members.filter((s) => s.id === me.id || s.data().role === 'admin');
  const adminIds = new Set([me.id, ...admins.map((s) => s.id)]);
  const adminKeys = new Set([me.nameKey, ...admins.map((s) => s.data().nameKey)]);
  const others = d.members.filter((m) => !adminIds.has(m.id) && !adminKeys.has(m.nameKey));
  const keepStaff = new Set([...adminIds, ...others.map((m) => m.id)]);
  for (const m of others) ops.push(setOp(ref('staff', m.id), { name: m.name, at: m.createdAt || now }));
  for (const s of sv.staff) if (!keepStaff.has(s.id)) ops.push(delOp(ref('staff', s.id)));

  const groups = chunk(ops);

  // 멤버 명단 + 로그인 이름: 한 사람씩 짝으로 (보안 규칙이 같은 묶음 안에서 짝을 확인함)
  const memberOps = [];
  const keepIds = new Set(others.map((m) => m.id));
  const keepKeys = new Set(others.map((m) => m.nameKey));
  for (const s of sv.members) {
    if (adminIds.has(s.id) || keepIds.has(s.id)) continue;
    const key = s.data().nameKey;
    const pair = [delOp(ref('members', s.id))];
    if (key && !keepKeys.has(key) && !adminKeys.has(key)) pair.push(delOp(ref('logins', key)));
    memberOps.push({ n: pair.length, size: 400, apply: (tx) => pair.forEach((o) => o.apply(tx)) });
  }
  for (const m of others) {
    memberOps.push({
      n: 2,
      size: 1000,
      apply: (tx) => {
        tx.set(ref('members', m.id), {
          name: m.name, nameKey: m.nameKey, role: 'member', state: m.state, email: m.email, adminUntil: null, createdAt: m.createdAt,
        });
        tx.set(ref('logins', m.nameKey), { email: m.email, state: m.state });
      },
    });
  }
  groups.push(...chunk(memberOps, 10));

  const total = groups.length + 1;
  let done = 0;
  for (const g of groups) {
    await run(async (tx) => { g.forEach((op) => op.apply(tx)); }, { attempts: 3, ms: 60000 });
    done++;
    if (onProgress) onProgress(done, total);
  }
  await run(async (tx) => {
    tx.set(ref('meta', 'app'), { lastBackupAt }, { merge: true });
  }, { attempts: 3, ms: 30000 });
  if (onProgress) onProgress(total, total);
}
