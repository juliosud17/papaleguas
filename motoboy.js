// Tela do motoboy: entra só com nome + PIN (sem a conta da pizzaria).
// Tudo passa pelas funções mb_* do banco, que só deixam mexer na própria fila e na própria saída.
(async () => {
  let TK = null; try { TK = localStorage.getItem('mb_token'); } catch (e) {}
  let E = null, ultimaSaida = null, timer = null;
  const brl = n => 'R$ ' + Number(n).toFixed(2).replace('.', ',');
  const pos = () => new Promise(res => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 20000 }); });
  const apito = () => { try { navigator.vibrate && navigator.vibrate([300, 150, 300, 150, 600]); const c = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.35, 0.7].forEach(t => { const o = c.createOscillator(); o.frequency.value = 880; o.connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.2); }); } catch (e) {} };
  const guardar = t => { TK = t; try { t ? localStorage.setItem('mb_token', t) : localStorage.removeItem('mb_token'); } catch (e) {} };

  async function telaEntrar(msg) {
    guardar(null); $('#app').hidden = true; $('#entrar').hidden = false; $('#nome').textContent = 'Motoboy';
    const { data } = await sb.rpc('mb_lista');
    $('#mb').innerHTML = '<option value="">— escolher —</option>' + (data || []).map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join('');
    $('#er').textContent = msg || '';
  }

  async function carregar() {
    if (!TK) return telaEntrar();
    const { data, error } = await sb.rpc('mb_estado', { p_token: TK });
    if (error) { if (/sessao_expirada/.test(error.message)) return telaEntrar('Entre de novo.'); $('#er2').textContent = 'Sem conexão. Tentando de novo…'; return; }
    $('#er2').textContent = '';
    E = data; $('#entrar').hidden = true; $('#app').hidden = false; $('#nome').textContent = E.nome;
    if (E.saida && E.saida.status === 'pronta' && ultimaSaida !== E.saida.id) apito();
    ultimaSaida = E.saida ? E.saida.id : null;
    render();
  }

  function rotaUrl(ps) {
    const end = p => p.lat && p.lng ? `${p.lat},${p.lng}` : `${p.rua}${p.numero ? ' ' + p.numero : ''}, ${p.bairro || ''}, Praia Grande - SP`;
    const pend = ps.filter(p => !p.entregue); if (!pend.length) return null;
    const dest = pend[pend.length - 1], way = pend.slice(0, -1);
    return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(end(dest)) + (way.length ? '&waypoints=' + encodeURIComponent(way.map(end).join('|')) : '');
  }
  const pagHtml = p => p.pago ? `<div class="pag ok">✅ JÁ PAGO${p.pagamento ? ' · ' + esc(String(p.pagamento).replace(/\s*·\s*JÁ PAGO/, '')) : ''}</div>` : `<div class="pag cobrar">💰 COBRAR${p.total ? ' ' + brl(p.total) : ''}${p.pagamento ? ' · ' + esc(p.pagamento) : ''}</div>`;
  const telHtml = p => { const d = String(p.telefone || '').replace(/\D/g, ''); if (d.length < 8) return ''; const br = d.length <= 11 ? '55' + d : d; return `<div class="row"><a href="tel:+${br}"><button class="azul">📞 Ligar</button></a><a href="https://wa.me/${br}" target="_blank" rel="noopener"><button class="ok">WhatsApp</button></a><span class="mut">${esc(p.telefone)}</span></div>`; };

  function render() {
    $('#rel').textContent = hm(Date.now());
    const s = E.saida, ps = E.pedidos || [];
    if (s && s.status === 'pronta') $('#estado').innerHTML = `<div class="big">Sua vez!</div><p>Pegue a saída no balcão.</p><button class="ok grande" id="peguei">Peguei, estou saindo</button>`;
    else if (s && s.status === 'em_rota') { const url = rotaUrl(ps); const todas = ps.length && ps.every(p => p.entregue); $('#estado').innerHTML = todas ? `<div class="big">Tudo entregue</div><p>Quando chegar na pizzaria, toque abaixo.</p><button class="pri grande" id="cheguei">Cheguei na pizzaria</button><p class="erro" id="gps"></p>` : `<div class="big">Em rota</div>${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener"><button class="azul grande">Abrir rota no Google Maps</button></a></p>` : ''}`; }
    else if (E.fila) $('#estado').innerHTML = `<p>Você é o</p><div class="big">${E.fila}º da fila</div><p class="mut">Chegou às ${hm(E.chegou_em)}. O celular apita quando for sua vez — deixe esta tela aberta.</p><button id="sairFila">Sair da fila</button>`;
    else $('#estado').innerHTML = `<p>Você não está na fila.</p><button class="pri grande" id="cheguei">Cheguei na pizzaria</button><p class="erro" id="gps"></p>`;
    $('#saida').innerHTML = s ? ps.map(p => `<div class="card"><div class="h"><span>Pedido #${esc(p.num)}</span>${p.entregue ? '<span class="tag st-pronta">entregue</span>' : ''}</div><div class="itens">${esc(p.rua)}${p.numero ? ', ' + esc(p.numero) : ''}</div><div class="mut">${esc(p.bairro || '')} · ${p.pizzas || 0} pizza(s)</div>${p.referencia ? `<div class="ref">📍 ${esc(p.referencia)}</div>` : ''}${pagHtml(p)}${telHtml(p)}${s.status === 'em_rota' && !p.entregue ? `<button class="ok grande" data-entregue="${esc(p.id)}">Entreguei</button>` : ''}</div>`).join('') : '';
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.id === 'ok') {
      const id = $('#mb').value, pin = $('#pin').value; if (!id) { $('#er').textContent = 'Escolha seu nome.'; return; }
      b.disabled = true; const { data, error } = await sb.rpc('mb_entrar', { p_id: id, p_pin: pin }); b.disabled = false;
      if (error || !data) { $('#er').textContent = 'Sem conexão. Tente de novo.'; return; }
      if (data.erro) { $('#er').textContent = data.erro; return; }
      $('#pin').value = ''; guardar(data.token); return carregar();
    }
    if (b.id === 'sair') { if (TK) await sb.rpc('mb_sair', { p_token: TK }); return telaEntrar(); }
    b.disabled = true;
    try {
      if (b.id === 'cheguei') {
        const p = await pos();
        const { data, error } = await sb.rpc('mb_cheguei', { p_token: TK, p_lat: p && p.lat, p_lng: p && p.lng });
        if (error || (data && data.erro)) { b.disabled = false; const g = $('#gps'); const t = error ? 'Sem conexão. Tente de novo.' : data.erro; if (g) g.textContent = t; else alert(t); return; }
      } else if (b.id === 'sairFila') await sb.rpc('mb_sair_fila', { p_token: TK });
      else if (b.id === 'peguei') await sb.rpc('mb_peguei', { p_token: TK });
      else if (b.dataset.entregue) { const p = await pos(); await sb.rpc('mb_entreguei', { p_token: TK, p_pedido: b.dataset.entregue, p_lat: p && p.lat, p_lng: p && p.lng }); }
    } catch (err) {}
    carregar();
  });
  // Atualiza sozinho a cada 8 segundos (e quando a tela volta a aparecer).
  timer = setInterval(() => { if (TK && !document.hidden) carregar(); }, 8000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && TK) carregar(); });
  carregar();
})();
