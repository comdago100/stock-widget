const { MACROS } = require('./naver');

// KST 평일 08:00~20:00 (NXT 포함) 밖에서는 천천히 조회한다
function marketHours(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600e3);
  const h = k.getUTCHours(), d = k.getUTCDay();
  return d >= 1 && d <= 5 && h >= 8 && h < 20;
}

class Feed {
  constructor(client, getSettings, onChange, isVisible = () => true) {
    Object.assign(this, { client, getSettings, onChange, isVisible });
    this.quotes = {}; this.macros = {};
    this.error = null; this.fails = 0; this.updatedAt = null; this.macroAt = 0; this.gen = 0;
  }
  start() { this.stopped = false; this.refresh(true); }
  stop() { this.stopped = true; this.gen++; clearTimeout(this.timer); }
  refresh(all) {
    if (this.stopped) return;
    if (all) this.macroAt = 0;
    clearTimeout(this.timer);
    this.loop(++this.gen);
  }
  delay() {
    // 위젯이 숨겨져 있을 때는 목표가 알림에 충분한 속도로만 조회한다
    const sec = this.getSettings().refresh;
    const base = marketHours() ? (this.isVisible() ? sec : Math.max(sec, 5)) * 1000 : 60e3;
    return this.fails ? Math.min(300e3, Math.max(base, 5000) * 2 ** Math.min(this.fails, 6)) : base;
  }
  async loop(gen) {
    const began = Date.now();
    const s = this.getSettings();
    const codes = s.stocks.map((x) => x.code);
    const want = MACROS.filter((m) => s.macros.includes(m.id));
    const idx = want.filter((m) => m.kind === 'index').map((m) => m.id);
    const slow = Date.now() - this.macroAt > 30e3 ? want.filter((m) => m.kind !== 'index') : [];
    if (slow.length) this.macroAt = Date.now();
    const main = await Promise.allSettled([
      codes.length ? this.client.stocks(codes) : {},
      idx.length ? this.client.indices(idx) : {},
      ...slow.map(async (m) => ({ [m.id]: await this.client.marketIndex(m.kind, m.id) })),
    ]);
    if (gen !== this.gen) return;
    const [st, ix, ...rest] = main;
    if (st.status === 'fulfilled') Object.assign(this.quotes, st.value);
    for (const r of [ix, ...rest]) if (r.status === 'fulfilled') {
      for (const [k, v] of Object.entries(r.value)) if (v) this.macros[k] = v;
    }
    const bad = main.filter((r) => r.status === 'rejected');
    for (const b of bad) console.error('시세 조회 실패:', b.reason?.message);
    if (st.status === 'rejected' || ix.status === 'rejected') {
      this.fails++; this.error = '시세를 받지 못했어요. 인터넷 연결을 확인해 주세요. 자동으로 다시 시도합니다.';
    } else { this.fails = 0; this.error = null; this.updatedAt = Date.now(); }
    this.onChange(st.status === 'fulfilled');
    this.timer = setTimeout(() => this.loop(gen), Math.max(250, this.delay() - (Date.now() - began)));
  }
  snapshot() {
    return { quotes: this.quotes, macros: this.macros, error: this.error, updatedAt: this.updatedAt };
  }
}
module.exports = { Feed, marketHours };
