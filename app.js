/* Mi cartera — web app estática (GitHub Pages). Precios en vivo: data912 + dolarapi. */
(() => {
  const LS = 'cartera.v1';
  const SRC = {
    cedear: 'https://data912.com/live/arg_cedears',
    stock: 'https://data912.com/live/arg_stocks',
    corp: 'https://data912.com/live/arg_corp',
    bonds: 'https://data912.com/live/arg_bonds',
    mep: 'https://dolarapi.com/v1/dolares/bolsa'
  };
  const REFRESH_MS = 60000;
  const $ = s => document.querySelector(s);

  let port = null, live = {}, mepHoy = null, mepSrc = '', mode = 'u', lastOk = null;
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
    port = validate(p);
    if (save) try { localStorage.setItem(LS, JSON.stringify(port)); } catch (e) {}
    render(); refresh();
  }
  async function boot() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) {}
    if (saved) { try { setPort(saved, false); return; } catch (e) {} }
    try { const p = await getJSON('portfolio.json', 6000); setPort(p, false); return; } catch (e) {}
    port = { nombre: 'Tu cartera', lotes: [], cerradas: [], mep_manual: 1 };
    render(); setStatus('Sin cartera cargada');
    $('#dlg').showModal();
  }

  // ---------- eventos ----------
  $('.seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; document.querySelectorAll('.seg button').forEach(x => x.setAttribute('aria-pressed', x === b)); render(); });
  $('#tb tbody').addEventListener('click', e => { const r = e.target.closest('tr[data-g]'); if (!r) return; const k = r.dataset.g; open.has(k) ? open.delete(k) : open.add(k); render(); });
  $('#btnRefresh').onclick = refresh;
  $('#btnImport').onclick = () => { $('#dlgErr').textContent = ''; $('#dlg').showModal(); };
  $('#btnExport').onclick = () => {
    if (!port || !port.lotes.length) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(port, null, 1)], { type: 'application/json' }));
    a.download = 'mi-cartera.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#file').onchange = async e => { const f = e.target.files[0]; if (f) $('#paste').value = await f.text(); };
  $('#btnExample').onclick = async () => { try { $('#paste').value = JSON.stringify(await getJSON('portfolio.example.json'), null, 1); } catch (e) { $('#dlgErr').textContent = 'No se pudo cargar el ejemplo.'; } };
  $('#btnClear').onclick = () => { try { localStorage.removeItem(LS); } catch (e) {} port = { nombre: 'Tu cartera', lotes: [], cerradas: [], mep_manual: 1 }; live = {}; render(); setStatus('Cartera borrada de este navegador'); };
  $('#btnLoad').onclick = () => {
    try { setPort(JSON.parse($('#paste').value)); $('#dlg').close(); }
    catch (e) { $('#dlgErr').textContent = 'No se pudo leer: ' + e.message; }
  };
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
