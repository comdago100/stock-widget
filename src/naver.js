// 네이버 증권 공개 시세를 읽어 앱에서 쓰는 모양으로 바꾼다. (비공식 API라 주소나 필드가 바뀌면 이 파일만 고치면 된다)
const POLL = 'https://polling.finance.naver.com/api/realtime';
const STOCK = 'https://stock.naver.com/api';
const MOBILE = 'https://m.stock.naver.com';

const MACROS = [
  { id: 'KOSPI', name: '코스피', kind: 'index', digits: 2 },
  { id: 'KOSDAQ', name: '코스닥', kind: 'index', digits: 2 },
  { id: 'KPI200', name: '코스피200', kind: 'index', digits: 2 },
  { id: 'FX_USDKRW', name: '달러', kind: 'exchange', digits: 2 },
  { id: 'FX_JPYKRW', name: '엔(100)', kind: 'exchange', digits: 2 },
  { id: 'FX_EURKRW', name: '유로', kind: 'exchange', digits: 2 },
  { id: 'FX_CNYKRW', name: '위안', kind: 'exchange', digits: 2 },
  { id: 'CLcv1', name: 'WTI유', kind: 'energy', digits: 2 },
  { id: 'LCOcv1', name: '브렌트유', kind: 'energy', digits: 2 },
  { id: 'DCBc1', name: '두바이유', kind: 'energy', digits: 2 },
  { id: 'OIL_GSL', name: '휘발유(L)', kind: 'energy', digits: 2 },
  { id: 'OIL_LO', name: '경유(L)', kind: 'energy', digits: 2 },
  { id: 'GCcv1', name: '국제 금', kind: 'metals', digits: 2 },
];

function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[,%\s]/g, '');
  if (!s || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// 등락 코드: 1 상한, 2 상승, 3 보합, 4 하한, 5 하락
function signed(value, dir) {
  const n = num(value);
  if (n === null) return null;
  const code = String(dir?.code ?? '');
  if (code === '4' || code === '5') return -Math.abs(n);
  if (code === '1' || code === '2') return Math.abs(n);
  if (code === '3') return 0;
  return n;
}

function parseQuote(d) {
  const price = num(d.closePrice);
  if (price === null) return null;
  // 시가·고가·저가·거래량은 일봉과 같은 기준(KRX+NXT 통합)이 있으면 그 값을 쓴다
  const t = num(d.integratedPriceInfo?.openPrice) ? d.integratedPriceInfo : d;
  const q = {
    code: d.itemCode ?? d.symbolCode ?? d.reutersCode,
    name: d.stockName ?? d.indexName ?? null,
    price,
    change: signed(d.compareToPreviousClosePrice, d.compareToPreviousPrice),
    rate: signed(d.fluctuationsRatio, d.compareToPreviousPrice),
    open: num(t.openPrice), high: num(t.highPrice), low: num(t.lowPrice),
    volume: num(t.accumulatedTradingVolume),
    status: d.marketStatus ?? null,
    at: d.localTradedAt ?? null,
    over: null,
  };
  const o = d.overMarketPriceInfo;
  if (o && num(o.overPrice) !== null) {
    q.over = {
      price: num(o.overPrice),
      rate: signed(o.fluctuationsRatio, o.compareToPreviousPrice),
      session: o.tradingSessionType ?? null,
      status: o.overMarketStatus ?? null,
    };
  }
  return q;
}

function parseMarketIndex(j) {
  const d = [j?.exchangeInfo, j?.marketIndexInfo, j?.datas?.[0], j?.result, j].find((x) => x && num(x.closePrice) !== null);
  if (!d) return null;
  const dir = d.fluctuationsType ?? d.compareToPreviousPrice;
  return {
    price: num(d.closePrice),
    change: signed(d.fluctuations ?? d.compareToPreviousClosePrice, dir),
    rate: signed(d.fluctuationsRatio, dir),
    at: d.localTradedAt ?? null,
  };
}

function parseDaily(j) {
  const rows = Array.isArray(j) ? j : j?.priceInfos ?? j?.result ?? [];
  return rows.map((r) => ({
    date: String(r.localTradedAt ?? r.localDate ?? '').replace(/-/g, '').slice(0, 8),
    open: num(r.openPrice), high: num(r.highPrice), low: num(r.lowPrice), close: num(r.closePrice),
    volume: num(r.accumulatedTradingVolume) ?? 0,
    change: signed(r.compareToPreviousClosePrice, r.compareToPreviousPrice),
  })).filter((c) => c.date.length === 8 && c.close && c.open && c.high && c.low)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

function parseSearch(j) {
  const items = j?.result?.items ?? j?.items ?? [];
  return items
    .filter((i) => /^[0-9A-Z]{6}$/.test(i.code ?? '') && (!i.nationCode || i.nationCode === 'KOR'))
    .map((i) => ({ code: i.code, name: i.name, market: i.typeName ?? '' }))
    .slice(0, 12);
}

// 1분봉: 직전 거래일과 오늘
function parseMinutes(j) {
  return [...(j?.lastPriceInfos ?? []), ...(j?.priceInfos ?? [])].map((r) => ({
    date: String(r.localDateTime ?? '').slice(0, 12),
    open: num(r.openPrice), high: num(r.highPrice), low: num(r.lowPrice), close: num(r.currentPrice),
    volume: num(r.accumulatedTradingVolume) ?? 0,
  })).filter((c) => c.date.length === 12 && c.close && c.open && c.high && c.low);
}

function createClient(fetchJson) {
  const enc = encodeURIComponent;
  const quotes = async (type, codes) => {
    const out = {};
    for (let i = 0; i < codes.length; i += 20) {
      const j = await fetchJson(`${POLL}/domestic/${type}/${codes.slice(i, i + 20).map(enc).join(',')}`);
      for (const d of j?.datas ?? []) {
        const q = parseQuote(d);
        if (q) out[q.code] = q;
      }
    }
    return out;
  };
  return {
    stocks: (codes) => quotes('stock', codes),
    indices: (codes) => quotes('index', codes),
    marketIndex: async (kind, id) => parseMarketIndex(await fetchJson(`${STOCK}/securityService/marketindex/${kind}/${enc(id)}`)),
    daily: async (code, page) => {
      const j = await fetchJson(`${MOBILE}/api/stock/${enc(code)}/price?pageSize=60&page=${page}`);
      return { rows: parseDaily(j), count: Array.isArray(j) ? j.length : 0 };
    },
    candles: async (code, tf) => parseDaily(await fetchJson(`${STOCK}/securityService/chart/domestic/item/${enc(code)}?periodType=${{ W: 'week', M: 'month', Y: 'year' }[tf]}Candle`)),
    minutes: async (code) => parseMinutes(await fetchJson(`${STOCK}/securityService/chart/domestic/item/${enc(code)}?periodType=day`)),
    search: async (text) => parseSearch(await fetchJson(`${STOCK}/autocomplete/search/autoComplete?query=${enc(text)}&target=stock`)),
  };
}

module.exports = { MACROS, num, signed, parseQuote, parseMarketIndex, parseDaily, parseSearch, parseMinutes, createClient };
