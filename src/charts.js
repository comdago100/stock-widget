const C = require('./ui/candles');

const MIN = 60e3;
const PAGE = 60;

// 차트 데이터를 필요한 만큼만 받아서 기억해 둔다
class Charts {
  constructor(client, now = Date.now) { this.client = client; this.now = now; this.cache = new Map(); this.busy = new Map(); }
  async get(code, tf, need) {
    if (tf === '1m' || tf === '5m') {
      const rows = await this.keep(`${code}/min`, MIN / 2 - 1000, () => this.client.minutes(code));
      const m = C.minutes(rows);
      return { candles: tf === '1m' ? m : C.group('5m', m), end: true };
    }
    if (tf === 'D') return this.daily(code, need);
    const base = await this.keep(`${code}/${tf}`, 30 * MIN, () => this.client.candles(code, tf));
    if (tf !== 'W' || need <= base.length || !base.length) return { candles: base, end: tf !== 'W' };
    const d = await this.daily(code, need * 5);
    const first = C.key('W', base[0].date);
    const old = C.group('W', d.candles).filter((w) => w.date < base[0].date && C.key('W', w.date) !== first);
    // 받은 범위의 첫 주는 중간에 잘렸을 수 있다
    if (!d.end) old.shift();
    return { candles: [...old, ...base], end: d.end };
  }
  async keep(id, ttl, get) {
    const hit = this.cache.get(id);
    if (hit && this.now() - hit.at < ttl) return hit.value;
    // 같은 데이터를 동시에 두 번 받지 않는다
    if (!this.busy.has(id)) {
      this.busy.set(id, get().then((value) => { this.cache.set(id, { at: this.now(), value }); return value; }).finally(() => this.busy.delete(id)));
    }
    return this.busy.get(id);
  }
  // 일봉은 여러 쪽을 이어 받으므로 종목마다 한 번에 하나씩 처리한다
  daily(code, need) {
    const id = `${code}/daily`;
    const run = (this.busy.get(id) ?? Promise.resolve()).catch(() => {}).then(() => this.loadDaily(code, need));
    this.busy.set(id, run);
    return run;
  }
  async loadDaily(code, need) {
    const id = `${code}/daily`;
    let d = this.cache.get(id);
    if (!d || this.now() - d.at > 30 * MIN) {
      // 날짜가 바뀌면 페이지 경계가 밀리므로 처음부터 다시 받는다
      d = { at: this.now(), rows: [], page: 0, end: false };
    }
    while (!d.end && d.rows.length < need) {
      const got = await this.client.daily(code, d.page + 1);
      const oldest = d.rows[0]?.date ?? '99999999';
      d.rows = [...got.rows.filter((r) => r.date < oldest), ...d.rows];
      d.page++;
      d.end = got.count < PAGE;
      this.cache.set(id, d);
    }
    this.cache.set(id, d);
    return { candles: C.adjust(d.rows), end: d.end };
  }
}
module.exports = { Charts };
