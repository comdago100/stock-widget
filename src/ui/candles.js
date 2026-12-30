// 봉 데이터 계산. 화면(script)과 메인 프로세스(require)가 함께 쓴다.
const Candles = (() => {
  const FRAMES = [['1m', '1분'], ['5m', '5분'], ['D', '일'], ['W', '주'], ['M', '월'], ['Y', '년']];
  const utc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8));

  // 같은 봉에 속하는지 가르는 값. date는 yyyyMMdd 또는 yyyyMMddHHmm
  function key(tf, date) {
    if (tf === 'Y') return date.slice(0, 4);
    if (tf === 'M') return date.slice(0, 6);
    if (tf === 'W') return String(Math.floor((utc(date) / 864e5 + 3) / 7)); // 월요일 시작
    if (tf === '5m') return date.slice(0, 10) + String(Math.floor(+date.slice(10, 12) / 5) * 5).padStart(2, '0');
    return tf === '1m' ? date.slice(0, 12) : date.slice(0, 8);
  }
  function join(a, b) {
    return { ...a, date: b.date, high: Math.max(a.high, b.high), low: Math.min(a.low, b.low), close: b.close, volume: a.volume + b.volume };
  }
  function group(tf, rows) {
    const out = [];
    let last = null;
    for (const r of rows) {
      const k = key(tf, r.date);
      if (k === last) out[out.length - 1] = join(out[out.length - 1], r);
      else out.push({ ...r });
      last = k;
    }
    return out;
  }
  // 1분마다 온 누적 거래량을 그 1분의 거래량으로 바꾼다
  function minutes(rows) {
    let day = '', sum = 0;
    return rows.map((r) => {
      const d = r.date.slice(0, 8);
      if (d !== day) { day = d; sum = 0; }
      const volume = Math.max(0, r.volume - sum);
      sum = Math.max(sum, r.volume);
      return { ...r, volume };
    });
  }
  // 일별 시세는 액면분할 전 가격이 그대로라서, 다음 날의 기준가와 비교해 과거 가격을 맞춘다.
  // KRX와 NXT 종가 차이를 분할로 잘못 보지 않도록 차이가 클 때만 적용한다.
  function adjust(rows) {
    const out = [];
    let f = 1;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i], next = rows[i + 1];
      if (next && next.change != null) {
        const step = (next.close - next.change) / r.close;
        if (step > 0 && Math.abs(step - 1) > 0.15) f *= step;
      }
      const p = (v) => (f === 1 ? v : Math.round(v * f));
      out.push({ date: r.date, open: p(r.open), high: p(r.high), low: p(r.low), close: p(r.close), volume: f === 1 ? r.volume : Math.round(r.volume / f) });
    }
    return out.reverse();
  }
  // 마지막 봉에 현재가를 얹어 실시간으로 움직이게 한다
  function live(tf, rows, q) {
    if (!rows.length || !q?.at || !q.price) return rows;
    const last = rows[rows.length - 1];
    if (tf === '1m' || tf === '5m') {
      if (q.status !== 'OPEN' || q.over?.session === 'AFTER_MARKET' || q.at.slice(0, 10).replace(/-/g, '') !== last.date.slice(0, 8)) return rows;
      return [...rows.slice(0, -1), { ...last, close: q.price, high: Math.max(last.high, q.price), low: Math.min(last.low, q.price) }];
    }
    if (!q.open || !q.high || !q.low) return rows;
    const date = q.at.slice(0, 10).replace(/-/g, '');
    const today = { date, open: q.open, high: q.high, low: q.low, close: q.price, volume: q.volume ?? 0 };
    if (key(tf, last.date) !== key(tf, date)) return last.date < date ? [...rows, today] : rows;
    if (tf === 'D') return [...rows.slice(0, -1), today];
    return [...rows.slice(0, -1), { ...last, close: q.price, high: Math.max(last.high, q.high), low: Math.min(last.low, q.low) }];
  }
  return { FRAMES, key, group, minutes, adjust, live };
})();
if (typeof module !== 'undefined') module.exports = Candles;
