// 개발용 가짜 시세. WIDGET_SAMPLE=1 로 실행할 때만 쓰고 설치 파일에는 들어가지 않는다.
const BASE = { '005930': ['삼성전자', 100000], '000660': ['SK하이닉스', 500000], '035420': ['NAVER', 250000], '005380': ['현대차', 300000] };
const M = { KOSPI: 4000, KOSDAQ: 900, KPI200: 560, FX_USDKRW: 1450, FX_JPYKRW: 930, FX_EURKRW: 1690, FX_CNYKRW: 205, CLcv1: 60, LCOcv1: 64, GCcv1: 4300, DCBc1: 62, OIL_GSL: 1700, OIL_LO: 1600 };
const r = (a) => (Math.random() - 0.5) * a;
const day = new Date().toISOString();
const st = {};
const client = {
  stocks: async (codes) => Object.fromEntries(codes.map((c, i) => {
    const b = BASE[c]?.[1] ?? 50000, o = b * (1 + (i % 2 ? .008 : -.004));
    const x = (st[c] ??= { p: o, h: o * 1.012, l: o * .985, v: 8e6 });
    x.p = Math.round((x.p * (1 + r(.004))) / 100) * 100; x.h = Math.max(x.h, x.p); x.l = Math.min(x.l, x.p); x.v += 12345;
    return [c, { code: c, price: x.p, change: x.p - b, rate: (x.p / b - 1) * 100, open: Math.round(o), high: Math.round(x.h), low: Math.round(x.l), volume: x.v, status: 'OPEN', at: day, over: null }];
  })),
  indices: async (ids) => Object.fromEntries(ids.map((i) => [i, { price: M[i] * (1 + r(.004)), rate: r(2), status: 'OPEN' }])),
  marketIndex: async (_k, id) => ({ price: M[id] * (1 + r(.004)), rate: r(1) }),
  daily: async (c) => {
    let p = (BASE[c]?.[1] ?? 50000) * .85; const out = [];
    for (let i = 60; i > 0; i--) {
      const o = p, cl = p * (1 + r(.04) + .003), d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
      out.push({ date: d, open: Math.round(o), close: Math.round(cl), high: Math.round(Math.max(o, cl) * 1.01), low: Math.round(Math.min(o, cl) * .99), volume: 5e6 + Math.random() * 1e7 }); p = cl;
    }
    return out;
  },
  search: async (q) => Object.entries(BASE).filter(([c, [n]]) => c.includes(q) || n.includes(q)).map(([code, [name]]) => ({ code, name, market: '코스피' })),
};
module.exports = { client };
