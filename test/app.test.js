const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { EventEmitter } = require('node:events');
const N = require('../src/naver');
const { normalize, Store } = require('../src/store');
const { checkAlerts } = require('../src/alerts');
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
test('오늘 일봉을 현재가로 갱신하거나 새로 붙인다', () => {
  const c = [{ date: '20261229', close: 1 }];
  const q = { at: '2026-12-30T10:00:00+09:00', open: 5, high: 9, low: 4, price: 8, volume: 3 };
  const a = N.mergeToday(c, q);
  assert.equal(a.length, 2); assert.equal(a[1].close, 8);
  assert.equal(N.mergeToday(a, { ...q, price: 9 }).length, 2);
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
test('장 시간(KST)', () => {
  assert.ok(marketHours(new Date('2026-12-30T10:00:00+09:00')));
  assert.ok(!marketHours(new Date('2026-12-30T21:00:00+09:00')));
  assert.ok(!marketHours(new Date('2027-01-02T10:00:00+09:00')));
});
test('시세 실패 시 간격을 늘리고 회복한다', async () => {
  let bad = true;
  const f = new Feed({ stocks: async () => { if (bad) throw new Error('x'); return { A: { price: 1 } }; }, indices: async () => ({}), marketIndex: async () => null, daily: async () => [] },
    () => ({ stocks: [{ code: 'A' }], macros: [], interval: 5 }), () => {});
  await f.loop(f.gen); clearTimeout(f.timer);
  assert.ok(f.error); assert.ok(f.delay() >= 10000);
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
