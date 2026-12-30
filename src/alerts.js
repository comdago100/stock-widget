// 목표가에 닿은 종목을 찾는다. 한 번 울린 조건은 해제해서 반복 알림을 막는다.
function checkAlerts(stocks, quotes) {
  const hits = [];
  const next = stocks.map((s) => {
    const p = quotes[s.code]?.price;
    if (!p) return s;
    const out = { ...s };
    if (s.above && p >= s.above) { hits.push({ code: s.code, name: s.name, dir: 'above', target: s.above, price: p }); out.above = null; }
    if (s.below && p <= s.below) { hits.push({ code: s.code, name: s.name, dir: 'below', target: s.below, price: p }); out.below = null; }
    return out;
  });
  return { hits, next };
}
module.exports = { checkAlerts };
