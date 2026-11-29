(async () => {
  await exigirLogin();
  let EU = null; try { EU = localStorage.getItem('motoboy'); } catch (e) {}
  let D = { func: [], loja: null, fila: [], minha: null, pedidos: [], entregas: [] }, ultimaSaida = null;
  const nomeF = id => (D.func.find(f => f.id === id) || {}).nome || '—';
  const pos = () => new Promise(res => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 20000 }); });
  const apito = () => { try { navigator.vibrate && navigator.vibrate([300, 150, 300, 150, 600]); const c = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.35, 0.7].forEach(t => { const o = c.createOscillator(); o.frequency.value = 880; o.connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.2); }); } catch (e) {} };

  async function carregar() {
    const [f, l] = await Promise.all([sb.from('funcionarios').select(FUNC_COLS).eq('papel', 'motoboy').eq('ativo', true).order('nome'), sb.from('loja').select('*').eq('id', 1).single()]);
    D.func = f.data || []; D.loja = l.data;
    if (!EU) { $('#mb').innerHTML = '<option value="">— escolher —</option>' + D.func.map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join(''); $('#entrar').hidden = false; $('#app').hidden = true; return; }
    $('#entrar').hidden = true; $('#app').hidden = false; $('#nome').textContent = nomeF(EU);
    const [fi, s] = await Promise.all([sb.from('fila_motoboys').select('*').order('chegou_em'), sb.from('saidas').select('*').eq('motoboy_id', EU).in('status', ['pronta', 'em_rota']).order('ts_atribuida', { ascending: false }).limit(1)]);
    D.fila = fi.data || []; D.minha = (s.data || [])[0] || null;
    if (D.minha) {
      D.pedidos = (await sb.from('pedidos').select('id,num,rua,numero,bairro,lat,lng,pizzas,referencia,telefone,pagamento,pago,total').in('id', D.minha.pedidos)).data || [];
      D.entregas = (await sb.from('entregas').select('pedido_id').eq('saida_id', D.minha.id)).data || [];
      if (ultimaSaida !== D.minha.id && D.minha.status === 'pronta') apito();
      ultimaSaida = D.minha.id;
    }
    render();
  }
  function rotaUrl(ps) {
    const end = p => p.lat && p.lng ? `${p.lat},${p.lng}` : `${p.rua}${p.numero ? ' ' + p.numero : ''}, ${p.bairro || ''}, Praia Grande - SP`;
    const pend = ps.filter(p => !D.entregas.some(e => e.pedido_id === p.id)); if (!pend.length) return null;
    const dest = pend[pend.length - 1], way = pend.slice(0, -1);
    return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(end(dest)) + (way.length ? '&waypoints=' + encodeURIComponent(way.map(end).join('|')) : '');
  }
  const brl = n => 'R$ ' + Number(n).toFixed(2).replace('.', ',');
  const pagHtml = p => p.pago ? `<div class="pag ok">✅ JÁ PAGO${p.pagamento ? ' · ' + esc(p.pagamento.replace(/\s*·\s*JÁ PAGO/, '')) : ''}</div>` : `<div class="pag cobrar">💰 COBRAR${p.total ? ' ' + brl(p.total) : ''}${p.pagamento ? ' · ' + esc(p.pagamento) : ''}</div>`;
  const telHtml = p => { const d = String(p.telefone || '').replace(/\D/g, ''); if (d.length < 8) return ''; const br = d.length <= 11 ? '55' + d : d; return `<div class="row"><a href="tel:+${br}"><button class="azul">📞 Ligar</button></a><a href="https://wa.me/${br}" target="_blank" rel="noopener"><button class="ok">WhatsApp</button></a><span class="mut">${esc(p.telefone)}</span></div>`; };
  function render() {
    $('#rel').textContent = hm(Date.now());
    const naFila = D.fila.findIndex(f => f.motoboy_id === EU);
    if (D.minha && D.minha.status === 'pronta') $('#estado').innerHTML = `<div class="big">Sua vez!</div><p>Pegue a saída no balcão.</p><button class="ok grande" id="peguei">Peguei, estou saindo</button>`;
    else if (D.minha && D.minha.status === 'em_rota') { const url = rotaUrl(D.pedidos); const todas = D.pedidos.every(p => D.entregas.some(e => e.pedido_id === p.id)); $('#estado').innerHTML = todas ? `<div class="big">Tudo entregue</div><p>Quando chegar na pizzaria, toque abaixo.</p><button class="pri grande" id="cheguei">Cheguei na pizzaria</button>` : `<div class="big">Em rota</div>${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener"><button class="azul grande">Abrir rota no Google Maps</button></a></p>` : ''}`; }
    else if (naFila >= 0) $('#estado').innerHTML = `<p>Você é o</p><div class="big">${naFila + 1}º da fila</div><p class="mut">Chegou às ${hm(D.fila[naFila].chegou_em)}. O celular apita quando for sua vez.</p><button id="sairFila">Sair da fila</button>`;
    else $('#estado').innerHTML = `<p>Você não está na fila.</p><button class="pri grande" id="cheguei">Cheguei na pizzaria</button><p class="erro" id="gps"></p>`;
    $('#saida').innerHTML = D.minha ? D.pedidos.map(p => { const feita = D.entregas.some(e => e.pedido_id === p.id); return `<div class="card"><div class="h"><span>Pedido #${esc(p.num)}</span>${feita ? '<span class="tag st-pronta">entregue</span>' : ''}</div><div class="itens">${esc(p.rua)}${p.numero ? ', ' + esc(p.numero) : ''}</div><div class="mut">${esc(p.bairro || '')} · ${p.pizzas || 0} pizza(s)</div>${p.referencia ? `<div class="ref">📍 ${esc(p.referencia)}</div>` : ''}${pagHtml(p)}${telHtml(p)}${D.minha.status === 'em_rota' && !feita ? `<button class="ok grande" data-entregue="${esc(p.id)}">Entreguei</button>` : ''}</div>`; }).join('') : '';
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.id === 'ok') {
      const id = $('#mb').value, pin = $('#pin').value; if (!id) return;
      b.disabled = true; const { data, error } = await sb.rpc('conferir_pin', { p_id: id, p_pin: pin }); b.disabled = false;
      if (error || !data) { $('#er').textContent = 'PIN não confere.'; return; }
      EU = id; try { localStorage.setItem('motoboy', id); } catch (err) {} return carregar();
    }
    if (b.id === 'sair') { EU = null; try { localStorage.removeItem('motoboy'); } catch (err) {} return carregar(); }
    b.disabled = true;
    if (b.id === 'cheguei') {
      const p = await pos(); const L = D.loja;
      if (L && L.lat && p) { const d = distanciaM(p.lat, p.lng, L.lat, L.lng); if (d > (L.raio_chegada_m || 150)) { b.disabled = false; const g = $('#gps'); if (g) g.textContent = `Você está a ${Math.round(d)} m da pizzaria. Chegue mais perto.`; else alert(`Você está a ${Math.round(d)} m da pizzaria.`); return; } }
      if (L && L.lat && !p) { b.disabled = false; alert('Ative a localização do celular para entrar na fila.'); return; }
      if (D.minha && D.minha.status === 'em_rota') await sb.from('saidas').update({ status: 'concluida', ts_voltou: new Date().toISOString() }).eq('id', D.minha.id);
      await sb.from('fila_motoboys').upsert({ motoboy_id: EU, chegou_em: new Date().toISOString(), lat: p && p.lat, lng: p && p.lng });
    } else if (b.id === 'sairFila') await sb.from('fila_motoboys').delete().eq('motoboy_id', EU);
    else if (b.id === 'peguei') await sb.from('saidas').update({ status: 'em_rota', ts_saiu: new Date().toISOString() }).eq('id', D.minha.id).eq('status', 'pronta');
    else if (b.dataset.entregue) { const p = await pos(); await sb.from('entregas').upsert({ saida_id: D.minha.id, pedido_id: b.dataset.entregue, lat: p && p.lat, lng: p && p.lng, ts_entregue: new Date().toISOString() }, { onConflict: 'saida_id,pedido_id' }); }
    carregar();
  });
  aoVivo('motoboy', ['saidas', 'fila_motoboys', 'entregas'], carregar);
  carregar();
})();
