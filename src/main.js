const { app, BrowserWindow, Tray, Menu, ipcMain, net, nativeTheme, globalShortcut, Notification, screen, shell, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { MACROS, createClient } = require('./naver');
const { Store } = require('./store');
const { Feed } = require('./feed');
const { Charts } = require('./charts');
const { FRAMES } = require('./ui/candles');
const { checkAlerts } = require('./alerts');
const { Updater } = require('./updater');

const DEV = !app.isPackaged;
if (DEV && process.env.WIDGET_DATA) app.setPath('userData', process.env.WIDGET_DATA);
// 앱 이름이 바뀌어도 설정은 같은 자리에 두고, 예전 이름으로 저장한 관심 종목을 가져온다
else {
  const dir = path.join(app.getPath('appData'), 'stock-widget'), old = path.join(app.getPath('appData'), '미니시세', 'settings.json');
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(dir, 'settings.json')) && fs.existsSync(old)) fs.copyFileSync(old, path.join(dir, 'settings.json'));
  } catch (e) { console.error('이전 설정을 가져오지 못했어요', e.message); }
  app.setPath('userData', dir);
}
if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('com.comdago100.stockwidget');

const PORTABLE = !!process.env.PORTABLE_EXECUTABLE_DIR; // 설치 없이 써 보는 파일은 업데이트하지 않는다
const ICON = path.join(__dirname, 'ui', 'icon.png');
let store, feed, updater, tray, main, splash;
let updateState = { phase: 'idle' };
let locked = false; // 클릭 통과
let quitting = false;
const pins = new Map();

async function fetchJson(url) {
  const r = await net.fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000), credentials: 'omit' });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${new URL(url).pathname}`);
  return r.json();
}
const client = DEV && process.env.WIDGET_SAMPLE ? require('../test/sample').client : createClient(fetchJson);

const charts = new Charts(client);

const windows = () => [main, ...pins.values()].filter((w) => w && !w.isDestroyed());
const send = (name, v) => { for (const w of windows()) w.webContents.send(name, v); };
const state = () => ({ settings: store.data, locked, ...feed.snapshot() });
const push = () => send('state', state());

function openWindow(opts, query) {
  const w = new BrowserWindow({
    frame: false, transparent: true, hasShadow: false, show: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, icon: ICON, alwaysOnTop: store.data.onTop, ...opts,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.loadFile(path.join(__dirname, 'ui', 'index.html'), { query });
  w.once('ready-to-show', () => { applyWindow(w); w.showInactive(); });
  return w;
}

function onScreen(b) {
  return b && screen.getAllDisplays().some(({ workArea: a }) => b.x + 60 > a.x && b.x < a.x + a.width - 60 && b.y >= a.y - 10 && b.y < a.y + a.height - 40);
}

function openMain() {
  if (main && !main.isDestroyed()) { main.show(); feed?.refresh(true); return; }
  const a = screen.getPrimaryDisplay().workArea;
  const b = onScreen(store.data.bounds) ? store.data.bounds : { width: 360, height: 560, x: a.x + a.width - 380, y: a.y + 20 };
  main = openWindow({ ...b, minWidth: 280, minHeight: 160 }, {});
  const save = () => { if (!main.isDestroyed()) store.set({ bounds: main.getBounds() }); };
  main.on('moved', save); main.on('resized', save); main.on('move', save); main.on('resize', save);
  main.on('close', (e) => { if (!quitting) { e.preventDefault(); hideMain(); } });
}

// 창을 닫아도 앱은 트레이에 남아 시세와 목표가 알림을 계속 돌린다
function hideMain() {
  main.hide();
  if (store.data.trayHint) return;
  store.set({ trayHint: true });
  new Notification({ title: '백그라운드에서 실행 중', body: '목표가 알림은 계속 옵니다. 다시 보려면 작업 표시줄 오른쪽의 개미굴 아이콘을 누르세요.', icon: ICON }).show();
}

function trayTip() {
  const rows = store.data.stocks.slice(0, 3).map((s) => {
    const q = feed.quotes[s.code];
    return q ? `${s.name.slice(0, 12)} ${q.price.toLocaleString('ko-KR')} (${q.rate > 0 ? '+' : ''}${(q.rate ?? 0).toFixed(2)}%)` : null;
  }).filter(Boolean);
  tray?.setToolTip(['개미굴', ...rows].join('\n').slice(0, 127));
}

function syncPins() {
  for (const [code, w] of pins) if (!store.data.pins[code]) { pins.delete(code); if (!w.isDestroyed()) w.destroy(); }
  for (const [code, p] of Object.entries(store.data.pins)) {
    if (pins.has(code)) continue;
    const a = screen.getPrimaryDisplay().workArea;
    const n = pins.size;
    const at = p.x !== null && onScreen(p) ? { x: p.x, y: p.y } : { x: a.x + 24 + (n % 4) * 304, y: a.y + 24 + Math.floor(n / 4) * 306 };
    const w = openWindow({ width: p.w ?? 290, height: p.h ?? 300, minWidth: 230, minHeight: 240, ...at }, { pin: code });
    pins.set(code, w);
    const save = () => {
      if (w.isDestroyed() || !store.data.pins[code]) return;
      const b = w.getBounds();
      store.set({ pins: { ...store.data.pins, [code]: { x: b.x, y: b.y, w: b.width, h: b.height } } });
    };
    w.on('move', save); w.on('resize', save);
  }
}

function applyWindow(w) {
  w.setOpacity(store.data.opacity / 100);
  w.setAlwaysOnTop(store.data.onTop, 'floating');
  w.setIgnoreMouseEvents(locked);
}

function applySettings() {
  nativeTheme.themeSource = store.data.theme;
  syncPins();
  windows().forEach(applyWindow);
  if (app.isPackaged && !PORTABLE) app.setLoginItemSettings({ openAtLogin: store.data.autostart });
  buildTray();
  push();
}

function change(patch) {
  const before = JSON.stringify([store.data.stocks.map((s) => s.code), store.data.macros, store.data.refresh]);
  store.set(patch);
  applySettings();
  if (JSON.stringify([store.data.stocks.map((s) => s.code), store.data.macros, store.data.refresh]) !== before) feed.refresh(true);
}

function setLocked(v) { locked = v; windows().forEach(applyWindow); buildTray(); push(); }
function toggleVisible() {
  const show = !windows().some((w) => w.isVisible());
  for (const w of windows()) show ? w.showInactive() : w.hide();
  if (show) feed.refresh(true);
}

function buildTray() {
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('개미굴');
    tray.on('click', toggleVisible);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '위젯 열기', click: openMain },
    { label: '모두 숨기기 / 보이기', accelerator: 'Ctrl+Alt+H', click: toggleVisible },
    { label: '클릭 통과', type: 'checkbox', checked: locked, accelerator: 'Ctrl+Alt+L', click: () => setLocked(!locked) },
    { label: '항상 위에 표시', type: 'checkbox', checked: store.data.onTop, click: () => change({ onTop: !store.data.onTop }) },
    { type: 'separator' },
    updateState.phase === 'ready'
      ? { label: `${updateState.version} 버전으로 다시 시작`, click: () => updater.install() }
      : { label: '업데이트 확인', enabled: !!updater && updateState.phase !== 'downloading', click: () => updater.check() },
    { label: `현재 버전 ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: '종료', click: () => app.quit() },
  ]));
}

function notifyAlerts() {
  const { hits, next } = checkAlerts(store.data.stocks, feed.quotes);
  if (!hits.length) return;
  store.set({ stocks: next });
  for (const h of hits) {
    const n = new Notification({
      title: `${h.name} ${h.price.toLocaleString('ko-KR')}원`,
      body: `목표가 ${h.target.toLocaleString('ko-KR')}원 ${h.dir === 'above' ? '이상으로 올랐어요' : '이하로 내렸어요'}`,
      icon: ICON,
    });
    n.on('click', openMain);
    n.show();
  }
}

// 요청이 우리 화면에서 온 것인지 확인한다
const trusted = (e) => windows().some((w) => w.webContents === e.sender);

ipcMain.handle('init', (e) => trusted(e) && { ...state(), update: updateState, version: app.getVersion(), macroList: MACROS, canUpdate: !!updater });
ipcMain.handle('set', (e, patch) => { if (trusted(e) && patch && typeof patch === 'object') change(patch); });
ipcMain.handle('search', async (e, q) => {
  if (!trusted(e) || typeof q !== 'string' || !q.trim()) return [];
  return client.search(q.trim().slice(0, 40));
});
ipcMain.handle('chart', async (e, code, tf, need) => {
  if (!trusted(e) || !store.data.stocks.some((s) => s.code === code) || !FRAMES.some(([k]) => k === tf)) return null;
  try { return await charts.get(code, tf, Math.min(10000, Math.max(60, Number(need) || 60))); } catch (err) {
    console.error('차트 조회 실패:', code, tf, err.message);
    return null;
  }
});
ipcMain.on('action', (e, name, arg) => {
  if (!trusted(e)) return;
  if (name === 'hide') hideMain();
  if (name === 'lock') setLocked(true);
  if (name === 'refresh') feed.refresh(true);
  if (name === 'check-update') updater?.check();
  if (name === 'install-update') updater?.install();
  if (name === 'open' && /^[0-9A-Z]{6}$/.test(arg)) shell.openExternal(`https://stock.naver.com/domestic/stock/${arg}`);
});

async function launchUpdate() {
  if (!app.isPackaged || PORTABLE) return false;
  const { autoUpdater } = require('electron-updater');
  updater = new Updater({
    autoUpdater, dir: app.getPath('userData'), version: app.getVersion(),
    onState: (s) => {
      updateState = s;
      send('update', s);
      if (tray) buildTray();
      if (splash && !splash.isDestroyed() && s.phase === 'downloading') {
        splash.webContents.executeJavaScript(`show(${JSON.stringify(String(s.version))}, ${Number(s.percent) || 0})`).catch(() => {});
        if (!splash.isVisible()) splash.show();
      }
    },
  });
  splash = new BrowserWindow({ width: 320, height: 132, frame: false, resizable: false, show: false, icon: ICON, center: true, webPreferences: { sandbox: true } });
  await splash.loadFile(path.join(__dirname, 'ui', 'splash.html'));
  const installing = await updater.runAtLaunch();
  setInterval(() => { if (updateState.phase !== 'ready' && updateState.phase !== 'downloading') updater.check(); }, 4 * 3600e3);
  return installing;
}

app.on('second-instance', () => { if (store) openMain(); });
app.on('window-all-closed', () => {});
app.on('before-quit', () => { quitting = true; feed?.stop(); if (store) store.flush(); });

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  store = new Store(app.getPath('userData'), MACROS.map((m) => m.id));
  nativeTheme.themeSource = store.data.theme;
  if (await launchUpdate()) return;
  feed = new Feed(client, () => store.data, (fresh) => { if (fresh) { notifyAlerts(); trayTip(); } push(); }, () => windows().some((w) => w.isVisible()));
  openMain();
  applySettings();
  splash?.destroy();
  globalShortcut.register('Control+Alt+H', toggleVisible);
  globalShortcut.register('Control+Alt+L', () => setLocked(!locked));
  feed.start();
});
