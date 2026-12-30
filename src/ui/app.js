const PIN = new URLSearchParams(location.search).get('pin');
const root = document.getElementById('app');
let S, macroList = [], version = '', canUpdate = false, update = { phase: 'idle' };
let panel = null; // null | 'add' | 'settings' | {edit: code}
const open = new Set();
const cards = new Map();

/* ---------- 작은 도구 ---------- */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x != null));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
function s(tag, props = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
const PATHS = {
  add: 'M8 3v10M3 8h10', expand: 'M4 6l4 4 4-4', gear: 'M2 5h7M12 5h2M2 11h2M7 11h7M10.5 3.5v3M5.5 9.5v3',
  hide: 'M3 8h10', back: 'M10 3L5 8l5 5', close: 'M4 4l8 8M12 4l-8 8',
};
const icon = (n) => s('svg', { class: 'icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: PATHS[n] }));
const iconBtn = (n, label, onclick, extra = {}) => h('button', { title: label, 'aria-label': label, onclick, ...extra }, icon(n));

const won = (n) => (n == null ? '–' : n.toLocaleString('ko-KR'));
const fixed = (n, d) => (n == null ? '–' : n.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (n) => (n == null ? '' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`);
const dir = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'soft');
const arrow = (n) => (n > 0 ? '▲' : n < 0 ? '▼' : '');
function vol(n) {
  if (n == null) return '–';
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}억`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString('ko-KR')}만`;
  return n.toLocaleString('ko-KR');
}
const afterHours = (q) => q?.over?.status === 'OPEN' && q.over.session !== 'REGULAR_MARKET';
const css = (v) => `var(--${v})`;

/* ---------- 오늘의 가격 폭: 회색은 저가~고가, 색 막대는 시가~현재가, 점은 현재가 ---------- */
function drawRange(svg, q) {
  svg.replaceChildren();
  if (!q?.high || !q.low || !q.open) return;
  const W = 64, x = (v) => (q.high === q.low ? W / 2 : 4 + ((v - q.low) / (q.high - q.low)) * (W - 8));
  const color = q.price > q.open ? css('up') : q.price < q.open ? css('down') : css('soft');
  const line = (a, b, stroke) => s('line', { x1: a, x2: b, y1: 8, y2: 8, stroke, 'stroke-width': 4, 'stroke-linecap': 'round' });
  svg.append(
    s('title', {}, document.createTextNode(`저가 ${won(q.low)}, 시가 ${won(q.open)}, 현재가 ${won(q.price)}, 고가 ${won(q.high)}`)),
    line(2, W - 2, css('track')), line(x(q.open), x(q.price), color),
    s('circle', { cx: x(q.price), cy: 8, r: 5, fill: color, stroke: 'rgb(var(--surface))', 'stroke-width': 2 }),
  );
}

/* ---------- 봉 차트 + 거래량: 끌면 과거, Ctrl+휠로 확대 ---------- */
const TAG = 60;
function when(d) {
  const day = `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
  return d.length > 8 ? `${d.slice(4, 6)}.${d.slice(6, 8)} ${d.slice(8, 10)}:${d.slice(10, 12)}` : day;
}
function chart(code) {
  const read = h('div', { class: 'chart-read' });
  const svg = s('svg', { class: 'chart', role: 'img', tabindex: 0 });
  const latest = h('button', { class: 'latest', hidden: true, onclick: () => { offset = 0; draw(); } }, '최신으로');
  let tf = 'D', base = [], end = false, quote = null, loading = false, failed = false, on = false;
  let offset = 0, step = 5.2, hover = -1, drag = null, loadedAt = 0, token = 0;

  const tabs = h('div', { class: 'frames', role: 'group', 'aria-label': '봉 종류' }, Candles.FRAMES.map(([k, t]) => h('button', { 'data-tf': k, onclick: () => {
    pick(k);
    api.set({ stocks: S.settings.stocks.map((x) => (x.code === code ? { ...x, tf: k } : x)) });
  } }, t)));
  function mark() { for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.tf === tf)); }
  function pick(k) {
    if (k === tf) return;
    tf = k; base = []; end = false; offset = 0; hover = -1; loadedAt = 0; failed = false; loading = false; token++;
    mark(); draw(); load(0);
  }
  async function load(need) {
    if (loading || !on) return;
    loading = true;
    const id = ++token;
    const r = await api.chart(code, tf, Math.max(need, base.length, tf === 'D' ? Math.ceil(svg.clientWidth / step) : 0));
    if (id !== token) return;
    loading = false; loadedAt = Date.now(); failed = !r;
    if (r) {
      // 과거를 보는 중에 새 봉이 생기면 보던 자리를 지킨다
      const seen = base[base.length - 1]?.date;
      const added = seen && offset ? r.candles.filter((c) => c.date > seen).length : 0;
      base = r.candles; end = r.end; offset += added;
    }
    draw();
  }

  function draw() {
    const W = svg.clientWidth, H = svg.clientHeight;
    svg.replaceChildren();
    if (!W || !on) return;
    const data = Candles.live(tf, base, quote);
    if (!data.length) { read.textContent = failed ? '차트를 불러오지 못했어요. 곧 다시 시도합니다.' : loading || !loadedAt ? '차트를 불러오는 중' : '아직 거래 기록이 없어요.'; latest.hidden = true; return; }
    const fit = Math.max(5, Math.floor((W - TAG) / step));
    offset = Math.max(0, Math.min(offset, data.length - Math.min(fit, data.length)));
    const right = data.length - Math.round(offset), left = Math.max(0, right - fit), rows = data.slice(left, right);
    if (left < fit && !end && !loading && !failed) load(data.length + (tf === 'W' ? 60 : 120));
    const n = rows.length, x0 = W - TAG - n * step, bw = Math.max(1.5, step - Math.min(2, step * .35)), PH = H - 28;
    const hi = Math.max(...rows.map((c) => c.high)), lo = Math.min(...rows.map((c) => c.low));
    const mv = Math.max(1, ...rows.map((c) => c.volume));
    const y = (v) => (hi === lo ? PH / 2 : 2 + ((hi - v) / (hi - lo)) * (PH - 4));
    rows.forEach((c, i) => {
      const cx = x0 + i * step + step / 2, color = c.close > c.open ? css('up') : c.close < c.open ? css('down') : css('soft');
      const top = y(Math.max(c.open, c.close)), vh = Math.max(1, (c.volume / mv) * 20);
      svg.append(
        s('line', { x1: cx, x2: cx, y1: y(c.high), y2: y(c.low), stroke: color, 'stroke-width': 1 }),
        s('rect', { x: cx - bw / 2, y: top, width: bw, rx: .8, height: Math.max(1, y(Math.min(c.open, c.close)) - top), fill: color }),
        s('rect', { x: cx - bw / 2, y: H - vh, width: bw, height: vh, rx: .8, fill: css('soft'), opacity: .42 }),
      );
    });
    const now = data[data.length - 1], ly = y(now.close), lc = css({ up: 'up', down: 'down' }[dir(quote?.change)] ?? 'soft');
    if (now.close <= hi && now.close >= lo) svg.append(s('line', { x1: 0, x2: W - TAG + 2, y1: ly, y2: ly, stroke: lc, 'stroke-width': 1, 'stroke-dasharray': '2 3', opacity: .7 }));
    const ty = Math.min(PH - 8, Math.max(8, ly));
    svg.append(
      s('rect', { x: W - TAG + 4, y: ty - 8, width: TAG - 4, height: 16, rx: 5, fill: lc }),
      s('text', { x: W - TAG / 2 + 2, y: ty + 3.5, 'text-anchor': 'middle' }, document.createTextNode(won(now.close))),
    );
    const at = hover < 0 ? -1 : Math.floor((hover - x0) / step), c = rows[at];
    if (c && !drag) {
      const cx = x0 + at * step + step / 2;
      svg.append(s('line', { x1: cx, x2: cx, y1: 0, y2: H, stroke: css('ink'), 'stroke-width': 1, opacity: .4 }));
      read.textContent = `${when(c.date)}  시 ${won(c.open)}  고 ${won(c.high)}  저 ${won(c.low)}  종 ${won(c.close)}  ${vol(c.volume)}`;
    } else if (n < fit && loading) read.textContent = '더 과거를 불러오는 중';
    else if (left === 0 && offset > 0) read.textContent = loading ? '더 과거를 불러오는 중' : `${when(rows[0].date)}부터의 기록입니다. 더 과거는 없어요.`;
    else read.textContent = `${when(rows[0].date)} ~ ${when(rows[n - 1].date)}  최고 ${won(hi)}  최저 ${won(lo)}`;
    read.title = read.textContent;
    latest.hidden = offset < 1;
    svg.setAttribute('aria-label', `${Candles.FRAMES.find(([k]) => k === tf)[1]}봉, ${when(rows[0].date)}부터 ${when(rows[n - 1].date)}까지, 최고 ${won(hi)}원, 최저 ${won(lo)}원. 좌우 화살표로 이동`);
  }

  svg.addEventListener('pointerdown', (e) => { if (e.button) return; svg.setPointerCapture(e.pointerId); drag = { x: e.clientX, from: offset }; svg.classList.add('grab'); });
  svg.addEventListener('pointermove', (e) => {
    if (drag) offset = drag.from + (e.clientX - drag.x) / step;
    else hover = e.offsetX;
    draw();
  });
  const drop = () => { drag = null; offset = Math.round(offset); svg.classList.remove('grab'); draw(); };
  svg.addEventListener('pointerup', drop); svg.addEventListener('pointercancel', drop);
  svg.addEventListener('pointerleave', () => { hover = -1; if (!drag) draw(); });
  svg.addEventListener('wheel', (e) => {
    if (e.ctrlKey) step = Math.min(18, Math.max(2, step * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) offset -= (e.deltaX || e.deltaY) / step / 2;
    else return;
    e.preventDefault(); draw();
  }, { passive: false });
  svg.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: 10, ArrowRight: -10 }[e.key];
    if (e.key === 'End') offset = 0; else if (move) offset += move; else return;
    e.preventDefault(); draw();
  });
  new ResizeObserver(draw).observe(svg);
  mark();
  return {
    el: h('div', { class: 'chart-box' }, h('div', { class: 'chart-top' }, tabs, latest), read, svg),
    set(frame, q, open) {
      on = open; quote = q;
      if (!on) return;
      if (frame !== tf) { pick(frame); return; }
      const age = Date.now() - loadedAt;
      if (!loading && age > (failed ? 10e3 : tf.endsWith('m') ? 30e3 : 30 * 60e3)) load(0);
      if (!drag) draw();
    },
  };
}

/* ---------- 종목 한 줄 ---------- */
function makeCard(code) {
  const name = h('div', { class: 'name' }), sub = h('div', { class: 'sub' });
  const price = h('div', { class: 'price' }), rate = h('div', { class: 'rate' });
  const range = s('svg', { class: 'range', viewBox: '0 0 64 16' });
  const rowKids = [h('div', { style: 'min-width:0' }, name, sub), range, h('div', { class: 'now' }, price, rate)];
  const row = PIN ? h('div', { class: 'row' }, rowKids) : h('button', { class: 'row', onclick: toggle, onkeydown: keyMove }, rowKids);
  const dd = Array.from({ length: 4 }, () => h('dd'));
  const ch = chart(code);
  const pinBtn = h('button', { onclick: togglePin });
  const detail = h('div', { class: 'detail' },
    h('dl', { class: 'ohlc' }, ['시가', '고가', '저가', '거래량'].map((t, i) => h('div', {}, h('dt', {}, t), dd[i]))),
    ch.el,
    PIN ? null : h('div', { class: 'acts' }, pinBtn,
      h('button', { onclick: () => show({ edit: code }) }, '알림과 보유'),
      h('button', { onclick: () => api.action('open', code) }, '네이버 증권'),
      h('button', { class: 'last', onclick: () => api.set({ stocks: S.settings.stocks.filter((x) => x.code !== code) }) }, '삭제')));
  const fold = h('div', { class: 'fold' }, detail);
  const el = h('div', { class: 'stock' }, row, fold);
  let last = null;

  function toggle() { open.has(code) ? open.delete(code) : open.add(code); render(); }
  function togglePin() {
    const pins = { ...S.settings.pins };
    pins[code] ? delete pins[code] : (pins[code] = {});
    api.set({ pins });
  }
  function keyMove(e) {
    if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const list = [...S.settings.stocks], i = list.findIndex((x) => x.code === code), j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (!list[j]) return;
    [list[i], list[j]] = [list[j], list[i]];
    api.set({ stocks: list });
  }
  if (!PIN) {
    row.draggable = true;
    row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', code));
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (e) => {
      e.preventDefault(); el.classList.remove('over');
      const from = e.dataTransfer.getData('text/plain'), list = [...S.settings.stocks];
      const i = list.findIndex((x) => x.code === from);
      if (i < 0 || from === code) return;
      const [m] = list.splice(i, 1);
      list.splice(list.findIndex((x) => x.code === code), 0, m);
      api.set({ stocks: list });
    });
  }

  return {
    el,
    update(st) {
      const q = S.quotes[code];
      name.textContent = st.name;
      name.title = `${st.name} ${code}`;
      let text = code;
      if (st.qty && st.avg && q) { const g = (q.price - st.avg) * st.qty; text = `평가손익 ${g > 0 ? '+' : ''}${won(Math.round(g))} (${pct((q.price / st.avg - 1) * 100)})`; }
      else if (afterHours(q)) text = `시간외 ${won(q.over.price)} ${pct(q.over.rate)}`;
      else if (st.above || st.below) text = `알림 ${[st.above && `${won(st.above)} 이상`, st.below && `${won(st.below)} 이하`].filter(Boolean).join(', ')}`;
      sub.textContent = text; sub.title = text;
      price.textContent = q ? won(q.price) : '–';
      price.classList.remove('tick-up', 'tick-down');
      if (q && last !== null && q.price !== last) { void price.offsetWidth; price.classList.add(q.price > last ? 'tick-up' : 'tick-down'); }
      if (q) last = q.price;
      rate.className = `rate ${dir(q?.change)}`;
      rate.textContent = q ? `${arrow(q.change)}${won(Math.abs(q.change ?? 0))} ${pct(q.rate)}` : '';
      drawRange(range, q);
      const on = !!PIN || S.settings.detail || open.has(code);
      fold.classList.toggle('on', on); el.classList.toggle('wide', on && !S.settings.detail); fold.inert = !on;
      if (!PIN) row.setAttribute('aria-expanded', on);
      if (on) {
        [won(q?.open), won(q?.high), won(q?.low), vol(q?.volume)].forEach((v, i) => { dd[i].textContent = v; });
        dd[3].title = q?.volume != null ? `${won(q.volume)}주` : '';
        pinBtn.textContent = S.settings.pins[code] ? '다시 붙이기' : '떼어내기';
      }
      ch.set(st.tf, q, on);
    },
  };
}

/* ---------- 화면 뼈대 ---------- */
// 지표가 한 칸만 다음 줄로 떨어지지 않도록 줄마다 고르게 나눈다
function layMacros() {
  const n = macros.children.length, fit = Math.max(2, Math.floor((macros.clientWidth - 12) / 100));
  if (n) macros.style.gridTemplateColumns = `repeat(${n <= fit ? n : Math.ceil(n / Math.ceil(n / fit))}, minmax(0, 1fr))`;
}
const status = h('div', { class: 'status' });
const macros = h('div', { class: 'macros' });
const list = h('div', { class: 'list' });
const foot = h('div', { class: 'foot', hidden: true, role: 'status' });
const expandBtn = iconBtn('expand', '모두 펼치기', () => { open.clear(); api.set({ detail: !S.settings.detail }); });
const shell = h('div', { class: 'shell' });

function show(p) {
  panel = p;
  if (!p) { shell.replaceChildren(h('div', { class: 'bar' }, h('strong', { class: 'brand' }, '개미굴'), status, iconBtn('add', '종목 추가', () => show('add')), expandBtn, iconBtn('gear', '설정', () => show('settings')), iconBtn('hide', '숨기기, 백그라운드에서 계속 실행 (Ctrl+Alt+H)', () => api.action('hide'))), macros, list, foot); render(); return; }
  const [title, body] = p === 'add' ? ['종목 추가', addPanel()] : p === 'settings' ? ['설정', settingsPanel()] : editPanel(p.edit);
  shell.replaceChildren(h('div', { class: 'bar' }, iconBtn('back', '돌아가기', () => show(null)), h('h1', {}, title)), body, foot);
  body.querySelector('input')?.focus();
}

function addPanel() {
  const out = h('div', { 'aria-live': 'polite' });
  let timer, seq = 0;
  const hint = () => out.replaceChildren(h('p', { class: 'note' }, '새로 상장한 종목도 네이버 증권에 올라오면 바로 검색됩니다.'));
  const input = h('input', { type: 'search', placeholder: '종목 이름이나 코드', 'aria-label': '종목 이름이나 코드', oninput: () => {
    clearTimeout(timer);
    const id = ++seq;
    if (!input.value.trim()) return hint();
    timer = setTimeout(async () => {
      let hits;
      try { hits = await api.search(input.value); } catch { if (id === seq) out.replaceChildren(h('p', { class: 'note' }, '검색하지 못했어요. 인터넷 연결을 확인하고 다시 입력해 주세요.')); return; }
      if (id !== seq) return;
      out.replaceChildren(...(hits.length ? hits.map(hitRow) : [h('p', { class: 'note' }, '찾는 종목이 없어요. 이름 일부나 6자리 코드로 검색해 보세요.')]));
    }, 200);
  } });
  function hitRow(x) {
    const has = () => S.settings.stocks.some((v) => v.code === x.code);
    const state = h('span', { class: 'soft' }, has() ? '추가됨' : `${x.market} ${x.code}`);
    return h('button', { class: 'hit', onclick: async () => {
      if (has()) return;
      await api.set({ stocks: [...S.settings.stocks, { code: x.code, name: x.name }] });
      state.textContent = '추가됨';
    } }, h('b', {}, x.name), state);
  }
  hint();
  return h('div', { class: 'panel' }, input, out);
}

function seg(key, opts) {
  const btns = opts.map(([v, t]) => h('button', { 'aria-pressed': String(S.settings[key] === v), onclick: () => {
    btns.forEach((b, i) => b.setAttribute('aria-pressed', String(opts[i][0] === v)));
    api.set({ [key]: v });
  } }, t));
  return h('div', { class: 'seg' }, btns);
}
function slider(key, min, label) {
  const o = h('output', {}, `${S.settings[key]}%`);
  const i = h('input', { type: 'range', min, max: 100, value: S.settings[key], 'aria-label': label, oninput: () => { o.textContent = `${i.value}%`; api.set({ [key]: +i.value }); } });
  return h('div', { class: 'field' }, h('span', {}, label), i, o);
}
const check = (key, label) => h('label', { class: 'field' }, h('span', {}, label), h('input', { type: 'checkbox', checked: S.settings[key], onchange: (e) => api.set({ [key]: e.target.checked }) }));
const field = (label, c) => h('div', { class: 'field' }, h('span', {}, label), c);

function settingsPanel() {
  const sel = h('select', { 'aria-label': '시세 갱신', onchange: (e) => api.set({ refresh: +e.target.value }) }, [[1, '실시간 (1초)'], [3, '3초마다'], [5, '5초마다'], [10, '10초마다']].map(([n, t]) => h('option', { value: n, selected: S.settings.refresh === n }, t)));
  return h('div', { class: 'panel' },
    h('h2', {}, '모양'),
    field('테마', seg('theme', [['system', '자동'], ['light', '라이트'], ['dark', '다크']])),
    slider('bg', 0, '배경 진하기'), slider('opacity', 20, '전체 진하기'),
    field('등락 색', seg('colors', [['kr', '빨강 상승'], ['us', '초록 상승']])),
    check('onTop', '항상 위에 표시'),
    field('클릭 통과', h('button', { onclick: () => api.action('lock') }, '켜기')),
    h('p', { class: 'note' }, '켜면 위젯 뒤의 창을 누를 수 있어요. Ctrl+Alt+L로 다시 끕니다.'),
    h('h2', {}, '지표'),
    h('div', { class: 'checks' }, macroList.map((m) => {
      const b = h('button', { 'aria-pressed': String(S.settings.macros.includes(m.id)), onclick: () => {
        const on = new Set(S.settings.macros); on.has(m.id) ? on.delete(m.id) : on.add(m.id);
        b.setAttribute('aria-pressed', String(on.has(m.id)));
        S.settings.macros = macroList.map((x) => x.id).filter((id) => on.has(id));
        api.set({ macros: S.settings.macros });
      } }, m.name);
      return b;
    })),
    h('h2', {}, '앱'),
    field('시세 갱신', sel),
    canUpdate ? check('autostart', '윈도우 시작 시 실행') : null,
    field(`버전 ${version}`, !canUpdate ? h('span', { class: 'soft' }, '체험용, 업데이트 안 됨') : h('button', { onclick: () => api.action('check-update') }, '업데이트 확인')),
    h('p', { class: 'note' }, '시세는 네이버 증권 공개 화면의 값이며 늦거나 다를 수 있습니다. 주문 전에는 증권사 앱에서 확인하세요.'));
}

function editPanel(code) {
  const st = S.settings.stocks.find((x) => x.code === code) ?? { name: code };
  const mk = (k, label) => { const i = h('input', { type: 'text', inputmode: 'numeric', value: st[k] ? won(st[k]) : '', 'aria-label': label }); return [i, field(label, i)]; };
  const [a, af] = mk('above', '이 가격 이상이면 알림'), [b, bf] = mk('below', '이 가격 이하면 알림'), [q, qf] = mk('qty', '보유 수량'), [v, vf] = mk('avg', '평균 매수가');
  const val = (i) => Number(i.value.replace(/[^\d.]/g, '')) || null;
  const form = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault();
    await api.set({ stocks: S.settings.stocks.map((x) => (x.code === code ? { ...x, above: val(a), below: val(b), qty: val(q), avg: val(v) } : x)) });
    show(null);
  } }, h('h2', {}, '목표가 알림'), af, bf, h('p', { class: 'note' }, '가격에 닿으면 한 번 알리고 꺼집니다.'),
  h('h2', {}, '보유'), qf, vf, h('p', { class: 'note' }, '입력한 값은 이 컴퓨터에만 저장됩니다.'), h('button', { class: 'primary' }, '저장'));
  return [st.name, form];
}

/* ---------- 갱신 ---------- */
function statusText() {
  const q = Object.values(S.quotes)[0] ?? Object.values(S.macros)[0];
  if (!S.updatedAt) return '시세를 불러오는 중';
  const t = new Date(S.updatedAt).toTimeString().slice(0, 8);
  return `${afterHours(q) ? '시간외' : q?.status === 'OPEN' ? '장중' : '장 마감'} ${t}`;
}
new ResizeObserver(layMacros).observe(macros);
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyLook() {
  const { theme, colors, bg } = S.settings, d = document.documentElement;
  d.dataset.theme = theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : theme;
  d.dataset.colors = colors;
  d.style.setProperty('--bg', bg / 100);
  d.classList.toggle('thin', bg < 60);
}
systemDark.addEventListener('change', () => S && applyLook());

function renderFoot() {
  const u = update;
  if (u.phase === 'ready') foot.replaceChildren(`${u.version} 버전이 준비됐어요.`, h('button', { class: 'primary', onclick: () => api.action('install-update') }, '다시 시작'));
  else if (u.phase === 'downloading') foot.replaceChildren(`${u.version} 버전을 받는 중 ${u.percent}%`);
  else if (panel === 'settings' && u.phase === 'latest') foot.replaceChildren('최신 버전입니다.');
  else if (panel === 'settings' && u.phase === 'error') foot.replaceChildren('업데이트를 확인하지 못했어요. 인터넷 연결을 확인해 주세요.');
  else if (S.error) foot.replaceChildren(S.error, h('button', { onclick: () => api.action('refresh') }, '다시 시도'));
  else { foot.hidden = true; return; }
  foot.hidden = false;
}

function render() {
  applyLook();
  if (PIN) {
    const st = S.settings.stocks.find((x) => x.code === PIN);
    if (st) cards.get(PIN).update(st);
    return;
  }
  renderFoot();
  if (panel) return;
  status.textContent = statusText();
  status.classList.toggle('live', !S.error && /장중|시간외/.test(status.textContent));
  const label = S.settings.detail ? '모두 접기' : '모두 펼치기';
  expandBtn.title = label; expandBtn.setAttribute('aria-label', label);
  expandBtn.setAttribute('aria-pressed', S.settings.detail);
  macros.hidden = !S.settings.macros.length;
  macros.replaceChildren(...macroList.filter((m) => S.settings.macros.includes(m.id)).map((m) => {
    const q = S.macros[m.id];
    return h('div', {}, h('span', { class: 'soft' }, m.name), h('b', {}, fixed(q?.price, m.digits)), h('span', { class: dir(q?.rate) }, q ? `${arrow(q.rate)} ${pct(q.rate)}` : ''));
  }));
  layMacros();
  const codes = S.settings.stocks.map((x) => x.code);
  for (const c of cards.keys()) if (!codes.includes(c)) cards.delete(c);
  const els = S.settings.stocks.map((st) => { if (!cards.has(st.code)) cards.set(st.code, makeCard(st.code)); return cards.get(st.code).el; });
  if (!els.length) els.push(h('div', { class: 'empty' }, h('p', {}, '관심 종목을 추가하면 여기에 시세가 나옵니다.'), h('button', { class: 'primary', onclick: () => show('add') }, '종목 추가')));
  if (els.length !== list.children.length || els.some((e, i) => list.children[i] !== e)) list.replaceChildren(...els);
  S.settings.stocks.forEach((st) => cards.get(st.code).update(st));
}

api.on('state', (v) => { S = v; render(); });
api.on('update', (v) => { update = v; if (S && !PIN) renderFoot(); });
api.init().then((v) => {
  ({ macroList, version, update, canUpdate } = v);
  S = v;
  root.append(shell);
  if (PIN) {
    document.body.classList.add('pin');
    cards.set(PIN, makeCard(PIN));
    shell.append(cards.get(PIN).el, iconBtn('close', '닫기', () => { const pins = { ...S.settings.pins }; delete pins[PIN]; api.set({ pins }); }, { class: 'close' }));
    render();
  } else show(null);
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel) show(null); });
