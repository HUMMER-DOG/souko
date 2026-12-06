// Firebase 설정값 (2.0 예정). 비밀번호가 아니라 공개되는 「주소」 — 데이터는 보안 규칙이 지킴.
// 주소가 localhost(맥 테스트)면 테스트용, 그 외(hummer-dog.github.io)는 가게용을 씀.

const TEST = {
  apiKey: 'AIzaSyBWR9Xu3df43GZsxk5o-xksTeiu8173Mqo',
  authDomain: 'souko-test.firebaseapp.com',
  projectId: 'souko-test',
  storageBucket: 'souko-test.firebasestorage.app',
  messagingSenderId: '962823832808',
  appId: '1:962823832808:web:ecffa72ba1f4665cd2755d',
};

const SHOP = {
  apiKey: 'AIzaSyAbjkgO6GssZO2lErjHFT9xKi6LBlN4Vck',
  authDomain: 'souko-5d9a2.firebaseapp.com',
  projectId: 'souko-5d9a2',
  storageBucket: 'souko-5d9a2.firebasestorage.app',
  messagingSenderId: '643342838399',
  appId: '1:643342838399:web:e15e6e293add92207a2d4a',
};

const local = ['localhost', '127.0.0.1'].includes(location.hostname);

export const FIREBASE_CONFIG = local ? TEST : SHOP;
export const IS_TEST = local;
