// Mapa ao vivo dos pedidos da noite, com a cor de cada etapa.
(async () => {
  await exigirLogin();
  const ETAPAS = [
    ['analise', 'Em análise no Anota', '#9b8afb'],
    ['separar', 'Aguardando separar', '#8b5cf6'],
    ['fila', 'Na fila da esteira', '#64748b'],
    ['montando', 'Montando', '#c27c0e'],
    ['forno', 'No forno', '#e0561b'],
    ['semboy', 'Pronta · aguardando motoboy', '#d92d20'],
    ['comboy', 'Pronta · com motoboy, saindo', '#0f9f8f'],
    ['rota', 'Na rua', '#2463c9'],
    ['entregue', 'Entregue', '#a8a29e']
  ];
  const COR = Object.fromEntries(ETAPAS.map(e => [e[0], e[2]])), NOME = Object.fromEntries(ETAPAS.map(e => [e[0], e[1]]));
  let VER = { analise: true, separar: true, fila: true, montando: true, forno: true, semboy: true, comboy: true, rota: true, entregue: false };
  try { VER = { ...VER, ...JSON.parse(localStorage.getItem('mapa_ver') || '{}') }; } catch (e) {}
  const map = L.map('mapa', { zoomControl: true }).setView([-24.02, -46.47], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map);
  const camada = L.layerGroup().addTo(map), linhas = L.layerGroup().addTo(map);
  let lojaMk = null, enquadrou = false;
  const pino = (cor, txt) => L.divIcon({ className: 'pin', iconSize: [30, 40], iconAnchor: [15, 38], popupAnchor: [0, -34],
    html: `<svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 39C15 39 28 24 28 14A13 13 0 0 0 2 14C2 24 15 39 15 39Z" fill="${cor}" stroke="#fff" stroke-width="2"/></svg><span>${esc(txt || '')}</span>` });
  const nomeF = (F, id) => (F.find(f => f.id === id) || {}).nome || '—';
  const inicial = n => String(n || '').trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();

  async function carregar() {
    const desde = new Date(Date.now() - 16 * 3600e3).toISOString();
    const [p, s, en, f, lj] = await Promise.all([
      sb.from('pedidos').select('id,num,criado,status_anota,modo,rua,numero,bairro,lat,lng,geo_origem,referencia,prazo_max').gte('criado', desde),
      sb.from('saidas').select('*').gte('criada', desde).neq('status', 'cancelada'),
      sb.from('entregas').select('saida_id,pedido_id,ts_entregue').gte('ts_entregue', desde),
      sb.from('funcionarios').select(FUNC_COLS),
      sb.from('loja').select('lat,lng').eq('id', 1).single()
    ]);
    if (p.error) { $('#resumo').textContent = 'Erro: ' + p.error.message; return; }
    const S = s.data || [], E = new Set((en.data || []).map(x => x.pedido_id)), F = f.data || [], L0 = lj.data || {};
    const saidaDe = new Map(); for (const x of S) for (const id of x.pedidos) if (!(x.devolvidos || []).includes(id)) saidaDe.set(id, x);
    const lista = (p.data || []).filter(x => x.modo !== 'take').map(x => {
      const sd = saidaDe.get(x.id); let et;
      if (E.has(x.id) || (sd && sd.status === 'concluida')) et = 'entregue';
      else if (sd) et = sd.status === 'em_rota' ? 'rota' : sd.status === 'pronta' ? (sd.motoboy_id ? 'comboy' : 'semboy') : sd.status;
      else if (x.status_anota === 0) et = 'analise';
      else if (x.status_anota === 1 || x.status_anota === 2) et = 'separar';
      else et = 'entregue';
      const prazo = new Date(x.criado).getTime() + (x.prazo_max || 59) * 60000;
      return { ...x, et, sd, boy: sd && sd.motoboy_id ? nomeF(F, sd.motoboy_id) : '', resta: Math.round((prazo - Date.now()) / 60000) };
    });
    // Legenda com contagem
    const cont = {}; for (const x of lista) cont[x.et] = (cont[x.et] || 0) + 1;
    $('#leg').innerHTML = ETAPAS.map(([k, n, c]) => `<label><input type="checkbox" data-k="${k}"${VER[k] ? ' checked' : ''}><span class="bola" style="background:${c}"></span>${n}<span class="n">${cont[k] || 0}</span></label>`).join('');
    const ativos = lista.filter(x => x.et !== 'entregue').length;
    $('#resumo').innerHTML = `<span><b>${ativos}</b> em andamento</span><span><b>${cont.rota || 0}</b> na rua</span><span><b>${cont.semboy || 0}</b> esperando motoboy</span>`;
    // Pinos
    camada.clearLayers(); linhas.clearLayers();
    const pts = [];
    for (const x of lista) {
      if (!VER[x.et] || x.lat == null || x.lng == null) continue;
      const atraso = x.et !== 'entregue' && x.resta < 0;
      const mk = L.marker([x.lat, x.lng], { icon: pino(COR[x.et], x.et === 'rota' || x.et === 'comboy' ? inicial(x.boy) : ''), zIndexOffset: x.et === 'entregue' ? -500 : 0 });
      mk.bindPopup(`<b>#${esc(x.num)}</b> · ${esc(NOME[x.et])}${x.boy ? ' · <b>' + esc(x.boy) + '</b>' : ''}<br>${esc(x.rua || '')}${x.numero ? ', ' + esc(x.numero) : ''} — ${esc(x.bairro || '')}${x.referencia ? '<br><span style="color:#6b4a06">' + esc(x.referencia) + '</span>' : ''}<br><span style="color:${atraso ? '#d92d20' : '#6b7280'}">${x.et === 'entregue' ? 'entregue' : atraso ? 'atrasado ' + (-x.resta) + ' min' : 'faltam ' + x.resta + ' min do prazo'}</span>${x.geo_origem === 'memoria' ? '<br><small>📍 local aprendido nas entregas</small>' : ''}`);
      mk.addTo(camada); pts.push([x.lat, x.lng]);
    }
    // Linha ligando os pedidos de cada motoboy na rua (saindo da pizzaria)
    if (VER.rota) for (const sd of S.filter(x => x.status === 'em_rota')) {
      const ps = sd.pedidos.map(id => lista.find(x => x.id === id)).filter(x => x && x.lat != null && x.et === 'rota');
      const caminho = [...(L0.lat ? [[L0.lat, L0.lng]] : []), ...ps.map(x => [x.lat, x.lng])];
      if (caminho.length > 1) L.polyline(caminho, { color: COR.rota, weight: 3, opacity: .6, dashArray: '6 6' }).addTo(linhas);
    }
    if (L0.lat) { if (!lojaMk) lojaMk = L.marker([L0.lat, L0.lng], { icon: L.divIcon({ className: 'pin', iconSize: [34, 34], iconAnchor: [17, 17], html: '<div style="font-size:26px;line-height:34px;text-align:center">🍕</div>' }), zIndexOffset: 1000 }).bindPopup('<b>Papaleguas</b>').addTo(map); pts.push([L0.lat, L0.lng]); }
    if (!enquadrou && pts.length) { map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 }); enquadrou = true; }
    // Painel: motoboys na rua e pedidos sem local
    const porBoy = {}; for (const x of lista.filter(x => x.et === 'rota' || x.et === 'comboy')) (porBoy[x.boy] = porBoy[x.boy] || []).push(x);
    $('#boys').innerHTML = Object.entries(porBoy).map(([b, xs]) => `<div style="--c:${COR[xs[0].et]}"><b>${esc(b)}</b> · ${xs.map(x => '#' + esc(x.num)).join(' + ')} <span class="mut">${xs[0].et === 'comboy' ? 'saindo' : 'na rua'}</span></div>`).join('') || '<div style="--c:#ddd" class="mut">Ninguém na rua.</div>';
    const sem = lista.filter(x => VER[x.et] && x.et !== 'entregue' && (x.lat == null || x.lng == null));
    $('#semloc').innerHTML = sem.map(x => `<div style="--c:${COR[x.et]}">#${esc(x.num)} · ${esc(x.rua || '?')}${x.numero ? ', ' + esc(x.numero) : ''} <span class="mut">· ${esc(NOME[x.et])}${x.boy ? ' · ' + esc(x.boy) : ''}</span></div>`).join('') || '<div style="--c:#ddd" class="mut">Todos no mapa.</div>';
    $('#rel').textContent = hm(Date.now());
  }
  document.addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.k; if (!k) return; VER[k] = e.target.checked; try { localStorage.setItem('mapa_ver', JSON.stringify(VER)); } catch (err) {} carregar(); });
  aoVivo('mapa', ['pedidos', 'saidas', 'entregas', 'loja'], carregar);
  setInterval(carregar, 60000);
  carregar();
})();
