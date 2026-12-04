// 앱 시작점
import {
  state, on, render, renderBanners, renderMain, renderTopbar, loadData, go, back, pickStaff, setTanto, toast,
} from './core.js';
import './stock.js';
import './pages.js';
import { t, getLang, setLang } from './i18n.js';
import { openDB, clearZeroExpiryOnce } from './db.js';
import { todayNumber } from './util.js';

on('goHome', () => go('home'));
on('back', () => back());
on('go', (el) => go(el.dataset.to));
on('goBackup', () => go('backup'));
on('goHistory', () => {
  if (state.screen !== 'history') state.hist = { productId: '', type: '', period: 'today', from: '', to: '', limit: 200 };
  go('history');
});
on('toggleLang', () => {
  setLang(getLang() === 'ja' ? 'ko' : 'ja');
  render();
});
on('pickTanto', async () => {
  const s = await pickStaff({ allowClear: true });
  if (!s) return;
  setTanto(s === 'clear' ? null : s.id);
  renderTopbar();
  if (state.screen === 'staff') renderMain();
  toast(s === 'clear' ? t('tantoCleared') : t('tantoSet', { name: s.name }));
});
on('reload', () => location.reload());
on('dismissInstall', () => {
  state.installDismissed = true;
  renderBanners();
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

let renderedDay = todayNumber();
function onVisible() {
  if (document.hidden) return;
  // 날짜가 바뀌었으면 기한 표시를 다시 계산
  if (todayNumber() !== renderedDay) {
    renderedDay = todayNumber();
    if (!document.querySelector('#layer .overlay') && state.view !== 'add' && state.view !== 'edit') renderMain();
  }
  renderBanners();
}

async function boot() {
  document.documentElement.lang = getLang();
  // iPad에서 :active(눌림 표시)가 동작하도록
  document.addEventListener('touchstart', () => {}, { passive: true });
  try {
    await openDB();
    await clearZeroExpiryOnce().catch((e) => console.error(e));
    await loadData({ withWorklist: true });
  } catch (e) {
    console.error(e);
    document.getElementById('main').innerHTML = `<div class="page-wrap"><div class="card warn-box">${t('dbError')}</div></div>`;
    renderTopbar();
    return;
  }
  render();
  registerSW();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  document.addEventListener('visibilitychange', onVisible);
}

boot();
