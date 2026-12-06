// Firebase 연결 (2.0). SDK는 Google 서버(gstatic)에서 버전을 고정해서 불러오고,
// sw.js가 같은 주소를 앱 캐시에 저장해 두어서 인터넷이 없어도 앱이 열립니다.
// SDK 버전을 바꿀 때는 아래 주소 3개와 sw.js의 SDK 주소를 같이 바꿉니다.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js';
import * as FA from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';
import * as FS from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { FIREBASE_CONFIG, IS_TEST } from './firebase-config.js';

export { FA, FS, IS_TEST };

export const app = initializeApp(FIREBASE_CONFIG);

// 로그인 유지: 기본은 기기에 저장(자동 로그인). 「自動ログイン」을 끄면 로그인할 때 이 창에서만 유지로 바꿈
export const auth = FA.initializeAuth(app, {
  persistence: [FA.indexedDBLocalPersistence, FA.browserSessionPersistence],
});

// 오프라인 캐시: 마지막으로 받은 재고를 기기에 저장 (여러 탭에서 같이 써도 됨)
function makeDb() {
  try {
    return FS.initializeFirestore(app, {
      localCache: FS.persistentLocalCache({ tabManager: FS.persistentMultipleTabManager() }),
    });
  } catch (e) {
    console.warn('Firestore cache', e);
    return FS.initializeFirestore(app, { localCache: FS.memoryLocalCache() });
  }
}
export const db = makeDb();
