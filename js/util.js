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
// expired: 기한 지남 / soon: 기한까지 3개월 미만 / ok
export const SOON_MONTHS = 3;
export function expiryStatus(expiry) {
  const n = daysUntil(expiry);
  if (n == null || Number.isNaN(n)) return null;
  if (n < 0) return { kind: 'expired', days: n };
  const now = new Date();
  const limit = dayNumber(now.getFullYear(), now.getMonth() + 1 + SOON_MONTHS, now.getDate()) - todayNumber(now);
  if (n < limit) return { kind: 'soon', days: n };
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
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + 'KB';
  return (n / 1024 / 1024).toFixed(1) + 'MB';
}

export const isTouchDevice = () => navigator.maxTouchPoints > 1;
export const isStandalone = () =>
  window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
export const isAppleTouch = () =>
  isTouchDevice() && /iPad|iPhone|iPod|Macintosh/.test(navigator.userAgent);
