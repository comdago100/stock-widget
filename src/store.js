const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  stocks: [{ code: '005930', name: '삼성전자' }, { code: '000660', name: 'SK하이닉스' }],
  macros: ['KOSPI', 'KOSDAQ', 'FX_USDKRW', 'FX_JPYKRW', 'CLcv1', 'OIL_GSL'],
  theme: 'system', // system | light | dark
  colors: 'kr', // kr: 상승 빨강, us: 상승 초록
  bg: 88, // 배경 진하기 %
  opacity: 100, // 창 전체 진하기 %
  detail: false, // 모든 종목 펼쳐 보기
  refresh: 1, // 시세 갱신 간격(초). 1이면 체결이 거의 바로 보인다
  onTop: true,
  autostart: false,
  trayHint: false, // 백그라운드 안내를 이미 보여줬는지
  bounds: null,
  pins: {}, // 떼어낸 미니위젯 { code: {x, y, w, h} }
};

const clamp = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const pos = (v) => (Number.isFinite(v) && v > 0 ? v : null);

// 화면에서 온 값이든 깨진 파일이든 항상 쓸 수 있는 설정으로 만든다
function normalize(raw, macroIds) {
  const s = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  const seen = new Set();
  s.stocks = (Array.isArray(s.stocks) ? s.stocks : []).filter((x) => {
    if (!x || !/^[0-9A-Z]{6}$/.test(x.code) || seen.has(x.code)) return false;
    seen.add(x.code);
    return true;
  }).map((x) => ({
    code: x.code, name: String(x.name ?? x.code).slice(0, 40),
    above: pos(x.above), below: pos(x.below), qty: pos(x.qty), avg: pos(x.avg),
    tf: ['1m', '5m', 'D', 'W', 'M', 'Y'].includes(x.tf) ? x.tf : 'D',
  }));
  s.macros = (Array.isArray(s.macros) ? s.macros : []).filter((m, i, a) => macroIds.includes(m) && a.indexOf(m) === i);
  s.theme = ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system';
  s.colors = s.colors === 'us' ? 'us' : 'kr';
  s.bg = clamp(s.bg, 0, 100, 88);
  s.opacity = clamp(s.opacity, 20, 100, 100);
  s.refresh = clamp(s.refresh, 1, 60, 1);
  for (const k of ['detail', 'onTop', 'autostart', 'trayHint']) s[k] = !!s[k];
  const pins = {};
  for (const [c, p] of Object.entries(s.pins ?? {})) {
    if (seen.has(c)) pins[c] = { x: Number.isFinite(p?.x) ? p.x : null, y: Number.isFinite(p?.y) ? p.y : null, w: clamp(p?.w, 230, 2000, 290), h: clamp(p?.h, 240, 1600, 300) };
  }
  s.pins = pins;
  return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, s[k]]));
}

class Store {
  constructor(dir, macroIds) {
    this.file = path.join(dir, 'settings.json');
    this.macroIds = macroIds;
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') try { fs.renameSync(this.file, this.file + '.broken'); } catch {}
    }
    this.data = normalize(raw, macroIds);
  }
  set(patch) {
    this.data = normalize({ ...this.data, ...patch }, this.macroIds);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
    return this.data;
  }
  flush() {
    clearTimeout(this.timer);
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('설정 저장 실패', e.message); }
  }
}

module.exports = { Store, normalize, DEFAULTS };
