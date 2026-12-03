/* Mi cartera — web app estática (GitHub Pages).
   Precios: data912 (vivo e histórico). MEP: dolarapi (hoy) y argentinadatos (histórico). IPC: argentinadatos.
   Sincronización: GitHub Contents API con un token del usuario guardado en su navegador. */
(() => {
  const LS = { base: 'cartera.v1', ops: 'cartera.ops.v1', gh: 'cartera.gh.v1', alerts: 'cartera.alerts.v1' };
  const SRC = {
    cedear: 'https://data912.com/live/arg_cedears',
    stock: 'https://data912.com/live/arg_stocks',
    corp: 'https://data912.com/live/arg_corp',
    bonds: 'https://data912.com/live/arg_bonds',
    mep: 'https://dolarapi.com/v1/dolares/bolsa'
  };
  const HIST = { cedear: 'https://data912.com/historical/cedears/', stock: 'https://data912.com/historical/stocks/' };
  const MEP_HIST = 'https://api.argentinadatos.com/v1/cotizaciones/dolares/bolsa';
  const IPC_API = 'https://api.argentinadatos.com/v1/finanzas/indices/inflacion';
  const META = {
    QQQ: ['ETF Nasdaq 100', 'EEUU', 'USD'], SPY: ['ETF S&P 500', 'EEUU', 'USD'], DIA: ['ETF Dow Jones', 'EEUU', 'USD'],
    BRKB: ['Financiero', 'EEUU', 'USD'], JPM: ['Financiero', 'EEUU', 'USD'], V: ['Financiero', 'EEUU', 'USD'],
    MELI: ['Consumo / e-commerce', 'Latinoamérica', 'USD'], AMZN: ['Consumo / e-commerce', 'EEUU', 'USD'],
    GOOGL: ['Comunicación', 'EEUU', 'USD'], META: ['Comunicación', 'EEUU', 'USD'], NFLX: ['Comunicación', 'EEUU', 'USD'],
    NVDA: ['Tecnología', 'EEUU', 'USD'], AMD: ['Tecnología', 'EEUU', 'USD'], AAPL: ['Tecnología', 'EEUU', 'USD'], MSFT: ['Tecnología', 'EEUU', 'USD'],
    NBIS: ['Tecnología', 'Países Bajos', 'USD'], TSLA: ['Consumo', 'EEUU', 'USD'], KO: ['Consumo básico', 'EEUU', 'USD'],
    YPFD: ['Energía', 'Argentina', 'ARS'], VIST: ['Energía', 'Argentina', 'USD'], PAMP: ['Energía', 'Argentina', 'ARS'],
    GGAL: ['Financiero', 'Argentina', 'ARS'], YM44O: ['Energía (ON)', 'Argentina', 'USD']
  };
  const REFRESH_MS = 60000;
  const $ = s => document.querySelector(s);
  const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }, del: k => { try { localStorage.removeItem(k); } catch (e) {} } };

  let base = null, port = null, ops = store.get(LS.ops, []), gh = store.get(LS.gh, null), alerts = store.get(LS.alerts, []);
  let live = {}, mepHoy = null, lastOk = null, retMode = 'u', expMode = 'activo', cur = 'ars', chMode = 'd', chUnit = 'n', attrKey = 'm0';
  const hist = {}, open = new Set(); let mepHist = null, ipcApi = null, histBusy = false, histErr = 0, seriesCache = null;

  // ---------- formato ----------
  const fA = x => '$ ' + Math.round(x).toLocaleString('es-AR');
  const fU = x => 'US$ ' + Math.round(x).toLocaleString('es-AR');
  const f2 = x => 'US$ ' + x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fN = x => x.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const fP = x => isFinite(x) ? (x >= 0 ? '+' : '−') + Math.abs(x * 100).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%' : '—';
  const fS = (x, usd) => (x >= 0 ? '+' : '−') + (usd ? fU(Math.abs(x)) : fA(Math.abs(x)));
  const cls = x => x >= 0 ? 'pos' : 'neg';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fd = s => s ? s.split('-').reverse().join('/') : '';
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const todayKey = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const num = v => { v = String(v ?? '').trim(); if (!v) return NaN; if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, ''); return parseFloat(v); };
  const metaOf = t => { const m = (port && port.meta && port.meta[t]) || {}; const d = META[t] || [];
    const l = port && port.allLots.find(x => x.ticker === t); const mk = l ? l.mercado : 'cedear';
    return { sector: m.sector || d[0] || 'Sin clasificar', pais: m.pais || d[1] || (mk === 'cedear' ? 'Exterior' : 'Argentina'), moneda: m.moneda || d[2] || (mk === 'stock' ? 'ARS' : 'USD') }; };

  // ---------- red ----------
  const getJSON = async (u, t = 15000, opt = {}) => {
    const c = new AbortController(); const id = setTimeout(() => c.abort(), t);
    try { const r = await fetch(u, { signal: c.signal, cache: 'no-store', ...opt }); if (!r.ok) throw new Error(r.status); return await r.json(); }
    finally { clearTimeout(id); }
  };
  const px = q => (q.c > 0 ? q.c : (q.px_bid > 0 && q.px_ask > 0 ? (q.px_bid + q.px_ask) / 2 : 0));

  // ---------- inflación ----------
  function ipcTable() {
    const t = { ...(port && port.ipc_mensual || {}) };
    if (ipcApi) for (const [k, v] of Object.entries(ipcApi)) t[k] = v;
    return t;
  }
  function ipcIndex(dateStr) {
    const tbl = ipcTable(), keys = Object.keys(tbl).sort();
    if (!keys.length) return 1;
    const d = dateStr ? new Date(dateStr + 'T12:00:00') : new Date();
    let idx = 1;
    for (const k of keys) {
      const [y, m] = k.split('-').map(Number), start = new Date(y, m - 1, 1), next = new Date(y, m, 1), r = 1 + tbl[k] / 100;
      if (d >= next) idx *= r; else if (d >= start) { idx *= r ** (d.getDate() / new Date(y, m, 0).getDate()); break; } else break;
    }
    return idx;
  }
  async function loadIpc() {
    try {
      const a = await getJSON(IPC_API, 15000); if (!Array.isArray(a)) return;
      const t = {}; for (const r of a) { const k = String(r.fecha).slice(0, 7); if (k >= '2020-01' && isFinite(r.valor)) t[k] = Number(r.valor); }
      if (Object.keys(t).length) { ipcApi = t; seriesCache = null; render(); }
    } catch (e) {}
  }

  // ---------- cartera efectiva ----------
  const isMine = () => { const ids = new Set([...(base.lotes || []), ...(base.ventas || []), ...(base.rentas || [])].map(x => x.id).filter(Boolean)); return ops.filter(o => !ids.has(o.id)); };
  function merged() {
    const mine = isMine();
    return { ...base,
      lotes: [...(base.lotes || []), ...mine.filter(o => o.op === 'compra').map(({ op, ...r }) => r)],
      ventas: [...(base.ventas || []), ...mine.filter(o => o.op === 'venta').map(({ op, ...r }) => r)],
      rentas: [...(base.rentas || []), ...mine.filter(o => o.op === 'renta').map(({ op, ...r }) => r)] };
  }
  function build() {
    const m = merged();
    const lotes = m.lotes.map(l => ({ ...l }));
    const allLots = lotes.map(l => ({ ...l }));
    const ventas = [...m.ventas].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const cerradas = [...(base.cerradas || [])];
    for (const v of ventas) {
      let q = v.cantidad, ca = 0, cu = 0, ent = null;
      for (const l of lotes.filter(l => l.ticker === v.ticker && l.fecha <= v.fecha).sort((a, b) => a.fecha.localeCompare(b.fecha))) {
        if (q <= 1e-9) break; const take = Math.min(q, l.cantidad); if (take <= 0) continue;
        const part = l.costo_ars * take / l.cantidad; ca += part; cu += part / l.mep_compra; ent = ent || l.fecha;
        l.cantidad -= take; l.costo_ars -= part; q -= take;
      }
      const sold = v.cantidad - q;
      if (sold > 0) { const f = sold / v.cantidad; cerradas.push({ activo: v.ticker, broker: v.broker || '', entrada: ent, salida: v.fecha, invertido_ars: ca, cobrado_ars: v.monto_ars * f, invertido_usd: cu, cobrado_usd: v.monto_ars * f / v.mep }); }
    }
    port = { ...m, lotes: lotes.filter(l => l.cantidad > 1e-9), allLots, ventasAll: ventas, cerradas };
    seriesCache = null;
  }

  // ---------- precios en vivo ----------
  async function refresh() {
    if (!port) return;
    setStatus('Actualizando precios…');
    const need = [...new Set([...port.allLots.map(l => l.mercado), ...alerts.map(a => a.mercado)])].filter(m => SRC[m]);
    const res = await Promise.allSettled(need.map(m => getJSON(SRC[m])));
    let fails = 0; const map = {};
    res.forEach((r, i) => { if (r.status !== 'fulfilled' || !Array.isArray(r.value)) { fails++; return; } for (const q of r.value) map[need[i] + ':' + String(q.symbol).toUpperCase()] = q; });
    let mep = null, src = '';
    try { const m = await getJSON(SRC.mep); const v = (Number(m.compra) + Number(m.venta)) / 2; if (v > 0) { mep = v; src = 'dolarapi'; } } catch (e) {}
    if (!mep) { try { const b = await getJSON(SRC.bonds); const f = s => b.find(q => q.symbol === s); const a = f('AL30'), d = f('AL30D'); if (a && d && px(a) > 0 && px(d) > 0) { mep = px(a) / px(d); src = 'AL30/AL30D'; } } catch (e) {} }
    if (!mep) { mep = port.mep_manual; src = 'manual'; }
    mepHoy = mep;
    if (Object.keys(map).length) { live = map; lastOk = new Date(); }
    seriesCache = null; render(); checkAlerts();
    const t = lastOk ? lastOk.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) : '—';
    if (need.length && fails === need.length) setStatus('Sin conexión a precios en vivo · usando precios manuales', 'err');
    else setStatus(`En vivo · ${t} · MEP ${fN(mepHoy)} (${src})${fails ? ' · alguna fuente falló' : ''}`, 'live');
  }
  function setStatus(t, c = '') { const s = $('#status'); s.textContent = t; s.className = 'status ' + c; }
  function priceOf(l) {
    const q = live[l.mercado + ':' + l.ticker.toUpperCase()];
    let p = q ? px(q) : 0; const isLive = p > 0;
    if (!isLive) p = Number(l.precio_manual) || 0;
    if (l.mercado === 'corp') p = p / 100;
    return { p, isLive, chg: q ? q.pct_change : null };
  }

  // ---------- posiciones ----------
  function calc() {
    const IH = ipcIndex(null), mep = mepHoy || port.mep_manual, g = {};
    for (const l of port.lotes) {
      const { p, isLive, chg } = priceOf(l);
      const o = { ...l, px: p, v: l.cantidad * p, c: l.costo_ars, cu: l.costo_ars / l.mep_compra, ii: ipcIndex(l.fecha) };
      o.vu = o.v / mep; o.ci = o.c * IH / o.ii;
      const x = g[l.ticker] ??= { a: l.ticker, b: new Set(), t: l.tipo, n: 0, c: 0, v: 0, cu: 0, vu: 0, ci: 0, lots: [], px: p, live: isLive, chg };
      x.b.add(l.broker); x.n += o.cantidad; x.c += o.c; x.v += o.v; x.cu += o.cu; x.vu += o.vu; x.ci += o.ci; x.lots.push(o);
    }
    return { G: Object.values(g).sort((a, b) => b.v - a.v), IH, mep };
  }
  const ret = (x, m) => m === 'u' ? x.vu / x.cu - 1 : m === 'a' ? x.v / x.c - 1 : x.v / x.ci - 1;

  // ---------- historia ----------
  async function loadHistory() {
    if (!port || histBusy) return;
    const keys = [...new Set(port.allLots.filter(l => HIST[l.mercado]).map(l => l.mercado + ':' + l.ticker)), 'cedear:SPY'].filter(k => !hist[k]);
    if (!keys.length && mepHist) return;
    histBusy = true; drawAnalysis();
    const from = port.allLots.reduce((m, l) => l.fecha < m ? l.fecha : m, todayKey());
    const jobs = keys.map(async k => {
      const [m, t] = k.split(':');
      try { const a = await getJSON(HIST[m] + encodeURIComponent(t), 25000); if (!Array.isArray(a)) throw 0;
        hist[k] = new Map(a.filter(r => r.date >= from && r.c > 0).map(r => [r.date, r.c])); }
      catch (e) { if (k !== 'cedear:SPY') histErr++; }
    });
    if (!mepHist) jobs.push((async () => { try { const a = await getJSON(MEP_HIST, 25000);
      mepHist = new Map(a.filter(r => r.fecha >= from).map(r => [r.fecha, (Number(r.compra) + Number(r.venta)) / 2]).filter(r => r[1] > 0)); } catch (e) { mepHist = new Map(); } })());
    await Promise.all(jobs);
    histBusy = false; seriesCache = null; drawAnalysis();
  }

  // Serie diaria de la cartera (ARS y USD) con aportes por activo.
  function series() {
    if (seriesCache) return seriesCache;
    const lots = port.allLots, vts = port.ventasAll || [], rts = port.rentas || [];
    if (!lots.length) return (seriesCache = []);
    const from = lots.reduce((m, l) => l.fecha < m ? l.fecha : m, '9999'), tk = todayKey();
    const daySet = new Set([tk]);
    for (const [k, h] of Object.entries(hist)) if (k !== 'cedear:SPY' || lots.some(l => l.ticker === 'SPY')) for (const d of h.keys()) if (d >= from && d <= tk) daySet.add(d);
    const D = [...daySet].sort();
    const keyOf = l => l.mercado + ':' + l.ticker, keys = [...new Set(lots.map(keyOf))];
    const liveP = k => { const [m, t] = k.split(':'); const q = live[k]; let p = q ? px(q) : 0; if (m === 'corp' && p) p /= 100; return p; };
    const last = {}; for (const k of keys) { const l = lots.find(x => keyOf(x) === k); last[k] = l.costo_ars / l.cantidad; }
    const mepKeys = mepHist ? [...mepHist.keys()].sort() : [];
    let mi = 0, mepLast = lots[0].mep_compra;
    const mepAt = d => { if (d === tk && mepHoy) return mepHoy; while (mi < mepKeys.length && mepKeys[mi] <= d) { mepLast = mepHist.get(mepKeys[mi]); mi++; } return mepLast; };
    const day0 = f => D.find(d => d >= f) || tk;
    const qty = {}; keys.forEach(k => qty[k] = 0);
    const out = []; let mepPrev = null;
    for (const d of D) {
      const prev = { ...last }, mep = mepAt(d), mp = mepPrev || mep;
      for (const k of keys) { const h = hist[k]; const lp = d === tk ? liveP(k) : 0; const p = lp || (h && h.get(d)); if (p) last[k] = p; }
      const by = {}; let pnl = 0, bA = 0, pnlU = 0, bU = 0;
      const add = (k, a, u) => { const o = by[k] ??= { a: 0, u: 0 }; o.a += a; o.u += u; pnl += a; pnlU += u; };
      for (const k of keys) if (qty[k]) { add(k, qty[k] * (last[k] - prev[k]), qty[k] * (last[k] / mep - prev[k] / mp)); bA += qty[k] * prev[k]; bU += qty[k] * prev[k] / mp; }
      for (const l of lots) if (day0(l.fecha) === d) { const k = keyOf(l); add(k, l.cantidad * last[k] - l.costo_ars, l.cantidad * last[k] / mep - l.costo_ars / l.mep_compra); bA += l.costo_ars; bU += l.costo_ars / l.mep_compra; qty[k] += l.cantidad; }
      for (const v of vts) if (day0(v.fecha) === d) { const k = keys.find(x => x.endsWith(':' + v.ticker)); if (!k) continue; add(k, v.monto_ars - v.cantidad * prev[k], v.monto_ars / v.mep - v.cantidad * prev[k] / mp); qty[k] -= v.cantidad; }
      for (const r of rts) if (day0(r.fecha) === d) { const k = keys.find(x => x.endsWith(':' + r.ticker)) || ('renta:' + r.ticker); add(k, r.monto_ars, r.monto_ars / (r.mep || mep)); }
      mepPrev = mep;
      if (bA > 0) out.push({ d, pnl, r: pnl / bA, pnlU, rU: bU > 0 ? pnlU / bU : 0, by, bA, bU, mep });
    }
    return (seriesCache = out);
  }

  // ---------- análisis ----------
  const U = () => cur === 'usd';
  function retData() {
    const s = series(), usd = U();
    const v = x => ({ pnl: usd ? x.pnlU : x.pnl, r: usd ? x.rU : x.r });
    if (chMode === 'd') return s.slice(-40).map(x => ({ k: x.d, lab: fd(x.d).slice(0, 5), ...v(x) }));
    const m = new Map();
    for (const x of s) { const k = x.d.slice(0, 7), o = m.get(k) || { k, pnl: 0, g: 1 }, y = v(x); o.pnl += y.pnl; o.g *= 1 + y.r; m.set(k, o); }
    return [...m.values()].map(o => ({ k: o.k, lab: MES[+o.k.slice(5) - 1] + ' ' + o.k.slice(2, 4), pnl: o.pnl, r: o.g - 1 }));
  }
  function svgBox(id) { const b = $(id); return b ? { b, W: b.clientWidth, H: b.clientHeight } : null; }
  function msg(b, t) { b.innerHTML = `<p class="sub small" style="padding:20px">${t}</p>`; }

  function drawReturns() {
    const o = svgBox('#chart'); if (!o) return; const { b, W, H } = o, usd = U();
    if (histBusy && !Object.keys(hist).length) return msg(b, 'Cargando historia de precios…');
    const data = retData(); if (!data.length) return msg(b, 'Sin datos todavía.');
    const val = x => chUnit === 'n' ? x.pnl : x.r, fmt = v => chUnit === 'n' ? fS(v, usd) : fP(v);
    const vs = data.map(val), lo = Math.min(0, ...vs), hi = Math.max(0, ...vs), span = (hi - lo) || 1;
    const padL = W < 520 ? 6 : 78, padR = 6, padT = 10, padB = 24, iw = W - padL - padR, ih = H - padT - padB;
    const y = v => padT + (hi - v) / span * ih, bw = iw / data.length, gap = Math.min(4, bw * .25);
    const ticks = W < 520 ? [] : [hi, lo].filter((v, i, a) => v !== 0 && a.indexOf(v) === i);
    const every = Math.ceil(data.length / Math.max(1, Math.floor(iw / 56)));
    b.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Retornos">
      ${ticks.map(t => `<line x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}" stroke="var(--rule)"/><text x="${padL - 6}" y="${y(t) + 4}" text-anchor="end" font-size="12" fill="var(--mut)">${esc(fmt(t))}</text>`).join('')}
      <line x1="${padL}" x2="${W - padR}" y1="${y(0)}" y2="${y(0)}" stroke="var(--mut)"/>
      ${data.map((x, i) => { const v = val(x), top = Math.min(y(v), y(0)), h = Math.max(1, Math.abs(y(v) - y(0))), w = Math.max(1, bw - gap);
        return `<g data-i="${i}"><rect x="${padL + i * bw}" y="${padT}" width="${bw}" height="${ih}" fill="transparent"/><rect x="${padL + i * bw + gap / 2}" y="${top}" width="${w}" height="${h}" rx="${Math.min(3, w / 2)}" fill="var(--${v >= 0 ? 'pos' : 'neg'})"/></g>`; }).join('')}
      ${data.map((x, i) => i % every ? '' : `<text x="${padL + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="12" fill="var(--mut)">${esc(x.lab)}</text>`).join('')}</svg>`;
    const sum = data.reduce((s, x) => s + x.pnl, 0), comp = data.reduce((g, x) => g * (1 + x.r), 1) - 1;
    $('#chSum').innerHTML = `${chMode === 'd' ? 'Últimas ' + data.length + ' ruedas' : data.length + ' meses'}: <b class="${cls(sum)}">${fS(sum, usd)}</b> · <b class="${cls(comp)}">${fP(comp)}</b>${histErr ? ' · faltan datos de algunos activos' : ''}`;
    b._tip = i => { const x = data[i]; return `<b>${esc(chMode === 'd' ? fd(x.k) : x.lab)}</b><br>${fS(x.pnl, usd)} · ${fP(x.r)}`; };
  }

  function benchSeries() {
    const s = series(); if (!s.length) return null;
    const usd = U(), spy = hist['cedear:SPY'], tk = todayKey();
    const spyLive = live['cedear:SPY'] ? px(live['cedear:SPY']) : 0;
    let g = 1, spy0 = null, spyLast = null, mep0 = s[0].mep, ipc0 = ipcIndex(s[0].d);
    const rows = [];
    for (const x of s) {
      g *= 1 + (usd ? x.rU : x.r);
      let sp = x.d === tk && spyLive ? spyLive : spy && spy.get(x.d); if (sp) spyLast = sp; sp = spyLast;
      const spV = sp ? (usd ? sp / x.mep : sp) : null; if (spV && spy0 == null) spy0 = spV;
      rows.push({ d: x.d, c: g - 1, spy: spV && spy0 ? spV / spy0 - 1 : null, mep: usd ? null : x.mep / mep0 - 1, ipc: usd ? null : ipcIndex(x.d) / ipc0 - 1 });
    }
    return rows;
  }
  const LINES = [['c', 'Tu cartera', 'var(--ink)'], ['spy', 'S&P 500 (SPY)', 'var(--s1)'], ['mep', 'Dólar MEP', 'var(--s2)'], ['ipc', 'Inflación', 'var(--s3)']];
  function drawBench() {
    const o = svgBox('#bench'); if (!o) return; const { b, W, H } = o, usd = U();
    if (histBusy && !Object.keys(hist).length) return msg(b, 'Cargando…');
    const rows = benchSeries(); if (!rows || rows.length < 2) return msg(b, 'Sin datos todavía.');
    const lines = LINES.filter(([k]) => rows.some(r => r[k] != null));
    $('#bmNote').textContent = `Desde ${fd(rows[0].d)} en ${usd ? 'dólares MEP' : 'pesos'}. La cartera encadena sus retornos diarios, así que lo que agregás o sacás no la mueve.`;
    $('#bmLegend').innerHTML = lines.map(([k, n, c]) => { const v = [...rows].reverse().find(r => r[k] != null)?.[k]; return `<span><i style="background:${c}"></i>${n} <b class="${cls(v)}">${fP(v)}</b></span>`; }).join('');
    const all = rows.flatMap(r => lines.map(([k]) => r[k]).filter(v => v != null)), lo = Math.min(0, ...all), hi = Math.max(0, ...all), span = (hi - lo) || 1;
    const padL = W < 520 ? 6 : 56, padR = 8, padT = 10, padB = 24, iw = W - padL - padR, ih = H - padT - padB;
    const x = i => padL + i / (rows.length - 1) * iw, y = v => padT + (hi - v) / span * ih;
    const path = k => { let d = '', pen = false; rows.forEach((r, i) => { if (r[k] == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r[k]).toFixed(1); pen = true; }); return d; };
    const months = []; rows.forEach((r, i) => { if (i === 0 || r.d.slice(0, 7) !== rows[i - 1].d.slice(0, 7)) months.push([i, MES[+r.d.slice(5, 7) - 1]]); });
    const every = Math.ceil(months.length / Math.max(1, Math.floor(iw / 50)));
    b.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Rendimiento acumulado">
      ${W < 520 ? '' : [hi, lo].filter(v => v).map(t => `<line x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}" stroke="var(--rule)"/><text x="${padL - 6}" y="${y(t) + 4}" text-anchor="end" font-size="12" fill="var(--mut)">${fP(t)}</text>`).join('')}
      <line x1="${padL}" x2="${W - padR}" y1="${y(0)}" y2="${y(0)}" stroke="var(--mut)"/>
      ${months.filter((m, i) => i % every === 0).map(([i, l]) => `<text x="${x(i)}" y="${H - 6}" font-size="12" fill="var(--mut)">${l}</text>`).join('')}
      ${lines.slice().reverse().map(([k, , c]) => `<path d="${path(k)}" fill="none" stroke="${c}" stroke-width="${k === 'c' ? 2.5 : 2}" stroke-linejoin="round"/>`).join('')}
      <line id="bmX" x1="0" x2="0" y1="${padT}" y2="${padT + ih}" stroke="var(--mut)" stroke-dasharray="3 3" visibility="hidden"/>
      <rect x="${padL}" y="${padT}" width="${iw}" height="${ih}" fill="transparent" data-bench="1"/></svg>`;
    b._bench = { rows, lines, padL, iw, x };
  }

  function drawRisk() {
    const s = series(), el = $('#risk'); if (!s.length) { el.innerHTML = ''; return; }
    const usd = U(), r = s.map(x => usd ? x.rU : x.r);
    let g = 1, peak = 1, mdd = 0, pk = s[0].d, trough = s[0].d, ddFrom = s[0].d;
    s.forEach((x, i) => { g *= 1 + r[i]; if (g > peak) { peak = g; pk = x.d; } const dd = g / peak - 1; if (dd < mdd) { mdd = dd; trough = x.d; ddFrom = pk; } });
    const cur_dd = g / peak - 1, n = r.length, mean = r.reduce((a, b) => a + b, 0) / n;
    const vol = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1)) * Math.sqrt(252);
    const bi = r.indexOf(Math.max(...r)), wi = r.indexOf(Math.min(...r));
    el.innerHTML = [
      ['Máxima caída', `<span class="neg">${fP(mdd)}</span>`, mdd ? `${fd(ddFrom)} → ${fd(trough)}` : 'sin caídas'],
      ['Caída actual', `<span class="${cur_dd < 0 ? 'neg' : 'pos'}">${fP(cur_dd)}</span>`, 'desde el último máximo'],
      ['Volatilidad anual', fP(vol).replace('+', ''), `${n} ruedas`],
      ['Mejor día', `<span class="pos">${fP(r[bi])}</span>`, fd(s[bi].d)],
      ['Peor día', `<span class="neg">${fP(r[wi])}</span>`, fd(s[wi].d)]
    ].map(([l, b, sm]) => `<div class="k"><span>${l}</span><b>${b}</b><small>${sm}</small></div>`).join('');
  }

  function drawAttr() {
    const s = series(), sel = $('#attrSel'); if (!s.length) { $('#attr').innerHTML = ''; return; }
    const months = [...new Set(s.map(x => x.d.slice(0, 7)))].reverse();
    const opts = [['m0', 'Este mes'], ['all', 'Desde el inicio'], ...months.slice(1).map(m => ['M' + m, MES[+m.slice(5) - 1] + ' ' + m.slice(0, 4)])];
    if (!opts.some(o => o[0] === attrKey)) attrKey = 'm0';
    sel.innerHTML = opts.map(([v, l]) => `<option value="${v}"${v === attrKey ? ' selected' : ''}>${l}</option>`).join('');
    const pick = attrKey === 'all' ? s : s.filter(x => x.d.slice(0, 7) === (attrKey === 'm0' ? months[0] : attrKey.slice(1)));
    const usd = U(), tot = {};
    for (const x of pick) for (const [k, v] of Object.entries(x.by)) { const t = k.split(':')[1]; const o = tot[t] ??= { a: 0, pts: 0 }; const val = usd ? v.u : v.a; o.a += val; o.pts += val / (usd ? x.bU : x.bA); }
    const R = Object.entries(tot).map(([t, o]) => ({ t, ...o })).sort((a, b) => b.a - a.a);
    const mx = Math.max(...R.map(r => Math.abs(r.a)), 1);
    const sum = R.reduce((a, r) => a + r.a, 0);
    $('#attr').innerHTML = R.map(r => `<div class="br br3"><span>${esc(r.t)}</span><div class="tr"><span class="z" style="left:50%"></span><i style="left:${r.a >= 0 ? 50 : 50 - Math.abs(r.a) / mx * 50}%;width:${Math.max(.4, Math.abs(r.a) / mx * 50)}%;background:var(--${r.a >= 0 ? 'pos' : 'neg'});border-radius:${r.a >= 0 ? '0 4px 4px 0' : '4px 0 0 4px'}"></i></div><span class="v ${cls(r.a)}">${fS(r.a, usd)}</span><span class="v ${cls(r.pts)}">${(r.pts >= 0 ? '+' : '−') + Math.abs(r.pts * 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })} pts</span></div>`).join('') +
      `<div class="br br3 tot"><span>Total</span><span></span><span class="v ${cls(sum)}">${fS(sum, usd)}</span><span></span></div>`;
  }
  function drawAnalysis() { if (!port) return; drawReturns(); drawBench(); drawRisk(); drawAttr(); }

  // ---------- render principal ----------
  function render() {
    if (!port) return;
    const { G, IH, mep } = calc();
    const T = G.reduce((s, x) => ({ c: s.c + x.c, v: s.v + x.v, cu: s.cu + x.cu, vu: s.vu + x.vu, ci: s.ci + x.ci }), { c: 0, v: 0, cu: 0, vu: 0, ci: 0 });
    const ru = ret(T, 'u'), ra = ret(T, 'a'), rr = ret(T, 'r');
    const RZ = (port.cerradas || []).map(r => ({ ...r, infl: ipcIndex(r.salida) / ipcIndex(r.entrada) }));
    const rzA = RZ.reduce((s, r) => s + r.cobrado_ars - r.invertido_ars, 0), rzU = RZ.reduce((s, r) => s + r.cobrado_usd - r.invertido_usd, 0);
    const RT = (port.rentas || []).slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
    const rtA = RT.reduce((s, r) => s + r.monto_ars, 0), rtU = RT.reduce((s, r) => s + r.monto_ars / r.mep, 0);

    $('#hl').textContent = G.length ? `${port.nombre || 'Tu cartera'} vale ${fU(T.vu)}: ${fP(ru)} en dólares sobre lo invertido` : 'Cargá tu cartera para empezar';
    $('#sub').textContent = `${G.length} activos · costo en dólar MEP de cada fecha de compra · MEP hoy ${fN(mep)}`;
    $('#kpis').innerHTML = !G.length ? '' : [
      ['Valor hoy', fA(T.v), `${fU(T.vu)} al MEP`],
      ['Resultado en USD', `<span class="${cls(ru)}">${fU(T.vu - T.cu)}</span>`, `${fP(ru)} · costo ${fU(T.cu)}`],
      ['Resultado en pesos', `<span class="${cls(ra)}">${fA(T.v - T.c)}</span>`, `${fP(ra)} nominal`],
      ['Real (ajust. IPC)', `<span class="${cls(rr)}">${fP(rr)}</span>`, 'vs. inflación desde cada compra'],
      ...(RZ.length ? [['Ganancias realizadas', `<span class="${cls(rzA)}">${fA(rzA)}</span>`, `${fU(rzU)} · operaciones cerradas`]] : []),
      ...(RT.length ? [['Dividendos y cupones', `<span class="pos">${fA(rtA)}</span>`, `${fU(rtU)} cobrados`]] : [])
    ].map(([l, b, s]) => `<div class="k"><span>${l}</span><b>${b}</b><small>${s}</small></div>`).join('');

    const R = G.map(x => ({ a: x.a, r: ret(x, retMode) }));
    const lo = Math.min(0, ...R.map(r => r.r)), hi = Math.max(0, ...R.map(r => r.r)), span = (hi - lo) || 1, z = -lo / span * 100;
    $('#bars').innerHTML = [...R].sort((a, b) => b.r - a.r).map(r => { const w = Math.abs(r.r) / span * 100, l = r.r >= 0 ? z : z - w;
      return `<div class="br" data-k="${esc(r.a)}"><span>${esc(r.a)}</span><div class="tr"><span class="z" style="left:${z}%"></span><i style="left:${l}%;width:${Math.max(w, .4)}%;background:var(--${r.r >= 0 ? 'pos' : 'neg'});border-radius:${r.r >= 0 ? '0 4px 4px 0' : '4px 0 0 4px'}"></i></div><span class="v ${cls(r.r)}">${fP(r.r)}</span></div>`; }).join('');

    const groups = {};
    for (const x of G) { const k = expMode === 'activo' ? x.a : metaOf(x.a)[expMode]; const o = groups[k] ??= { v: 0, items: [] }; o.v += x.v; o.items.push(x.a); }
    $('#al').innerHTML = Object.entries(groups).sort((a, b) => b[1].v - a[1].v).map(([k, o]) => `<div><div class="r"><span>${esc(k)} <span class="tag" style="display:inline">${expMode === 'activo' ? esc(metaOf(k).sector) : esc(o.items.join(', '))}</span></span><span>${(o.v / T.v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%</span></div><div class="t"><i style="width:${o.v / T.v * 100}%"></i></div></div>`).join('');

    const real = (x, lot) => lot ? x.v * x.ii / (x.c * IH) - 1 : x.v / x.ci - 1;
    const cells = (x, lot) => { const n = x.cantidad ?? x.n; return `<td>${fN(n)}</td><td>${lot ? '' : `${x.live ? '●' : '○'} ${fN(x.px)}`}</td><td class="${x.chg == null ? '' : cls(x.chg)}">${lot || x.chg == null ? '' : fP(x.chg / 100)}</td>
      <td>${f2(x.cu / n)}</td><td>${f2(x.vu / n)}</td><td>${fA(x.c)}</td><td>${fA(x.v)}</td><td>${fU(x.cu)}</td><td>${fU(x.vu)}</td>
      <td class="${cls(x.vu - x.cu)}">${fU(x.vu - x.cu)}</td><td class="${cls(x.vu / x.cu - 1)}">${fP(x.vu / x.cu - 1)}</td><td class="${cls(x.v / x.c - 1)}">${fP(x.v / x.c - 1)}</td><td class="${cls(real(x, lot))}">${fP(real(x, lot))}</td>`; };
    $('#tb tbody').innerHTML = G.length ? G.map(x => `<tr data-g="${esc(x.a)}" style="cursor:pointer"><td><b>${esc(x.a)}</b><span class="tag">${esc(x.t || '')} · ${esc([...x.b].join(', '))}</span></td>${cells(x)}</tr>` +
      (open.has(x.a) ? x.lots.map(l => `<tr class="lot"><td>↳ ${esc(fd(l.fecha))} · MEP ${fN(l.mep_compra)}</td>${cells(l, 1)}</tr>`).join('') : '')).join('')
      : `<tr><td colspan="14" class="empty">Todavía no hay cartera cargada.</td></tr>`;
    $('#tb tfoot').innerHTML = G.length ? `<tr><td>Total</td><td></td><td></td><td></td><td></td><td></td><td>${fA(T.c)}</td><td>${fA(T.v)}</td><td>${fU(T.cu)}</td><td>${fU(T.vu)}</td><td class="${cls(ru)}">${fU(T.vu - T.cu)}</td><td class="${cls(ru)}">${fP(ru)}</td><td class="${cls(ra)}">${fP(ra)}</td><td class="${cls(rr)}">${fP(rr)}</td></tr>` : '';

    $('#secRentas').hidden = !RT.length;
    $('#trent tbody').innerHTML = RT.map(r => `<tr><td>${esc(fd(r.fecha))}</td><td><b>${esc(r.ticker)}</b></td><td>${r.tipo === 'cupon' ? 'Cupón' : 'Dividendo'}</td><td>${fA(r.monto_ars)}</td><td>${f2(r.monto_ars / r.mep)}</td></tr>`).join('');
    $('#trent tfoot').innerHTML = RT.length ? `<tr><td>Total</td><td></td><td></td><td>${fA(rtA)}</td><td>${f2(rtU)}</td></tr>` : '';

    $('#secReal').hidden = !RZ.length;
    $('#tr tbody').innerHTML = RZ.map(r => `<tr><td><b>${esc(r.activo)}</b></td><td>${esc(r.broker)}</td><td>${esc(fd(r.entrada))}</td><td>${esc(fd(r.salida))}</td><td>${fA(r.invertido_ars)}</td><td class="${cls(r.cobrado_ars - r.invertido_ars)}">${fA(r.cobrado_ars - r.invertido_ars)}</td><td class="${cls(r.cobrado_ars / r.invertido_ars - 1)}">${fP(r.cobrado_ars / r.invertido_ars - 1)}</td><td class="${cls(r.cobrado_usd / r.invertido_usd - 1)}">${fP(r.cobrado_usd / r.invertido_usd - 1)}</td><td class="${cls(r.cobrado_ars / r.invertido_ars / r.infl - 1)}">${fP(r.cobrado_ars / r.invertido_ars / r.infl - 1)}</td></tr>`).join('');
    $('#tr tfoot').innerHTML = RZ.length ? `<tr><td>Total</td><td></td><td></td><td></td><td></td><td class="${cls(rzA)}">${fA(rzA)}</td><td></td><td>${fU(rzU)}</td><td></td></tr>` : '';

    const mine = isMine();
    $('#secOps').hidden = !mine.length;
    $('#tops tbody').innerHTML = mine.map(o => `<tr><td>${esc(fd(o.fecha))}</td><td>${{ compra: 'Compra', venta: 'Venta', renta: o.tipo === 'cupon' ? 'Cupón' : 'Dividendo' }[o.op]}</td><td><b>${esc(o.ticker)}</b></td><td>${o.cantidad ? fN(o.cantidad) : ''}</td><td>${fA(o.op === 'compra' ? o.costo_ars : o.monto_ars)}</td><td>${fN(o.op === 'compra' ? o.mep_compra : o.mep)}</td><td><button class="del" data-del="${esc(o.id)}">Eliminar</button></td></tr>`).join('');
    const p = $('#pending'); p.hidden = !mine.length;
    p.innerHTML = mine.length ? `${mine.length} operación${mine.length > 1 ? 'es' : ''} sin guardar en GitHub. ${gh ? '<button id="pSave" class="linkbtn">Guardar ahora</button>' : '<button id="pConn" class="linkbtn">Conectar GitHub</button>'}` : '';
    $('#btnSync').textContent = gh ? 'GitHub ✓' : 'GitHub';
    $('#tickers').innerHTML = [...new Set(port.allLots.map(l => l.ticker))].map(t => `<option value="${esc(t)}">`).join('');
    drawAnalysis();
  }

  // ---------- GitHub ----------
  const ghApi = p => `https://api.github.com/repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}/contents/${p}`;
  const ghHead = (raw) => ({ Authorization: 'Bearer ' + gh.token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
  const b64 = s => { const u = new TextEncoder().encode(s); let o = ''; for (let i = 0; i < u.length; i += 0x8000) o += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(o); };
  async function ghLoad() {
    const r = await fetch(ghApi('portfolio.json') + '?t=' + Date.now(), { headers: ghHead(true), cache: 'no-store' });
    if (r.status === 404) return null; if (!r.ok) throw new Error(r.status === 401 ? 'token inválido o vencido' : 'GitHub respondió ' + r.status);
    return JSON.parse(await r.text());
  }
  async function ghSaveNow() {
    if (!gh) throw new Error('GitHub no está conectado');
    setStatus('Guardando en GitHub…');
    const meta = await fetch(ghApi('portfolio.json'), { headers: ghHead(false), cache: 'no-store' });
    let sha; if (meta.ok) sha = (await meta.json()).sha; else if (meta.status !== 404) throw new Error(meta.status === 401 ? 'token inválido o vencido' : 'GitHub respondió ' + meta.status);
    let remote = null; try { remote = await ghLoad(); } catch (e) {}
    if (remote) { base = validate(remote); }
    const out = { ...merged(), actualizado: todayKey() };
    const r = await fetch(ghApi('portfolio.json'), { method: 'PUT', headers: { ...ghHead(false), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Actualizo cartera ' + todayKey(), content: b64(JSON.stringify(out, null, 1)), ...(sha ? { sha } : {}) }) });
    if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? 'el token no tiene permiso de escritura en ese repo' : r.status === 409 ? 'otro dispositivo guardó al mismo tiempo, probá de nuevo' : 'GitHub respondió ' + r.status);
    base = out; ops = []; store.set(LS.ops, ops); store.set(LS.base, base);
    build(); render(); setStatus('Guardado en GitHub · ' + new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }), 'live');
  }
  async function autoSave() { if (!gh || !isMine().length) return; try { await ghSaveNow(); } catch (e) { setStatus('No se pudo guardar en GitHub: ' + e.message, 'err'); } }

  // ---------- alertas ----------
  function checkAlerts() {
    let changed = false;
    for (const a of alerts) {
      const q = live[a.mercado + ':' + a.ticker]; if (!q || a.disparada) continue;
      const p = px(q); if (!(p > 0)) continue;
      if (a.cond === '>' ? p >= a.precio : p <= a.precio) { a.disparada = todayKey(); changed = true; notify(`${a.ticker} ${a.cond === '>' ? 'superó' : 'bajó de'} $${fN(a.precio)}`, `Ahora: $${fN(p)}`); }
    }
    if (changed) { store.set(LS.alerts, alerts); drawAlerts(); }
  }
  async function notify(title, body) {
    setStatus('🔔 ' + title + ' · ' + body, 'live');
    try { if (!('Notification' in window) || Notification.permission !== 'granted') return;
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      if (reg) reg.showNotification(title, { body, icon: 'icon-192.png', tag: title }); else new Notification(title, { body, icon: 'icon-192.png' }); } catch (e) {}
  }
  function drawAlerts() {
    $('#tal tbody').innerHTML = alerts.length ? alerts.map(a => { const q = live[a.mercado + ':' + a.ticker]; return `<tr><td><b>${esc(a.ticker)}</b></td><td>${a.cond === '>' ? 'sube a' : 'baja a'}</td><td>${fN(a.precio)}</td><td>${q ? fN(px(q)) : '—'}</td><td>${a.disparada ? 'Avisó ' + fd(a.disparada) + ' <button type="button" class="del" data-rearm="' + esc(a.id) + '">Reactivar</button>' : 'Activa'}</td><td><button type="button" class="del" data-adel="${esc(a.id)}">Eliminar</button></td></tr>`; }).join('')
      : '<tr><td colspan="6" class="empty">Sin alertas.</td></tr>';
  }

  // ---------- carga ----------
  function validate(p) {
    if (!p || !Array.isArray(p.lotes)) throw new Error('Falta la lista "lotes".');
    for (const l of p.lotes) {
      for (const k of ['ticker', 'mercado', 'fecha', 'cantidad', 'costo_ars', 'mep_compra']) if (l[k] == null || l[k] === '') throw new Error(`Lote sin "${k}": ${JSON.stringify(l).slice(0, 80)}`);
      if (!SRC[l.mercado]) throw new Error(`Mercado inválido "${l.mercado}" (usar cedear, stock o corp).`);
    }
    p.mep_manual = Number(p.mep_manual) || 1; p.ventas = p.ventas || []; p.rentas = p.rentas || [];
    return p;
  }
  function setBase(p, save) { base = validate(p); if (save) store.set(LS.base, base); build(); render(); refresh(); loadHistory(); }
  async function boot() {
    loadIpc();
    if (gh) { try { const p = await ghLoad(); if (p) { setBase(p, true); autoSave(); return; } } catch (e) { setStatus('GitHub: ' + e.message, 'err'); } }
    try { const p = await getJSON('portfolio.json?t=' + Date.now(), 8000); setBase(p, true); return; } catch (e) {}
    const saved = store.get(LS.base, null); if (saved) { try { setBase(saved, false); return; } catch (e) {} }
    base = { nombre: 'Tu cartera', lotes: [], cerradas: [], ventas: [], rentas: [], mep_manual: 1 };
    build(); render(); setStatus('Sin cartera cargada'); $('#dlg').showModal();
  }

  // ---------- eventos ----------
  const seg = (id, fn) => $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; $(id).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); fn(b); });
  seg('#retMode', b => { retMode = b.dataset.m; render(); });
  seg('#expMode', b => { expMode = b.dataset.v; render(); });
  seg('#cur', b => { cur = b.dataset.v; drawAnalysis(); });
  seg('#chMode', b => { chMode = b.dataset.v; drawReturns(); });
  seg('#chUnit', b => { chUnit = b.dataset.v; drawReturns(); });
  $('#attrSel').onchange = e => { attrKey = e.target.value; drawAttr(); };
  $('#tb tbody').addEventListener('click', e => { const r = e.target.closest('tr[data-g]'); if (!r) return; const k = r.dataset.g; open.has(k) ? open.delete(k) : open.add(k); render(); });
  $('#btnRefresh').onclick = () => { refresh(); loadIpc(); };
  $('#btnImport').onclick = () => { $('#dlgErr').textContent = ''; $('#dlg').showModal(); };
  $('#btnExport').onclick = () => {
    if (!base) return; const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...merged(), actualizado: todayKey() }, null, 1)], { type: 'application/json' }));
    a.download = 'portfolio.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#file').onchange = async e => { const f = e.target.files[0]; if (f) $('#paste').value = await f.text(); };
  $('#btnClear').onclick = async () => { store.del(LS.base); try { setBase(gh ? await ghLoad() : await getJSON('portfolio.json?t=' + Date.now()), true); $('#dlg').close(); } catch (e) { $('#dlgErr').textContent = 'No se pudo leer la del repo.'; } };
  $('#btnLoad').onclick = () => { try { setBase(JSON.parse($('#paste').value), true); $('#dlg').close(); autoSave(); } catch (e) { $('#dlgErr').textContent = 'No se pudo leer: ' + e.message; } };

  // nueva operación
  let opT = 'compra';
  const setT = t => { opT = t; document.querySelectorAll('#opTipo button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t));
    document.querySelectorAll('#opForm [data-only]').forEach(el => el.hidden = el.dataset.only !== t);
    document.querySelectorAll('#opForm [data-hide]').forEach(el => el.hidden = el.dataset.hide === t);
    $('#lblMonto').textContent = { compra: 'Monto total pagado ARS (con comisiones)', venta: 'Monto total cobrado ARS (neto de comisiones)', renta: 'Monto cobrado ARS (neto)' }[t];
    $('#opHint').textContent = t === 'renta' ? 'Si lo cobraste en dólares, multiplicá por el MEP de ese día. Si el ticker es una ON, se registra como cupón.' : ''; };
  $('#opTipo').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setT(b.dataset.t); });
  $('#btnOp').onclick = () => { $('#opForm').reset(); setT('compra'); $('#opErr').textContent = ''; $('#opFecha').value = todayKey(); $('#opMep').value = mepHoy ? fN(Math.round(mepHoy * 100) / 100) : ''; $('#dlgOp').showModal(); };
  $('#opTicker').addEventListener('change', () => { const l = port.allLots.find(x => x.ticker === $('#opTicker').value.trim().toUpperCase()); if (l) { $('#opMercado').value = l.mercado; $('#opBroker').value = l.broker || ''; } });
  $('#opFecha').addEventListener('change', () => { const d = $('#opFecha').value; if (d && mepHist && mepHist.size) { const k = [...mepHist.keys()].filter(x => x <= d).pop(); if (k && d !== todayKey()) $('#opMep').value = fN(Math.round(mepHist.get(k) * 100) / 100); } });
  $('#opCancel').onclick = () => $('#dlgOp').close();
  $('#opForm').addEventListener('submit', e => {
    e.preventDefault();
    const tk = $('#opTicker').value.trim().toUpperCase(), q = num($('#opCant').value), m = num($('#opMonto').value), mep = num($('#opMep').value), f = $('#opFecha').value, br = $('#opBroker').value.trim();
    if (!tk || !(m > 0) || !(mep > 0) || !f || (opT !== 'renta' && !(q > 0))) { $('#opErr').textContent = 'Completá ticker, fecha, cantidad, monto y MEP con números válidos.'; return; }
    const id = 'op-' + Date.now().toString(36);
    if (opT === 'venta') {
      const have = port.lotes.filter(l => l.ticker === tk && l.fecha <= f).reduce((s, l) => s + l.cantidad, 0);
      if (q > have + 1e-9) { $('#opErr').textContent = `Solo tenés ${fN(have)} de ${tk} a esa fecha.`; return; }
      ops.push({ id, op: 'venta', ticker: tk, broker: br, fecha: f, cantidad: q, monto_ars: m, mep });
    } else if (opT === 'renta') {
      const l = port.allLots.find(x => x.ticker === tk);
      ops.push({ id, op: 'renta', ticker: tk, broker: br, fecha: f, monto_ars: m, mep, tipo: l && l.mercado === 'corp' ? 'cupon' : 'dividendo' });
    } else {
      const mk = $('#opMercado').value, pxm = num($('#opPx').value);
      ops.push({ id, op: 'compra', ticker: tk, mercado: mk, broker: br || 'Broker', tipo: mk === 'cedear' ? 'CEDEAR' : mk === 'stock' ? 'Acción AR' : 'ON USD', fecha: f, cantidad: q, costo_ars: m, mep_compra: mep, precio_manual: pxm > 0 ? pxm : (mk === 'corp' ? m / q * 100 : m / q) });
    }
    store.set(LS.ops, ops); build(); render(); refresh(); loadHistory(); $('#dlgOp').close(); autoSave();
  });
  $('#tops').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; ops = ops.filter(o => o.id !== b.dataset.del); store.set(LS.ops, ops); build(); render(); });

  // GitHub
  const openSync = () => { const [o, r] = [location.hostname.split('.')[0], location.pathname.split('/').filter(Boolean)[0] || 'cartera'];
    $('#ghOwner').value = gh?.owner || (location.hostname.endsWith('github.io') ? o : ''); $('#ghRepo').value = gh?.repo || r; $('#ghToken').value = gh?.token || ''; $('#syncErr').textContent = ''; $('#dlgSync').showModal(); };
  $('#btnSync').onclick = openSync;
  $('#pending').addEventListener('click', e => { if (e.target.id === 'pConn') openSync(); if (e.target.id === 'pSave') ghSaveNow().catch(err => setStatus('No se pudo guardar: ' + err.message, 'err')); });
  $('#syncCancel').onclick = () => $('#dlgSync').close();
  $('#ghOff').onclick = () => { gh = null; store.del(LS.gh); render(); $('#dlgSync').close(); setStatus('GitHub desconectado en este dispositivo'); };
  $('#ghSave').onclick = async () => { try { await ghSaveNow(); $('#dlgSync').close(); } catch (e) { $('#syncErr').textContent = e.message; } };
  $('#syncForm').addEventListener('submit', async e => {
    e.preventDefault();
    gh = { owner: $('#ghOwner').value.trim(), repo: $('#ghRepo').value.trim(), token: $('#ghToken').value.trim() };
    $('#syncErr').textContent = 'Probando…';
    try { const p = await ghLoad(); store.set(LS.gh, gh); if (p) { base = validate(p); store.set(LS.base, base); build(); }
      if (isMine().length) await ghSaveNow(); render(); $('#dlgSync').close(); setStatus('GitHub conectado', 'live'); }
    catch (err) { gh = null; $('#syncErr').textContent = 'No se pudo conectar: ' + err.message; }
  });

  // alertas
  $('#btnAlerts').onclick = () => { drawAlerts(); $('#alErr').textContent = ''; $('#dlgAlerts').showModal(); };
  $('#alClose').onclick = () => $('#dlgAlerts').close();
  $('#alTicker').addEventListener('change', () => { const l = port.allLots.find(x => x.ticker === $('#alTicker').value.trim().toUpperCase()); if (l) $('#alMk').value = l.mercado; });
  $('#alForm').addEventListener('submit', async e => {
    e.preventDefault();
    const t = $('#alTicker').value.trim().toUpperCase(), p = num($('#alPx').value);
    if (!t || !(p > 0)) { $('#alErr').textContent = 'Completá ticker y precio.'; return; }
    alerts.push({ id: 'al-' + Date.now().toString(36), ticker: t, mercado: $('#alMk').value, cond: $('#alCond').value, precio: p, disparada: null });
    store.set(LS.alerts, alerts); $('#alPx').value = ''; drawAlerts();
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) {} }
    if ('Notification' in window && Notification.permission === 'denied') $('#alErr').textContent = 'Las notificaciones están bloqueadas: el aviso solo va a aparecer arriba en la app.';
    refresh();
  });
  $('#tal').addEventListener('click', e => { const d = e.target.closest('[data-adel]'), r = e.target.closest('[data-rearm]');
    if (d) alerts = alerts.filter(a => a.id !== d.dataset.adel); if (r) { const a = alerts.find(x => x.id === r.dataset.rearm); if (a) a.disparada = null; }
    if (d || r) { store.set(LS.alerts, alerts); drawAlerts(); } });

  // tooltips y gráficos
  const tip = $('#tip');
  const showTip = (e, html) => { tip.innerHTML = html; tip.style.display = 'block'; tip.style.left = Math.min(e.clientX + 12, innerWidth - 280) + 'px'; tip.style.top = (e.clientY + 12) + 'px'; };
  const hideTip = () => { tip.style.display = 'none'; const l = document.getElementById('bmX'); if (l) l.setAttribute('visibility', 'hidden'); };
  $('#bars').addEventListener('mousemove', e => { const r = e.target.closest('.br'); if (!r) return hideTip(); const x = calc().G.find(g => g.a === r.dataset.k); if (x) showTip(e, `<b>${esc(x.a)}</b><br>USD ${fP(ret(x, 'u'))} · ARS ${fP(ret(x, 'a'))} · real ${fP(ret(x, 'r'))}<br>${fU(x.cu)} → ${fU(x.vu)}`); });
  $('#bars').addEventListener('mouseleave', hideTip);
  $('#chart').addEventListener('pointermove', e => { const g = e.target.closest('g[data-i]'), b = $('#chart'); if (!g || !b._tip) return hideTip(); showTip(e, b._tip(+g.dataset.i)); });
  $('#chart').addEventListener('pointerleave', hideTip);
  $('#bench').addEventListener('pointermove', e => {
    const b = $('#bench'), o = b._bench; if (!o || !e.target.closest('[data-bench]')) return hideTip();
    const rect = b.getBoundingClientRect(), i = Math.max(0, Math.min(o.rows.length - 1, Math.round((e.clientX - rect.left - o.padL) / o.iw * (o.rows.length - 1)))), r = o.rows[i];
    const l = document.getElementById('bmX'); if (l) { l.setAttribute('x1', o.x(i)); l.setAttribute('x2', o.x(i)); l.setAttribute('visibility', 'visible'); }
    showTip(e, `<b>${fd(r.d)}</b>` + o.lines.filter(([k]) => r[k] != null).map(([k, n]) => `<br>${n}: ${fP(r[k])}`).join(''));
  });
  $('#bench').addEventListener('pointerleave', hideTip);
  const ro = new ResizeObserver(() => { if (port) { drawReturns(); drawBench(); } }); ro.observe($('#chart')); ro.observe($('#bench'));

  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  boot();
})();
