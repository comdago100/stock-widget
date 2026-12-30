const fs = require('node:fs');
const path = require('node:path');

const CHECK_LIMIT = 8000; // 업데이트 서버가 느려도 앱은 열려야 한다

// 앱을 켤 때 새 버전을 확인하고, 있으면 받아서 설치한 뒤 다시 켠다.
class Updater {
  constructor({ autoUpdater, dir, version, onState }) {
    Object.assign(this, { au: autoUpdater, version, onState });
    this.mark = path.join(dir, 'update-attempt.txt');
    this.state = { phase: 'idle' };
    this.starting = true;
    this.au.autoDownload = true;
    this.au.autoInstallOnAppQuit = true;
    this.au.on('update-available', (i) => this.set({ phase: 'downloading', version: i.version, percent: 0 }));
    this.au.on('download-progress', (p) => this.set({ ...this.state, phase: 'downloading', percent: Math.round(p.percent) }));
    this.au.on('update-not-available', () => this.set({ phase: 'latest' }));
    this.au.on('update-downloaded', (i) => this.set({ phase: 'ready', version: i.version }));
    this.au.on('error', (e) => { console.error('업데이트 오류:', e?.message); this.set({ phase: 'error' }); });
  }
  set(s) { this.state = s; this.onState(s); }
  attempted() { try { return fs.readFileSync(this.mark, 'utf8').trim(); } catch { return ''; } }
  check() { return this.au.checkForUpdates().catch(() => {}); }

  // true면 설치하러 앱이 곧 꺼진다. false면 평소처럼 앱을 연다.
  async runAtLaunch() {
    const done = new Promise((resolve) => {
      let timer = setTimeout(() => resolve(false), CHECK_LIMIT);
      const stop = (v) => { clearTimeout(timer); resolve(v); };
      // 받는 도중 멈추면 앱을 먼저 연다. 내려받기는 뒤에서 이어진다.
      const stalled = () => { clearTimeout(timer); timer = setTimeout(() => resolve(false), 20e3); };
      this.au.on('update-available', stalled);
      this.au.on('download-progress', stalled);
      this.au.once('update-not-available', () => stop(false));
      this.au.once('error', () => stop(false));
      this.au.once('update-downloaded', (i) => stop(i.version));
    });
    this.check();
    const version = await done;
    this.starting = false;
    // 같은 버전 설치가 이미 한 번 실패했다면 켤 때마다 반복하지 않는다
    if (!version || this.attempted() === version) return false;
    this.install();
    return true;
  }
  install() {
    if (this.state.phase !== 'ready') return;
    try { fs.writeFileSync(this.mark, this.state.version); } catch {}
    this.au.quitAndInstall(true, true); // 조용히 설치하고 다시 실행
  }
}
module.exports = { Updater };
