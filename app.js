/* Mi cartera — web app estática (GitHub Pages). Precios en vivo: data912 + dolarapi. */
(() => {
  const LS = 'cartera.v1', LSOPS = 'cartera.ops.v1';
  const SRC = {
    cedear: 'https://data912.com/live/arg_cedears',
    stock: 'https://data912.com/live/arg_stocks',
    corp: 'https://data912.com/live/arg_corp',
    bonds: 'https://data912.com/live/arg_bonds',
    mep: 'https://dolarapi.com/v1/dolares/bolsa'
  };
  const REFRESH_MS = 60000;
  const $ = s => document.querySelector(s);

  let base = null, port = null, ops = [], live = {}, mepHoy = null, mepSrc = '', mode = 'u', lastOk = null;
  const open = new Set();

  // ---------- formato ----------
  const fA = x => '$ ' + Math.round(x).toLocaleString('es-AR');
  const fU = x => 'US$ ' + Math.round(x).toLocaleString('es-AR');
  const f2 = x => 'US$ ' + x.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fN = x => x.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  const fP = x => isFinite(x) ? (x >= 0 ? '+' : '−') + Math.abs(x * 100).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%' : '—';
  const cls = x => x >= 0 ? 'pos' : 'neg';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fd = s => s.split('-').reverse().join('/');

  // ---------- inflación ----------
  function ipcIndex(dateStr) {
    const tbl = port.ipc_mensual || {};
    const keys = Object.keys(tbl).sort();
    if (!keys.length) return 1;
    const d = dateStr ? new Date(dateStr + 'T12:00:00') : new Date();
    let idx = 1;
    for (const k of keys) {
      const [y, m] = k.split('-').map(Number);
      const start = new Date(y, m - 1, 1), next = new Date(y, m, 1);
      const r = 1 + tbl[k] / 100;
      if (d >= next) idx *= r;
      else if (d >= start) { idx *= r ** ((d.getDate()) / new Date(y, m, 0).getDate()); break; }
      else break;
    }
    return idx;
  }

  // ---------- cartera efectiva (base + operaciones locales, ventas FIFO) ----------
  function build() {
    const ids = new Set([...(base.lotes || []), ...(base.ventas || [])].map(x => x.id).filter(Boolean));
    const mine = ops.filter(o => !ids.has(o.id));
    const lotes = [...(base.lotes || []), ...mine.filter(o => o.op === 'compra')].map(l => ({ ...l }));
    const ventas = [...(base.ventas || []), ...mine.filter(o => o.op === 'venta')].sort((a, b) => a.fecha.localeCompare(b.fecha));
    const cerradas = [...(base.cerradas || [])];
    for (const v of ventas) {
      let q = v.cantidad, ca = 0, cu = 0, ent = null;
      const ls = lotes.filter(l => l.ticker === v.ticker && l.fecha <= v.fecha).sort((a, b) => a.fecha.localeCompare(b.fecha));
      for (const l of ls) {
        if (q <= 1e-9) break;
        const take = Math.min(q, l.cantidad); if (take <= 0) continue;
        const part = l.costo_ars * take / l.cantidad;
        ca += part; cu += part / l.mep_compra; ent = ent || l.fecha;
        l.cantidad -= take; l.costo_ars -= part; q -= take;
      }
      const sold = v.cantidad - q;
      if (sold > 0) {
        const f = sold / v.cantidad;
        cerradas.push({ activo: v.ticker, broker: v.broker || '', entrada: ent, salida: v.fecha, invertido_ars: ca, cobrado_ars: v.monto_ars * f, invertido_usd: cu, cobrado_usd: v.monto_ars * f / v.mep });
      }
    }
    port = { ...base, lotes: lotes.filter(l => l.cantidad > 1e-9), cerradas };
  }
  const saveOps = () => { try { localStorage.setItem(LSOPS, JSON.stringify(ops)); } catch (e) {} };

  // ---------- datos en vivo ----------
  const getJSON = async (u, t = 12000) => {
    const c = new AbortController(); const id = setTimeout(() => c.abort(), t);
    try { const r = await fetch(u, { signal: c.signal, cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return await r.json(); }
    finally { clearTimeout(id); }
  };
  const px = q => (q.c > 0 ? q.c : (q.px_bid > 0 && q.px_ask > 0 ? (q.px_bid + q.px_ask) / 2 : 0));

  async function refresh() {
    if (!port) return;
    setStatus('Actualizando precios…');
    const need = [...new Set(port.lotes.map(l => l.mercado))].filter(m => SRC[m]);
    const res = await Promise.allSettled(need.map(m => getJSON(SRC[m])));
    let fails = 0; const map = {};
    res.forEach((r, i) => {
      if (r.status !== 'fulfilled' || !Array.isArray(r.value)) { fails++; return; }
      for (const q of r.value) map[need[i] + ':' + String(q.symbol).toUpperCase()] = q;
    });
    // MEP
    let mep = null, src = '';
    try { const m = await getJSON(SRC.mep); const v = (Number(m.compra) + Number(m.venta)) / 2; if (v > 0) { mep = v; src = 'dolarapi (bolsa)'; } } catch (e) {}
    if (!mep) {
      try {
        const b = await getJSON(SRC.bonds); const f = s => b.find(q => q.symbol === s);
        const a = f('AL30'), d = f('AL30D'); if (a && d && px(a) > 0 && px(d) > 0) { mep = px(a) / px(d); src = 'AL30/AL30D'; }
      } catch (e) {}
    }
    if (!mep) { mep = port.mep_manual; src = 'manual'; }
    mepHoy = mep; mepSrc = src;
    if (Object.keys(map).length) { live = map; lastOk = new Date(); }
    render();
    const t = lastOk ? lastOk.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
    if (fails === need.length) setStatus('Sin conexión a precios en vivo · usando precios manuales', 'err');
    else setStatus(`En vivo · ${t} · MEP ${fN(mepHoy)} (${src})${fails ? ' · algunas fuentes fallaron' : ''}`, 'live');
  }
  function setStatus(t, c = '') { const s = $('#status'); s.textContent = t; s.className = 'status ' + c; }

  // ---------- cálculo ----------
  function priceOf(l) {
    const q = live[l.mercado + ':' + l.ticker.toUpperCase()];
    let p = q ? px(q) : 0, isLive = p > 0;
    if (!isLive) p = Number(l.precio_manual) || 0;
    if (l.mercado === 'corp') p = p / 100; // ONs cotizan cada 100 VN (también precio_manual)
    return { p, isLive, chg: q ? q.pct_change : null };
  }
  function calc() {
    const IH = ipcIndex(null), mep = mepHoy || port.mep_manual;
    const g = {};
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

  // ---------- render ----------
  function render() {
    if (!port) return;
    const { G, IH, mep } = calc();
    const T = G.reduce((s, x) => ({ c: s.c + x.c, v: s.v + x.v, cu: s.cu + x.cu, vu: s.vu + x.vu, ci: s.ci + x.ci }), { c: 0, v: 0, cu: 0, vu: 0, ci: 0 });
    const ru = ret(T, 'u'), ra = ret(T, 'a'), rr = ret(T, 'r');
    const RZ = (port.cerradas || []).map(r => ({ ...r, infl: ipcIndex(r.salida) / ipcIndex(r.entrada) }));
    const rzA = RZ.reduce((s, r) => s + r.cobrado_ars - r.invertido_ars, 0), rzU = RZ.reduce((s, r) => s + r.cobrado_usd - r.invertido_usd, 0);

    $('#hl').textContent = G.length ? `${port.nombre || 'Tu cartera'} vale ${fU(T.vu)}: ${fP(ru)} en dólares sobre lo invertido` : 'Cargá tu cartera para empezar';
    $('#sub').textContent = `${G.length} activos · costo en dólar MEP de cada fecha de compra · MEP hoy ${fN(mep)}`;
    $('#kpis').innerHTML = !G.length ? '' : [
      ['Valor hoy', fA(T.v), `${fU(T.vu)} al MEP`],
      ['Resultado en USD', `<span class="${cls(ru)}">${fU(T.vu - T.cu)}</span>`, `${fP(ru)} · costo ${fU(T.cu)}`],
      ['Resultado en pesos', `<span class="${cls(ra)}">${fA(T.v - T.c)}</span>`, `${fP(ra)} nominal`],
      ['Real (ajust. IPC)', `<span class="${cls(rr)}">${fP(rr)}</span>`, 'vs. inflación desde cada compra'],
      ...(RZ.length ? [['Ganancias realizadas', `<span class="${cls(rzA)}">${fA(rzA)}</span>`, `${fU(rzU)} · operaciones cerradas`]] : [])
    ].map(([l, b, s]) => `<div class="k"><span>${l}</span><b>${b}</b><small>${s}</small></div>`).join('');

    // barras
    const R = G.map(x => ({ a: x.a, r: ret(x, mode) }));
    const lo = Math.min(0, ...R.map(r => r.r)), hi = Math.max(0, ...R.map(r => r.r)), span = (hi - lo) || 1, z = -lo / span * 100;
    $('#bars').innerHTML = [...R].sort((a, b) => b.r - a.r).map(r => {
      const w = Math.abs(r.r) / span * 100, l = r.r >= 0 ? z : z - w;
      return `<div class="br" data-k="${esc(r.a)}"><span>${esc(r.a)}</span><div class="tr"><span class="z" style="left:${z}%"></span><i style="left:${l}%;width:${Math.max(w, .4)}%;background:var(--${r.r >= 0 ? 'pos' : 'neg'});border-radius:${r.r >= 0 ? '0 4px 4px 0' : '4px 0 0 4px'}"></i></div><span class="v ${cls(r.r)}">${fP(r.r)}</span></div>`;
    }).join('');
    $('#al').innerHTML = G.map(x => `<div><div class="r"><span>${esc(x.a)} <span class="tag" style="display:inline">${esc(x.t)} · ${esc([...x.b].join(', '))}</span></span><span>${(x.v / T.v * 100).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%</span></div><div class="t"><i style="width:${x.v / T.v * 100}%"></i></div></div>`).join('');

    // tabla
    const real = (x, lot) => lot ? x.v * x.ii / (x.c * IH) - 1 : x.v / x.ci - 1;
    const cells = (x, lot) => `<td>${fN(x.cantidad ?? x.n)}</td>
      <td>${lot ? '' : `${x.live ? '●' : '○'} ${fN(x.px)}`}</td>
      <td class="${x.chg == null ? '' : cls(x.chg)}">${lot || x.chg == null ? '' : fP(x.chg / 100)}</td>
      <td>${f2(x.cu / (x.cantidad ?? x.n))}</td><td>${f2(x.vu / (x.cantidad ?? x.n))}</td>
      <td>${fA(x.c)}</td><td>${fA(x.v)}</td><td>${fU(x.cu)}</td><td>${fU(x.vu)}</td>
      <td class="${cls(x.vu - x.cu)}">${fU(x.vu - x.cu)}</td><td class="${cls(x.vu / x.cu - 1)}">${fP(x.vu / x.cu - 1)}</td>
      <td class="${cls(x.v / x.c - 1)}">${fP(x.v / x.c - 1)}</td><td class="${cls(real(x, lot))}">${fP(real(x, lot))}</td>`;
    $('#tb tbody').innerHTML = G.length ? G.map(x =>
      `<tr data-g="${esc(x.a)}" style="cursor:pointer"><td><b>${esc(x.a)}</b><span class="tag">${esc(x.t)} · ${esc([...x.b].join(', '))}</span></td>${cells(x)}</tr>` +
      (open.has(x.a) ? x.lots.map(l => `<tr class="lot"><td>↳ ${esc(fd(l.fecha))} · MEP ${fN(l.mep_compra)}</td>${cells(l, 1)}</tr>`).join('') : '')
    ).join('') : `<tr><td colspan="14" class="empty">Todavía no hay cartera cargada. Tocá <b>Cargar cartera</b>.</td></tr>`;
    $('#tb tfoot').innerHTML = G.length ? `<tr><td>Total</td><td></td><td></td><td></td><td></td><td></td><td>${fA(T.c)}</td><td>${fA(T.v)}</td><td>${fU(T.cu)}</td><td>${fU(T.vu)}</td><td class="${cls(ru)}">${fU(T.vu - T.cu)}</td><td class="${cls(ru)}">${fP(ru)}</td><td class="${cls(ra)}">${fP(ra)}</td><td class="${cls(rr)}">${fP(rr)}</td></tr>` : '';

    $('#secReal').hidden = !RZ.length;
    $('#tr tbody').innerHTML = RZ.map(r => `<tr><td><b>${esc(r.activo)}</b></td><td>${esc(r.broker)}</td><td>${esc(fd(r.entrada))}</td><td>${esc(fd(r.salida))}</td><td>${fA(r.invertido_ars)}</td><td class="${cls(r.cobrado_ars - r.invertido_ars)}">${fA(r.cobrado_ars - r.invertido_ars)}</td><td class="${cls(r.cobrado_ars / r.invertido_ars - 1)}">${fP(r.cobrado_ars / r.invertido_ars - 1)}</td><td class="${cls(r.cobrado_usd / r.invertido_usd - 1)}">${fP(r.cobrado_usd / r.invertido_usd - 1)}</td><td class="${cls(r.cobrado_ars / r.invertido_ars / r.infl - 1)}">${fP(r.cobrado_ars / r.invertido_ars / r.infl - 1)}</td></tr>`).join('');
    $('#tr tfoot').innerHTML = RZ.length ? `<tr><td>Total</td><td></td><td></td><td></td><td></td><td class="${cls(rzA)}">${fA(rzA)}</td><td></td><td>${fU(rzU)}</td><td></td></tr>` : '';

    const ids = new Set([...(base.lotes || []), ...(base.ventas || [])].map(x => x.id).filter(Boolean));
    const mine = ops.filter(o => !ids.has(o.id));
    $('#secOps').hidden = !mine.length;
    $('#tops tbody').innerHTML = mine.map(o => `<tr><td>${esc(fd(o.fecha))}</td><td>${o.op === 'compra' ? 'Compra' : 'Venta'}</td><td><b>${esc(o.ticker)}</b></td><td>${fN(o.cantidad)}</td><td>${fA(o.op === 'compra' ? o.costo_ars : o.monto_ars)}</td><td>${fN(o.op === 'compra' ? o.mep_compra : o.mep)}</td><td><button class="del" data-del="${esc(o.id)}">Eliminar</button></td></tr>`).join('');
    $('#tickers').innerHTML = [...new Set(port.lotes.map(l => l.ticker))].map(t => `<option value="${esc(t)}">`).join('');
    const est = (port.ipc_estimados || []);
    $('#ipcNote').textContent = est.length ? `Meses estimados (no oficiales todavía): ${est.join(', ')}. Actualizalos en el JSON cuando salga el dato del INDEC.` : '';
  }

  // ---------- carga / guardado ----------
  function validate(p) {
    if (!p || !Array.isArray(p.lotes)) throw new Error('Falta la lista "lotes".');
    for (const l of p.lotes) {
      for (const k of ['ticker', 'mercado', 'fecha', 'cantidad', 'costo_ars', 'mep_compra'])
        if (l[k] == null || l[k] === '') throw new Error(`Lote sin "${k}": ${JSON.stringify(l).slice(0, 80)}`);
      if (!SRC[l.mercado]) throw new Error(`Mercado inválido "${l.mercado}" (usar cedear, stock o corp).`);
    }
    p.mep_manual = Number(p.mep_manual) || 1;
    return p;
  }
  function setPort(p, save = true) {
    base = validate(p);
    if (save) try { localStorage.setItem(LS, JSON.stringify(base)); } catch (e) {}
    build(); render(); refresh();
  }
  async function boot() {
    try { ops = JSON.parse(localStorage.getItem(LSOPS) || '[]') || []; } catch (e) { ops = []; }
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) {}
    if (saved) { try { setPort(saved, false); return; } catch (e) {} }
    try { const p = await getJSON('portfolio.json', 6000); setPort(p, false); return; } catch (e) {}
    base = { nombre: 'Tu cartera', lotes: [], cerradas: [], mep_manual: 1 };
    build(); render(); setStatus('Sin cartera cargada');
    $('#dlg').showModal();
  }

  // ---------- eventos ----------
  $('.seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-pressed', x === b)); render(); });
  $('#tb tbody').addEventListener('click', e => { const r = e.target.closest('tr[data-g]'); if (!r) return; const k = r.dataset.g; open.has(k) ? open.delete(k) : open.add(k); render(); });
  $('#btnRefresh').onclick = refresh;
  $('#btnImport').onclick = () => { $('#dlgErr').textContent = ''; $('#dlg').showModal(); };
  $('#btnExport').onclick = () => {
    if (!base) return;
    const ids = new Set([...(base.lotes || []), ...(base.ventas || [])].map(x => x.id).filter(Boolean));
    const mine = ops.filter(o => !ids.has(o.id));
    const out = { ...base, actualizado: new Date().toISOString().slice(0, 10),
      lotes: [...(base.lotes || []), ...mine.filter(o => o.op === 'compra')],
      ventas: [...(base.ventas || []), ...mine.filter(o => o.op === 'venta')] };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
    a.download = 'portfolio.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); return;
  };
  $('#file').onchange = async e => { const f = e.target.files[0]; if (f) $('#paste').value = await f.text(); };
  $('#btnExample').onclick = async () => { try { $('#paste').value = JSON.stringify(await getJSON('portfolio.example.json'), null, 1); } catch (e) { $('#dlgErr').textContent = 'No se pudo cargar el ejemplo.'; } };
  $('#btnClear').onclick = async () => {
    try { localStorage.removeItem(LS); } catch (e) {}
    try { setPort(await getJSON('portfolio.json', 6000), false); setStatus('Volviste a la cartera del repo'); }
    catch (e) { base = { nombre: 'Tu cartera', lotes: [], cerradas: [], mep_manual: 1 }; build(); render(); setStatus('Cartera borrada de este navegador'); }
  };
  $('#btnLoad').onclick = () => {
    try { setPort(JSON.parse($('#paste').value)); $('#dlg').close(); }
    catch (e) { $('#dlgErr').textContent = 'No se pudo leer: ' + e.message; }
  };
  // ---------- nueva operación ----------
  let opT = 'compra';
  const num = v => { v = String(v).trim(); if (!v) return NaN; if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.'); else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, ''); return parseFloat(v); };
  const setT = t => { opT = t; document.querySelectorAll('#opTipo button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t));
    $('#lblMonto').textContent = t === 'compra' ? 'Monto total pagado ARS (con comisiones)' : 'Monto total cobrado ARS (neto de comisiones)'; $('#opPx').closest('label').hidden = t === 'venta'; };
  $('#opTipo').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setT(b.dataset.t); });
  $('#btnOp').onclick = () => {
    $('#opForm').reset(); setT('compra'); $('#opErr').textContent = '';
    $('#opFecha').value = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    $('#opMep').value = mepHoy ? fN(Math.round(mepHoy * 100) / 100) : '';
    $('#dlgOp').showModal();
  };
  $('#opTicker').addEventListener('change', () => { const l = port.lotes.find(x => x.ticker === $('#opTicker').value.toUpperCase()); if (l) { $('#opMercado').value = l.mercado; $('#opBroker').value = l.broker || ''; } });
  $('#opCancel').onclick = () => $('#dlgOp').close();
  $('#opForm').addEventListener('submit', e => {
    e.preventDefault();
    const tk = $('#opTicker').value.trim().toUpperCase(), q = num($('#opCant').value), m = num($('#opMonto').value), mep = num($('#opMep').value), f = $('#opFecha').value;
    if (!tk || !(q > 0) || !(m > 0) || !(mep > 0) || !f) { $('#opErr').textContent = 'Completá ticker, fecha, cantidad, monto y MEP con números válidos.'; return; }
    const id = 'op-' + Date.now().toString(36);
    if (opT === 'venta') {
      const have = port.lotes.filter(l => l.ticker === tk && l.fecha <= f).reduce((s, l) => s + l.cantidad, 0);
      if (q > have + 1e-9) { $('#opErr').textContent = `Solo tenés ${fN(have)} de ${tk} a esa fecha.`; return; }
      ops.push({ id, op: 'venta', ticker: tk, broker: $('#opBroker').value.trim(), fecha: f, cantidad: q, monto_ars: m, mep });
    } else {
      const mk = $('#opMercado').value, pxm = num($('#opPx').value);
      ops.push({ id, op: 'compra', ticker: tk, mercado: mk, broker: $('#opBroker').value.trim() || 'Broker', tipo: mk === 'cedear' ? 'CEDEAR' : mk === 'stock' ? 'Acción AR' : 'ON USD',
        fecha: f, cantidad: q, costo_ars: m, mep_compra: mep, precio_manual: pxm > 0 ? pxm : (mk === 'corp' ? m / q * 100 : m / q) });
    }
    saveOps(); build(); render(); refresh(); $('#dlgOp').close();
  });
  $('#tops').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; ops = ops.filter(o => o.id !== b.dataset.del); saveOps(); build(); render(); });

  const tip = $('#tip');
  $('#bars').addEventListener('mousemove', e => {
    const r = e.target.closest('.br'); if (!r) { tip.style.display = 'none'; return; }
    const x = calc().G.find(g => g.a === r.dataset.k); if (!x) return;
    tip.innerHTML = `<b>${esc(x.a)}</b><br>USD ${fP(ret(x, 'u'))} · ARS ${fP(ret(x, 'a'))} · real ${fP(ret(x, 'r'))}<br>${fU(x.cu)} → ${fU(x.vu)}`;
    tip.style.display = 'block'; tip.style.left = Math.min(e.clientX + 12, innerWidth - 270) + 'px'; tip.style.top = (e.clientY + 12) + 'px';
  });
  $('#bars').addEventListener('mouseleave', () => tip.style.display = 'none');
  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

  boot();
})();
