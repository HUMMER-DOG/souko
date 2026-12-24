// 공통 도우미: 날짜 표기(YYYY/M/D), 검색용 정규화, ID 생성 등

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function uid(prefix) {
  let r = '';
  if (globalThis.crypto && crypto.getRandomValues) {
    r = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('');
  } else {
    r = Math.random().toString(16).slice(2, 10);
  }
  return `${prefix}_${Date.now().toString(36)}${r}`;
}

export const pad2 = (n) => String(n).padStart(2, '0');

// 날짜는 언어와 상관없이 YYYY/M/D
export function fmtDate(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number);
    return `${y}/${m}/${d}`;
  }
  const dt = new Date(v);
  return `${dt.getFullYear()}/${dt.getMonth() + 1}/${dt.getDate()}`;
}
export function fmtTime(v) {
  const d = new Date(v);
  return `${d.getHours()}:${pad2(d.getMinutes())}`;
}
export const fmtDateTime = (v) => `${fmtDate(v)} ${fmtTime(v)}`;

const dayNumber = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 86400000);
export function todayNumber(now = new Date()) {
  return dayNumber(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
export function daysUntil(expiry) {
  if (!expiry) return null;
  const [y, m, d] = expiry.split('-').map(Number);
  return dayNumber(y, m, d) - todayNumber();
}
// 기한 임박 기준 일수 (2.0.7부터 관리자 페이지에서 바꿈. 가게 전체가 같은 값 — meta/app 의 soonDays)
export const SOON_DEFAULT = 90;
export const SOON_MAX = 365;
let soonDays = SOON_DEFAULT;
export const getSoonDays = () => soonDays;
// 이상한 값이면 기본 90일. 값이 바뀌었으면 true
export function setSoonDays(v) {
  const n = Number.isInteger(v) && v >= 1 && v <= SOON_MAX ? v : SOON_DEFAULT;
  const diff = n !== soonDays;
  soonDays = n;
  return diff;
}
// expired: 기한 지남 / soon: 남은 날이 기준 일수 이하 / ok
export function expiryStatus(expiry) {
  const n = daysUntil(expiry);
  if (n == null || Number.isNaN(n)) return null;
  if (n < 0) return { kind: 'expired', days: n };
  if (n <= soonDays) return { kind: 'soon', days: n };
  return { kind: 'ok', days: n };
}

// 검색용: 전각/반각, 가타카나/히라가나, 대소문자 차이를 무시
export function normalize(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

export const yen = (n) => (n == null ? '' : '¥' + Number(n).toLocaleString('ja-JP'));

// 전각 숫자도 받아서 정수로. 비어 있으면 null
export function toInt(v, max = 9999999) {
  const s = String(v ?? '').normalize('NFKC').replace(/[^\d]/g, '');
  if (s === '') return null;
  return Math.min(parseInt(s, 10), max);
}

// 수량 (2.0.2부터 0.5 단위): 전각도 받고, 가장 가까운 0.5로 맞춤. 비어 있으면 null
export const QTY_STEP = 0.5;
export function toQty(v, max = 99999) {
  const s = String(v ?? '').normalize('NFKC').replace(/[^\d.]/g, '');
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  return Math.min(Math.round(n * 2) / 2, max);
}
// 0 이상이고 0.5 단위인 수
export const isQty = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && Number.isInteger(v * 2);

export function isoLocal(ts) {
  const d = new Date(ts);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${sign}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`;
}
// 'YYYY-MM-DD' (기기 시간 기준) — 날짜 입력 칸용
export function ymd(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
// souko-backup-2026-12-03_22-50.json 의 날짜·시각 부분
export function fileStamp(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}-${pad2(d.getMinutes())}`;
}
export function fmtBytes(n) {
  if (!n) return '0KB';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + 'KB';
  return (n / 1024 / 1024).toFixed(1) + 'MB';
}

// 로그인 이름 비교용 (2.0): 전각/반각·띄어쓰기 무시, 히라가나는 가타카나로, 영문은 소문자
// 예) 「ヤマダ」「ﾔﾏﾀﾞ」「やまだ」「ヤ マ ダ」 → 모두 「ヤマダ」
export function nameKey(s) {
  return String(s || '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .toLowerCase();
}
// 이름으로 쓸 수 없는 글자 (Firebase 문서 이름 제한)
export const badName = (s) => /[/\\.#$[\]]/.test(s) || /^__.*__$/.test(s);

// 영어 소문자+숫자로 된 무작위 문자열 (멤버 ID·로그인 세대 번호)
export function randomId(len = 8) {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = abc[bytes[0] % 26]; // 첫 글자는 영어
  for (let i = 1; i < len; i++) s += abc[bytes[i] % abc.length];
  return s;
}

// 사진 바이트 ↔ 글자(base64) — 백업 파일용
export function bytesToBase64(u8) {
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function base64ToBytes(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

export const isTouchDevice = () => navigator.maxTouchPoints > 1;
export const isStandalone = () =>
  window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
export const isAppleTouch = () =>
  isTouchDevice() && /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);
