// IndexedDB: 모든 데이터와 사진은 이 아이패드 브라우저 안에만 저장됩니다.
import { uid } from './util.js';

const DB_NAME = 'hoheto-stock';
const DB_VERSION = 1;
export const STORES = ['products', 'photos', 'history', 'staff', 'drafts', 'meta'];

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('products')) db.createObjectStore('products', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('history')) {
        const s = db.createObjectStore('history', { keyPath: 'id' });
        s.createIndex('productId', 'productId');
        s.createIndex('at', 'at');
      }
      if (!db.objectStoreNames.contains('staff')) db.createObjectStore('staff', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

export class WorkError extends Error {
  constructor(code, lineId) {
    super(code);
    this.code = code;
    this.lineId = lineId;
  }
}

// 하나의 트랜잭션. 안에서 실패하면 전부 원래대로 돌아갑니다.
function tx(names, mode, body) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    let t;
    try {
      t = db.transaction(names, mode);
    } catch (e) {
      reject(e);
      return;
    }
    const st = {};
    for (const n of names) st[n] = t.objectStore(n);
    let result;
    let failure = null;
    t.oncomplete = () => resolve(result);
    t.onabort = () => reject(failure || t.error || new Error('Transaction aborted'));
    const ctx = {
      st,
      done(v) { result = v; },
      fail(err) {
        failure = err;
        try { t.abort(); } catch { /* 이미 끝남 */ }
      },
      // 요청 성공 콜백 안의 예외도 트랜잭션 취소로 처리
      wrap(fn) {
        return (e) => {
          try { fn(e.target.result); } catch (err) { ctx.fail(err); }
        };
      },
    };
    try {
      body(ctx);
    } catch (e) {
      ctx.fail(e);
    }
  }));
}

export function getAll(name) {
  return tx([name], 'readonly', (c) => {
    c.st[name].getAll().onsuccess = c.wrap((r) => c.done(r));
  });
}
export function getMeta(key) {
  return tx(['meta'], 'readonly', (c) => {
    c.st.meta.get(key).onsuccess = c.wrap((r) => c.done(r ? r.value : null));
  });
}
export function setMeta(key, value) {
  return tx(['meta'], 'readwrite', (c) => { c.st.meta.put({ key, value }); });
}
export function getPhoto(id) {
  return tx(['photos'], 'readonly', (c) => {
    c.st.photos.get(id).onsuccess = c.wrap((r) => c.done(r || null));
  });
}
export function historyFor(productId) {
  return tx(['history'], 'readonly', (c) => {
    c.st.history.index('productId').getAll(productId).onsuccess = c.wrap((r) => c.done(r));
  });
}

function histEntry(type, p, before, after, staff, at) {
  return {
    id: uid('h'), at, type,
    productId: p.id, productName: p.name,
    delta: after - before, before, after,
    unit: p.unit || 'pcs',                // 기록 당시 단위
    staffId: staff.id, staffName: staff.name,
  };
}

// 제품 등록 (처음 수량은 이력에 「新規登録」으로 남음)
export function createProduct(fields, photo, staff, qty) {
  const now = Date.now();
  const product = {
    id: uid('p'),
    name: fields.name,
    qty,
    unit: fields.unit || 'pcs',
    box: fields.box || '',
    price: fields.price,
    expiry: fields.expiry,
    note: fields.note,
    photoId: photo ? uid('ph') : null,
    createdAt: now,
    updatedAt: now,
  };
  return tx(['products', 'photos', 'history'], 'readwrite', (c) => {
    if (photo) c.st.photos.put({ id: product.photoId, full: photo.full, thumb: photo.thumb });
    c.st.products.add(product);
    c.st.history.add(histEntry('create', product, 0, qty, staff, now));
    c.done(product);
  });
}

// photo: undefined = 그대로 / null = 삭제 / {full, thumb} = 교체
export function updateProduct(id, fields, photo) {
  return tx(['products', 'photos'], 'readwrite', (c) => {
    c.st.products.get(id).onsuccess = c.wrap((p) => {
      if (!p) throw new Error('Product not found');
      Object.assign(p, fields, { updatedAt: Date.now() });
      if (photo !== undefined) {
        if (p.photoId) c.st.photos.delete(p.photoId);
        if (photo) {
          p.photoId = uid('ph');
          c.st.photos.put({ id: p.photoId, full: photo.full, thumb: photo.thumb });
        } else {
          p.photoId = null;
        }
      }
      c.st.products.put(p);
      c.done(p);
    });
  });
}

export function deleteProduct(id, staff) {
  return tx(['products', 'photos', 'history'], 'readwrite', (c) => {
    c.st.products.get(id).onsuccess = c.wrap((p) => {
      if (!p) throw new Error('Product not found');
      c.st.products.delete(id);
      if (p.photoId) c.st.photos.delete(p.photoId);
      c.st.history.add(histEntry('delete', p, p.qty, 0, staff, Date.now()));
      c.done(p);
    });
  });
}

// 재고 0이 되면 비우는 칸
const clearedOnZero = () => ({ expiry: '', box: '', note: '' });
const needsClear = (p) => p.qty === 0 && !!(p.expiry || p.box || p.note);

// 이미 재고 0인 상품의 소비기한·박스 번호·특기사항을 한 번만 지움 (1.0.12, 그 뒤로는 applyWorklist가 처리)
export function clearZeroFieldsOnce() {
  return tx(['products', 'meta'], 'readwrite', (c) => {
    c.st.meta.get('zeroFieldsCleared').onsuccess = c.wrap((m) => {
      if (m) return c.done(0);
      c.st.products.getAll().onsuccess = c.wrap((list) => {
        let n = 0;
        for (const p of list) {
          if (needsClear(p)) { Object.assign(p, clearedOnZero()); c.st.products.put(p); n++; }
        }
        c.st.meta.put({ key: 'zeroFieldsCleared', value: true });
        c.done(n);
      });
    });
  });
}

// 작업 리스트를 한꺼번에 반영. 한 줄이라도 문제가 있으면 아무것도 바뀌지 않음.
export function applyWorklist(lines, staff) {
  const ids = [...new Set(lines.map((l) => l.productId))];
  return tx(['products', 'history'], 'readwrite', (c) => {
    const prods = new Map();
    let left = ids.length;
    const finish = () => {
      const at = Date.now();
      const sim = new Map();
      const results = [];
      for (const ln of lines) {
        const p = prods.get(ln.productId);
        if (!p) throw new WorkError('deleted', ln.id);
        const before = sim.has(p.id) ? sim.get(p.id) : p.qty;
        let after;
        if (ln.type === 'adjust') {
          if (!Number.isInteger(ln.qty) || ln.qty < 0) throw new WorkError('qty', ln.id);
          after = ln.qty;
        } else {
          if (!Number.isInteger(ln.qty) || ln.qty < 1) throw new WorkError('qty', ln.id);
          if (ln.type === 'out' && ln.qty > before) throw new WorkError('over', ln.id);
          after = ln.type === 'in' ? before + ln.qty : before - ln.qty;
        }
        sim.set(p.id, after);
        c.st.history.add(histEntry(ln.type, p, before, after, staff, at));
        results.push({ productId: p.id, name: p.name, unit: p.unit || 'pcs', type: ln.type, qty: ln.qty, before, after });
      }
      for (const [id, q] of sim) {
        const p = prods.get(id);
        p.qty = q;
        // 재고를 다 쓰면 소비기한·박스 번호·특기사항은 지움 (다시 입고할 때 편집에서 새로 입력). 사진·가격은 남김
        if (q === 0) Object.assign(p, clearedOnZero());
        p.updatedAt = at;
        c.st.products.put(p);
      }
      c.done(results);
    };
    for (const id of ids) {
      c.st.products.get(id).onsuccess = c.wrap((p) => {
        prods.set(id, p || null);
        if (--left === 0) finish();
      });
    }
  });
}

export function addStaff(name, order) {
  const s = { id: uid('s'), name, order, createdAt: Date.now() };
  return tx(['staff'], 'readwrite', (c) => { c.st.staff.add(s); c.done(s); });
}
export function deleteStaff(id) {
  return tx(['staff'], 'readwrite', (c) => { c.st.staff.delete(id); });
}
export function putStaffList(list) {
  return tx(['staff'], 'readwrite', (c) => {
    list.forEach((s, i) => c.st.staff.put({ ...s, order: i }));
  });
}

export function putDraft(d) {
  return tx(['drafts'], 'readwrite', (c) => { c.st.drafts.put(d); });
}
export function deleteDraft(id) {
  return tx(['drafts'], 'readwrite', (c) => { c.st.drafts.delete(id); });
}

// 백업용: 모든 저장소를 한 번에 읽기
export function exportAll() {
  return tx(STORES, 'readonly', (c) => {
    const out = {};
    let left = STORES.length;
    for (const n of STORES) {
      c.st[n].getAll().onsuccess = c.wrap((r) => {
        out[n] = r;
        if (--left === 0) c.done(out);
      });
    }
  });
}

// 복원용: 모든 저장소를 비우고 다시 채움 (하나의 트랜잭션)
export function replaceAll(r) {
  return tx(STORES, 'readwrite', (c) => {
    for (const n of STORES) c.st[n].clear();
    for (const n of STORES) for (const rec of r[n]) c.st[n].put(rec);
  });
}
