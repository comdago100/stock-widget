const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events');
const N = require('../src/naver');
const { normalize, Store } = require('../src/store');
const { checkAlerts } = require('../src/alerts');
const C = require('../src/ui/candles');
const { Charts } = require('../src/charts');
const { Feed, marketHours } = require('../src/feed');
const { Updater } = require('../src/updater');
const ids = N.MACROS.map((m) => m.id);

test('쉼표 숫자와 하락 부호', () => {
  const q = N.parseQuote({ itemCode: '005930', closePrice: '71,200', compareToPreviousClosePrice: '-800', fluctuationsRatio: '1.11', compareToPreviousPrice: { code: '5' }, openPrice: '72,000', highPrice: '72,100', lowPrice: '71,000', accumulatedTradingVolume: '1,234,567' });
  assert.deepEqual([q.price, q.change, q.rate, q.open, q.volume], [71200, -800, -1.11, 72000, 1234567]);
  assert.equal(N.parseQuote({ closePrice: '-' }), null);
});
test('통합 시세가 있으면 시고저와 거래량은 통합 기준', () => {
  const q = N.parseQuote({ closePrice: '100', openPrice: '99', integratedPriceInfo: { openPrice: '98', highPrice: '101', lowPrice: '97', accumulatedTradingVolume: '7' } });
  assert.deepEqual([q.price, q.open, q.high, q.low, q.volume], [100, 98, 101, 97, 7]);
});
test('검색은 국내 6자리 종목만', () => {
  const r = N.parseSearch({ result: { items: [{ code: '005930', name: '삼성전자', typeName: '코스피', nationCode: 'KOR' }, { code: 'AAPL', name: '애플', nationCode: 'USA' }] } });
  assert.deepEqual(r.map((x) => x.code), ['005930']);
});
test('현재가를 마지막 봉에 얹는다', () => {
  const q = { at: '2026-12-30T10:00:00+09:00', status: 'OPEN', open: 5, high: 9, low: 4, price: 8, volume: 3 };
  const b = (date) => ({ date, open: 6, high: 7, low: 5, close: 6, volume: 10 });
  assert.equal(C.live('D', [b('20261229')], q).length, 2);
  assert.equal(C.live('D', [b('20261230')], q)[0].volume, 3);
  assert.deepEqual(C.live('W', [b('20261229')], q).map((x) => [x.open, x.high, x.low, x.close]), [[6, 9, 4, 8]]);
  assert.equal(C.live('W', [b('20261225')], q).length, 2);
  assert.equal(C.live('M', [b('20261201')], q).length, 1);
  assert.equal(C.live('Y', [b('20260101')], q).length, 1);
  assert.equal(C.live('1m', [b('202612291959')], q)[0].close, 6);
});
test('1분봉 누적 거래량을 풀고 5분봉으로 묶는다', () => {
  const m = (date, close, volume) => ({ date, open: close, high: close + 1, low: close - 1, close, volume });
  const r = C.minutes([m('202612291959', 10, 900), m('202612300900', 11, 100), m('202612300904', 15, 150), m('202612300905', 9, 160)]);
  assert.deepEqual(r.map((x) => x.volume), [900, 100, 50, 10]);
  const g = C.group('5m', r);
  assert.equal(g.length, 3); assert.deepEqual([g[1].open, g[1].high, g[1].low, g[1].close, g[1].volume], [11, 16, 10, 15, 150]);
});
test('액면분할은 맞추고 작은 종가 차이는 건드리지 않는다', () => {
  const d = (date, close, change) => ({ date, open: close, high: close, low: close, close, volume: 100, change });
  const r = C.adjust([d('1', 2600000, 0), d('2', 2650000, 50000), d('3', 51900, -1100), d('4', 52000, 300)]);
  assert.deepEqual(r.map((x) => x.close), [52000, 53000, 51900, 52000]);
  assert.equal(r[0].volume, 5000);
});
test('과거 일봉은 필요한 만큼만 받고 주봉을 이어 붙인다', async () => {
  let calls = 0;
  const day = (i) => new Date(Date.UTC(2026, 11, 30) - i * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  const bar = (date) => ({ date, open: 1, high: 1, low: 1, close: 1, volume: 1, change: 0 });
  const ch = new Charts({
    daily: async (_c, p) => { calls++; const n = p < 5 ? 60 : 10; return { count: n, rows: Array.from({ length: n }, (_, i) => bar(day((p - 1) * 60 + i))).reverse() }; },
    candles: async () => [bar(day(7)), bar(day(0))],
  });
  assert.equal((await ch.get('A', 'D', 60)).candles.length, 60); assert.equal(calls, 1);
  const two = await ch.get('A', 'D', 100); assert.equal(two.candles.length, 120); assert.equal(calls, 2); assert.equal(two.end, false);
  const all = await ch.get('A', 'D', 9999); assert.equal(all.candles.length, 250); assert.equal(all.end, true); assert.equal(calls, 5);
  const w = await ch.get('A', 'W', 100);
  const keys = w.candles.map((x) => C.key('W', x.date));
  assert.equal(new Set(keys).size, keys.length); assert.ok(w.candles.length > 30);
  assert.deepEqual([...w.candles].sort((a, b) => (a.date < b.date ? -1 : 1)), w.candles);
});
test('깨진 설정도 안전하게 읽는다', () => {
  const s = normalize({ stocks: [{ code: '005930' }, { code: '005930' }, { code: '../x' }], bg: 999, opacity: 0, macros: ['NOPE', 'KOSPI'], pins: { '000660': {} }, evil: 1 }, ids);
  assert.equal(s.stocks.length, 1); assert.equal(s.bg, 100); assert.equal(s.opacity, 20);
  assert.deepEqual(s.macros, ['KOSPI']); assert.deepEqual(s.pins, {}); assert.ok(!('evil' in s));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'w-'));
  fs.writeFileSync(path.join(d, 'settings.json'), '{bad');
  assert.equal(new Store(d, ids).data.stocks.length, 2);
});
test('목표가 알림은 한 번만', () => {
  const st = [{ code: 'A', name: 'a', above: 100, below: null }];
  const a = checkAlerts(st, { A: { price: 100 } });
  assert.equal(a.hits.length, 1);
  assert.equal(checkAlerts(a.next, { A: { price: 120 } }).hits.length, 0);
});
test('보일 때는 1초, 숨기면 5초마다 조회한다', () => {
  let seen = true;
  const f = new Feed({}, () => ({ refresh: 1 }), () => {}, () => seen);
  if (!marketHours()) return assert.equal(f.delay(), 60000);
  assert.equal(f.delay(), 1000); seen = false; assert.equal(f.delay(), 5000);
});
test('장 시간(KST)', () => {
  assert.ok(marketHours(new Date('2026-12-30T10:00:00+09:00')));
  assert.ok(!marketHours(new Date('2026-12-30T21:00:00+09:00')));
  assert.ok(!marketHours(new Date('2027-01-02T10:00:00+09:00')));
});
test('시세 실패 시 간격을 늘리고 회복한다', async () => {
  let bad = true;
  const f = new Feed({ stocks: async () => { if (bad) throw new Error('x'); return { A: { price: 1 } }; }, indices: async () => ({}), marketIndex: async () => null, daily: async () => [] },
    () => ({ stocks: [{ code: 'A' }], macros: [], refresh: 1 }), () => {});
  await f.loop(f.gen); clearTimeout(f.timer);
  assert.ok(f.error); assert.ok(f.delay() >= 10000);
  f.fails = 0;
  bad = false; await f.loop(f.gen); clearTimeout(f.timer);
  assert.equal(f.error, null); assert.equal(f.quotes.A.price, 1);
});

function upd(events) {
  const au = new EventEmitter(); au.installs = 0;
  au.checkForUpdates = async () => { for (const [n, v] of events) au.emit(n, v); };
  au.quitAndInstall = () => { au.installs++; };
  return au;
}
const NEW = [['update-available', { version: '2.0.0' }], ['download-progress', { percent: 50 }], ['update-downloaded', { version: '2.0.0' }]];
test('새 버전이 있으면 켤 때 설치하고, 실패해도 무한 반복하지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u-'));
  let au = upd(NEW);
  assert.equal(await new Updater({ autoUpdater: au, dir, onState() {} }).runAtLaunch(), true);
  assert.equal(au.installs, 1);
  au = upd(NEW);
  assert.equal(await new Updater({ autoUpdater: au, dir, onState() {} }).runAtLaunch(), false);
  assert.equal(au.installs, 0);
});
test('최신이거나 오류면 바로 앱을 연다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'u-'));
  for (const ev of [[['update-not-available', {}]], [['error', new Error('net')]]]) {
    assert.equal(await new Updater({ autoUpdater: upd(ev), dir, onState() {} }).runAtLaunch(), false);
  }
});
