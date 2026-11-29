(async () => {
  const CH = 'motoboy_token';
  let TOK = null; try { TOK = localStorage.getItem(CH); } catch (e) {}
  const codUrl = new URLSearchParams(location.search).get('c') || '';
  let D = null, ultimaPronta = null, reg = null, inscrito = false;

  const ehIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const temPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(error.message); return data; };
  const pos = () => new Promise(res => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { enableHighAccuracy: true, timeout: 10000, maximumAge: 20000 }); });
  const apito = () => { try { navigator.vibrate && navigator.vibrate([300, 150, 300, 150, 600]); const c = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.35, 0.7].forEach(t => { const o = c.createOscillator(); o.frequency.value = 880; o.connect(c.destination); o.start(c.currentTime + t); o.stop(c.currentTime + t + 0.2); }); } catch (e) {} };
  const b64 = s => { const r = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)); };
  const mostrar = qual => ['cad', 'espera', 'app'].forEach(id => $('#' + id).hidden = id !== qual);

  // ---------- Avisos com a tela apagada (notificação) ----------
  async function sw() {
    if (reg || !('serviceWorker' in navigator)) return reg;
    try { reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; } catch (e) { reg = null; }
    return reg;
  }
  async function inscrever(pedir) {
    if (!temPush || !TOK) return false;
    if (pedir) { const p = await Notification.requestPermission(); if (p !== 'granted') return false; }
    if (Notification.permission !== 'granted') return false;
    const r = await sw(); if (!r) return false;
    let sub = await r.pushManager.getSubscription();
    if (!sub) sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(CONFIG.VAPID_PUBLIC) });
    const j = sub.toJSON();
    await rpc('mb_push', { p_token: TOK, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    inscrito = true; return true;
  }
  function renderAvisos() {
    const el = $('#avisos');
    if (inscrito) { el.innerHTML = '<div class="h"><span>🔔 Avisos ligados</span></div><div class="mut">Pode apagar a tela: o celular avisa quando for sua vez.</div>'; return; }
    if (ehIOS && !instalado) { el.innerHTML = '<div class="h"><span>⚠️ Falta 1 passo para receber aviso</span></div><div>No iPhone, o aviso só chega se o app estiver na tela de início:</div><ol style="margin:0;padding-left:20px"><li>Toque em <b>Compartilhar</b> (quadrado com a seta ⬆️)</li><li>Toque em <b>Adicionar à Tela de Início</b></li><li>Abra pelo ícone <b>Papaleguas</b> e entre com o mesmo telefone e PIN</li></ol>'; return; }
    if (!temPush) { el.innerHTML = '<div class="h"><span>⚠️ Este navegador não manda aviso</span></div><div class="mut">Abra este endereço no Chrome (Android) ou no Safari (iPhone).</div>'; return; }
    if (Notification.permission === 'denied') { el.innerHTML = '<div class="h"><span>⚠️ Avisos bloqueados</span></div><div class="mut">Libere as notificações deste app nas configurações do celular e abra de novo.</div>'; return; }
    el.innerHTML = '<button class="azul grande" id="ativar">🔔 Ativar avisos no celular</button><div class="mut">Assim o celular avisa mesmo com a tela apagada.</div><p class="erro" id="erAv"></p>';
  }

  // ---------- Estado e tela ----------
  async function carregar() {
    $('#rel').textContent = hm(Date.now());
    if (!TOK) { $('#cod').value = $('#cod').value || codUrl; $('#rodape').hidden = true; mostrar('cad'); return; }
    let d; try { d = await rpc('mb_estado', { p_token: TOK }); } catch (e) { return; }
    if (d.erro === 'sem_cadastro') { TOK = null; try { localStorage.removeItem(CH); } catch (e) {} return carregar(); }
    $('#nome').textContent = d.nome || 'Motoboy'; $('#rodape').hidden = false;
    if (d.pendente || !d.ativo) { $('#espera').innerHTML = d.pendente ? '<div class="big" style="font-size:28px">Cadastro enviado</div><p>Aguardando a expedição aprovar. Esta tela atualiza sozinha.</p>' : '<div class="big" style="font-size:28px">Cadastro desativado</div><p>Fale com a expedição.</p>'; mostrar('espera'); return; }
    D = d; mostrar('app');
    if (D.saida && D.saida.status === 'pronta' && ultimaPronta !== D.saida.id) apito();
    ultimaPronta = D.saida && D.saida.status === 'pronta' ? D.saida.id : ultimaPronta;
    renderAvisos(); render();
  }
  const entregue = id => D.entregues.includes(id);
  function rotaUrl() {
    const end = p => p.lat && p.lng ? `${p.lat},${p.lng}` : `${p.rua}${p.numero ? ' ' + p.numero : ''}, ${p.bairro || ''}, Praia Grande - SP`;
    const pend = D.pedidos.filter(p => !entregue(p.id)); if (!pend.length) return null;
    const dest = pend[pend.length - 1], way = pend.slice(0, -1);
    return 'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' + encodeURIComponent(end(dest)) + (way.length ? '&waypoints=' + encodeURIComponent(way.map(end).join('|')) : '');
  }
  function render() {
    const s = D.saida;
    if (s && s.status === 'pronta') $('#estado').innerHTML = `<div class="big">Sua vez!</div><p>Pegue a saída no balcão.</p><button class="ok grande" id="peguei">Peguei, estou saindo</button>`;
    else if (s && s.status === 'em_rota') { const url = rotaUrl(); $('#estado').innerHTML = !url ? `<div class="big">Tudo entregue</div><p>Quando chegar na pizzaria, toque abaixo.</p><button class="pri grande" id="cheguei">Cheguei na pizzaria</button><p class="erro" id="gps"></p>` : `<div class="big">Em rota</div><p><a href="${esc(url)}" target="_blank" rel="noopener"><button class="azul grande">Abrir rota no Google Maps</button></a></p>`; }
    else if (D.fila) $('#estado').innerHTML = `<p>Você é o</p><div class="big">${D.fila.pos}º da fila</div><p class="mut">Chegou às ${hm(D.fila.chegou_em)}. O celular avisa quando for sua vez.</p><button id="sairFila">Sair da fila</button>`;
    else $('#estado').innerHTML = `<p>Você não está na fila.</p><button class="pri grande" id="cheguei">Cheguei na pizzaria</button><p class="erro" id="gps"></p>`;
    $('#saida').innerHTML = s ? D.pedidos.map(p => { const f = entregue(p.id); return `<div class="card"><div class="h"><span>Pedido #${esc(p.num)}</span>${f ? '<span class="tag st-pronta">entregue</span>' : ''}</div><div class="itens">${esc(p.rua)}${p.numero ? ', ' + esc(p.numero) : ''}</div><div class="mut">${esc(p.bairro || '')} · ${p.pizzas || 0} pizza(s)</div>${s.status === 'em_rota' && !f ? `<button class="ok grande" data-entregue="${esc(p.id)}">Entreguei</button>` : ''}</div>`; }).join('') : '';
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    b.disabled = true;
    try {
      if (b.id === 'cadastrar') {
        $('#er').textContent = '';
        const r = await rpc('mb_cadastrar', { p_codigo: $('#cod').value, p_nome: $('#nm').value, p_telefone: $('#tel').value, p_pin: $('#pin').value });
        if (r.erro) { $('#er').textContent = r.erro; return; }
        TOK = r.token; try { localStorage.setItem(CH, TOK); } catch (err) {}
        $('#pin').value = '';
      } else if (b.id === 'ativar') {
        const ok = await inscrever(true).catch(err => { $('#erAv') && ($('#erAv').textContent = 'Não ativou: ' + err.message); return false; });
        if (!ok && $('#erAv') && !$('#erAv').textContent) $('#erAv').textContent = 'Permissão negada. Libere as notificações nas configurações do celular.';
        renderAvisos(); return;
      } else if (b.id === 'cheguei') {
        const p = await pos();
        const r = await rpc('mb_cheguei', { p_token: TOK, p_lat: p && p.lat, p_lng: p && p.lng });
        if (r.erro) { const g = $('#gps'); if (g) g.textContent = r.erro; else alert(r.erro); return; }
      } else if (b.id === 'sairFila') await rpc('mb_sair_fila', { p_token: TOK });
      else if (b.id === 'peguei') await rpc('mb_peguei', { p_token: TOK });
      else if (b.dataset.entregue) { const p = await pos(); await rpc('mb_entreguei', { p_token: TOK, p_pedido: b.dataset.entregue, p_lat: p && p.lat, p_lng: p && p.lng }); }
      else if (b.id === 'trocar') {
        if (!confirm('Desconectar este celular? Para voltar, entre de novo com telefone e PIN.')) return;
        await rpc('mb_sair', { p_token: TOK }).catch(() => {});
        try { const r = await sw(); const s = r && await r.pushManager.getSubscription(); s && await s.unsubscribe(); } catch (err) {}
        TOK = null; inscrito = false; try { localStorage.removeItem(CH); } catch (err) {}
      }
    } catch (err) {
      if (b.id === 'cadastrar') $('#er').textContent = err.message; else alert('Não deu certo: ' + err.message);
    } finally { b.disabled = false; }
    carregar();
  });

  sw();
  await carregar();
  inscrever(false).then(() => D && renderAvisos()).catch(() => {});
  setInterval(() => { if (!document.hidden) carregar(); }, 8000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
})();
