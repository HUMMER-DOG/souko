// 앱 안에서 쓰는 아이콘 (직접 그린 단순한 선 아이콘)
const s = (d) =>
  `<svg class="ic" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;

export const ICON = {
  chevLeft: s('<path d="M15 5l-7 7 7 7"/>'),
  chevRight: s('<path d="M9 5l7 7-7 7"/>'),
  grid: s('<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>'),
  list: s('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="3"/>'),
  search: s('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.8-4.8"/>'),
  plus: s('<path d="M12 5v14M5 12h14"/>'),
  minus: s('<path d="M5 12h14"/>'),
  note: s('<path d="M6 3h9l4 4v14H6z"/><path d="M14.5 3v4.5H19M9 12.5h7M9 16.5h5"/>'),
  camera: s('<path d="M4 8h3.2l1.8-2.8h6L16.8 8H20v11H4z"/><circle cx="12" cy="13.2" r="3.4"/>'),
  image: s('<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8.5 8"/>'),
  alert: s('<path d="M12 4l9 16H3z"/><path d="M12 10v4.2M12 17.4v.2"/>'),
  box: s('<path d="M3.5 8L12 4l8.5 4L12 12z"/><path d="M3.5 8v8.2L12 20l8.5-3.8V8M12 12v8"/>'),
  history: s('<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9M12 8v4.2l3 1.8"/>'),
  users: s('<circle cx="9" cy="8" r="3.4"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.6a3.4 3.4 0 0 1 0 6.8M21 20c0-2.6-1.6-4.8-4-5.7"/>'),
  save: s('<path d="M5 4h11l3 3v13H5z"/><path d="M8.5 4v4.5h7V4M8.5 20v-6h7v6"/>'),
  up: s('<path d="M6 15l6-6 6 6"/>'),
  down: s('<path d="M6 9l6 6 6-6"/>'),
  x: s('<path d="M6 6l12 12M18 6L6 18"/>'),
  check: s('<path d="M5 12.5l4.5 4.5L19 7"/>'),
  copy: s('<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 8.5V5.5a1.5 1.5 0 0 0-1.5-1.5H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3"/>'),
  print: s('<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6H7z"/>'),
  download: s('<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>'),
  upload: s('<path d="M12 16V5M7 9.5l5-5 5 5M5 20h14"/>'),
  pencil: s('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  info: s('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8v.2"/>'),
  // 2.0
  user: s('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c0-4 3.4-6.6 7.5-6.6s7.5 2.6 7.5 6.6"/>'),
  shield: s('<path d="M12 3.5l7.5 3v5.2c0 4.4-3.1 7.9-7.5 9-4.4-1.1-7.5-4.6-7.5-9V6.5z"/><path d="M8.8 12.2l2.3 2.3 4.2-4.5"/>'),
  logout: s('<path d="M14 4.5H6.5v15H14"/><path d="M10.5 12H20M16.5 8.2L20.3 12l-3.8 3.8"/>'),
  key: s('<circle cx="8" cy="15.5" r="3.8"/><path d="M10.7 12.8L19.5 4M16.5 7l2.6 2.6M14.2 9.3l2 2"/>'),
  wifiOff: s('<path d="M3 3l18 18"/><path d="M8.6 13.3a5 5 0 0 1 5.6-.8M5.3 10a9.6 9.6 0 0 1 3.4-2.2M12 6.6a10 10 0 0 1 6.7 3.4M2.2 7a14.2 14.2 0 0 1 3.6-2.4M16.4 4.9a14 14 0 0 1 5.4 2.1"/><path d="M12 18.6v.2" stroke-width="3"/>'),
  door: s('<path d="M5 20.5h14M7 20.5V4h9v16.5"/><path d="M13 12.3v.2" stroke-width="2.6"/>'),
  userPlus: s('<circle cx="10" cy="8.5" r="3.6"/><path d="M3.5 20c0-3.8 2.9-6.3 6.5-6.3 1.6 0 3 .5 4.1 1.3"/><path d="M18 13.5v6M15 16.5h6"/>'),
};
