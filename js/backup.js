// 백업 내보내기 / 불러오기
// 파일 하나(souko-backup-YYYY-MM-DD_HH-mm.json)에 제품·사진·이력·스태프·언어 설정 등 전부를 담습니다.
import * as db from './db.js';
import { getLang } from './i18n.js';
import { isoLocal, fileStamp } from './util.js';
import { blobToBase64, base64ToBlob, makeThumb } from './photo.js';

export const APP_ID = 'souko';
export const FORMAT = 1;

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

// ---------- 내보내기 ----------
export async function buildBackup() {
  const all = await db.exportAll();
  const now = Date.now();
  const photos = [];
  for (const p of all.photos) {
    photos.push({ id: p.id, type: p.full.type || 'image/jpeg', data: await blobToBase64(p.full) });
  }
  const meta = Object.fromEntries(all.meta.map((m) => [m.key, m.value]));
  const data = {
    settings: { lang: getLang() },
    products: all.products,
    photos,
    history: all.history,
    staff: all.staff,
    drafts: all.drafts,
    worklist: Array.isArray(meta.worklist) ? meta.worklist : [],
  };
  const json = JSON.stringify(data);
  const checksum = 'sha256:' + (await sha256Hex(json));
  const counts = {
    products: data.products.length,
    photos: photos.length,
    history: data.history.length,
    staff: data.staff.length,
    drafts: data.drafts.length,
  };
  const text =
    `{"app":"${APP_ID}","format":${FORMAT},"exportedAt":${JSON.stringify(isoLocal(now))},` +
    `"counts":${JSON.stringify(counts)},"checksum":"${checksum}","data":${json}}`;
  const blob = new Blob([text], { type: 'application/json' });
  return { blob, filename: `souko-backup-${fileStamp(now)}.json`, exportedAt: now, counts, size: blob.size };
}

// 아이패드: 저장 창(공유 시트) → 「ファイルに保存」 / 그 밖의 기기: 다운로드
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
const isId = (v) => isStr(v) && v.length > 0 && v.length < 200;
const isInt0 = (v) => Number.isInteger(v) && v >= 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LINE_TYPES = ['in', 'out', 'adjust'];
const HIST_TYPES = ['in', 'out', 'adjust', 'create', 'delete'];
const UNIT_KEYS = ['pcs', 'box', 'bag', 'pack', 'bottle'];
const okUnit = (u) => u === undefined || UNIT_KEYS.includes(u);

const vProduct = (p) => p && isId(p.id) && isStr(p.name) && p.name.trim() !== '' && isInt0(p.qty) &&
  (p.price === null || isInt0(p.price)) && (p.expiry === null || (isStr(p.expiry) && DATE.test(p.expiry))) &&
  isStr(p.note) && (p.photoId === null || isId(p.photoId)) && isNum(p.createdAt) && isNum(p.updatedAt) && okUnit(p.unit) &&
  (p.box === undefined || (isStr(p.box) && p.box.length <= 40));
const vPhoto = (p) => p && isId(p.id) && isStr(p.type) && p.type.startsWith('image/') && isStr(p.data) && p.data.length > 0;
const vHist = (h) => h && isId(h.id) && isNum(h.at) && HIST_TYPES.includes(h.type) && isId(h.productId) &&
  isStr(h.productName) && Number.isInteger(h.delta) && isInt0(h.before) && isInt0(h.after) &&
  isStr(h.staffId) && isStr(h.staffName) && okUnit(h.unit);
const vStaff = (s) => s && isId(s.id) && isStr(s.name) && s.name.trim() !== '' && isNum(s.order);
const vLine = (l) => l && isId(l.id) && isId(l.productId) && LINE_TYPES.includes(l.type) &&
  (l.qty === null || isInt0(l.qty)) && (l.name === undefined || isStr(l.name));
const vDraft = (d) => d && isId(d.id) && isNum(d.savedAt) && (d.staffName === null || isStr(d.staffName)) &&
  Array.isArray(d.lines) && d.lines.every(vLine);

function checkList(name, list, valid) {
  if (!Array.isArray(list)) throw new BackupError('invalid', name);
  const ids = new Set();
  list.forEach((x, i) => {
    if (!valid(x)) throw new BackupError('invalid', `${name}[${i + 1}]`);
    if (ids.has(x.id)) throw new BackupError('invalid', `${name}[${i + 1}]`);
    ids.add(x.id);
  });
  return ids;
}

// 파일을 검사해서 복원할 내용을 준비합니다. 이 단계에서는 현재 데이터를 건드리지 않습니다.
export async function readBackup(file, onProgress) {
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
  if (obj.format > FORMAT) throw new BackupError('newer');

  const hash = await sha256Hex(JSON.stringify(obj.data));
  if (obj.checksum !== 'sha256:' + hash) throw new BackupError('checksum');

  const d = obj.data;
  const drafts = d.drafts == null ? [] : d.drafts;
  const worklist = d.worklist == null ? [] : d.worklist;
  checkList('products', d.products, vProduct);
  const photoIds = checkList('photos', d.photos, vPhoto);
  checkList('history', d.history, vHist);
  checkList('staff', d.staff, vStaff);
  checkList('drafts', drafts, vDraft);
  checkList('worklist', worklist, vLine);

  const c = obj.counts || {};
  if (c.products !== d.products.length || c.photos !== d.photos.length || c.history !== d.history.length ||
      c.staff !== d.staff.length || (c.drafts ?? drafts.length) !== drafts.length) {
    throw new BackupError('counts');
  }
  d.products.forEach((p, i) => {
    if (p.photoId && !photoIds.has(p.photoId)) throw new BackupError('invalid', `products[${i + 1}].photo`);
  });
  const lang = d.settings && d.settings.lang === 'ko' ? 'ko' : 'ja';
  const exportedAt = Date.parse(obj.exportedAt);
  if (!Number.isFinite(exportedAt)) throw new BackupError('invalid', 'exportedAt');

  // 사진: 실제로 열리는지 확인하면서 목록용 작은 사진을 다시 만듦
  const photos = [];
  for (let i = 0; i < d.photos.length; i++) {
    const p = d.photos[i];
    let full;
    let thumb;
    try {
      full = base64ToBlob(p.data, p.type);
      thumb = await makeThumb(full);
    } catch {
      throw new BackupError('photo', String(i + 1));
    }
    photos.push({ id: p.id, full, thumb });
    if (onProgress) onProgress(i + 1, d.photos.length);
  }

  return {
    exportedAt,
    lang,
    counts: { products: d.products.length, photos: photos.length, history: d.history.length, staff: d.staff.length },
    records: {
      products: d.products,
      photos,
      history: d.history,
      staff: d.staff,
      drafts,
      meta: [
        { key: 'worklist', value: worklist },
        { key: 'lastBackupAt', value: exportedAt },
      ],
    },
  };
}

export function applyRestore(prep) {
  return db.replaceAll(prep.records);
}
