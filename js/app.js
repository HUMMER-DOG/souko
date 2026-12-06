// 앱 시작점 (2.0)
// 서비스 워커(오프라인용)를 먼저 등록하고, Firebase가 들어 있는 본체(main.js)를 불러옵니다.
// Firebase 프로그램은 처음 한 번 인터넷으로 받아서 앱 캐시에 저장하고, 그다음부터는 인터넷 없이도 열립니다.
import { state, on, render, renderBanners, registerScreen, go, back } from './core.js';
import { t, getLang, setLang } from './i18n.js';

on('goHome', () => go('home'));
on('back', () => back());
on('go', (el) => go(el.dataset.to));
on('toggleLang', () => {
  setLang(getLang() === 'ja' ? 'ko' : 'ja');
  render();
});
on('reload', () => location.reload());
on('dismissInstall', () => {
  state.installDismissed = true;
  renderBanners();
});

registerScreen('boot', (main) => {
  main.innerHTML = `<div class="page-wrap center boot"><div class="spinner"></div><p class="hint">${t('connecting')}</p></div>`;
});
// Firebase 프로그램을 받지 못함 (처음 여는데 인터넷이 없을 때)
registerScreen('nosdk', (main) => {
  main.innerHTML = `<div class="page-wrap center boot"><p class="msg">${t('firstNet')}</p>
    <button class="btn primary" data-act="reload">${t('reload')}</button></div>`;
});

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    state.updateReady = true;
    renderBanners();
  });
}

// 1.x가 이 기기에 남긴 저장소를 한 번만 정리 (1.x의 데이터는 테스트용이었음)
function cleanupV1() {
  try {
    if (localStorage.getItem('souko.v1cleaned')) return;
    localStorage.removeItem('souko.tanto');
    if (!('indexedDB' in window)) {
      localStorage.setItem('souko.v1cleaned', '1');
      return;
    }
    const req = indexedDB.deleteDatabase('hoheto-stock');
    req.onsuccess = () => localStorage.setItem('souko.v1cleaned', '1');
  } catch (e) {
    console.warn(e);
  }
}

async function boot() {
  document.documentElement.lang = getLang();
  // iPad에서 :active(눌림 표시)가 동작하도록
  document.addEventListener('touchstart', () => {}, { passive: true });
  render();
  registerSW();
  cleanupV1();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  try {
    await import('./main.js');
  } catch (e) {
    console.error(e);
    state.screen = 'nosdk';
    render();
  }
}

boot();
