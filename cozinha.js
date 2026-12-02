(async () => {
  await exigirLogin();
  // Este aparelho mostra 1 esteira, ou as 2 pistas de um forno com a tela dividida ao meio.
  let ESTS = []; try { ESTS = JSON.parse(localStorage.getItem('esteiras') || '[]'); if (!ESTS.length && localStorage.getItem('esteira')) ESTS = [+localStorage.getItem('esteira')]; } catch (e) {}
  let D = { esteiras: [], func: [], turnos: {}, saidas: [], pedidos: [] }, TROCA = null;
  const nomeF = id => (D.func.find(f => f.id === id) || {}).nome || '—';
  const mostra = id => ['escolha', 'troca', 'painel'].forEach(x => $('#' + x).hidden = x !== id);
  const forno = nome => String(nome || '').split('·')[0].trim();
  const guardar = () => { try { localStorage.setItem('esteiras', JSON.stringify(ESTS)); localStorage.removeItem('esteira'); } catch (e) {} };

  async function carregar() {
    const [e, f] = await Promise.all([sb.from('esteiras').select('*').order('id'), sb.from('funcionarios').select(FUNC_COLS).eq('ativo', true).order('nome')]);
    D.esteiras = e.data || []; D.func = f.data || [];
    ESTS = ESTS.filter(id => D.esteiras.some(x => x.id === id));
    if (!ESTS.length) { telaEscolha(); return; }
    const [t, s] = await Promise.all([
      sb.from('turnos').select('*').in('esteira_id', ESTS).is('fim', null).order('inicio', { ascending: false }),
      sb.from('saidas').select('*').in('esteira_id', ESTS).in('status', ['fila', 'montando', 'forno']).order('ordem')
    ]);
    D.turnos = {}; for (const x of (t.data || [])) if (!D.turnos[x.esteira_id]) D.turnos[x.esteira_id] = x;
    D.saidas = s.data || [];
    const ids = [...new Set(D.saidas.flatMap(x => x.pedidos))];
    D.pedidos = ids.length ? ((await sb.from('pedidos').select('id,num,itens,pizzas,criado').in('id', ids)).data || []) : [];
    const nomeEst = id => (D.esteiras.find(x => x.id === id) || {}).nome || 'Esteira ' + id;
    $('#titulo').textContent = ESTS.length > 1 ? forno(nomeEst(ESTS[0])) : nomeEst(ESTS[0]);
    document.body.classList.toggle('dividida', ESTS.length > 1);
    const falta = ESTS.find(id => !D.turnos[id]);
    if (falta && TROCA === null) { abrirTroca(falta); return; }
    if ($('#troca').hidden) { mostra('painel'); render(); }
  }

  function telaEscolha() {
    const fornos = {}; for (const x of D.esteiras) (fornos[forno(x.nome)] = fornos[forno(x.nome)] || []).push(x);
    $('#ests').innerHTML = Object.entries(fornos).filter(([, l]) => l.length > 1).map(([nome, l]) => `<button class="grande pri" data-forno="${l.map(x => x.id).join(',')}">${esc(nome)} · tela dividida (${l.map(x => esc(x.nome.split('·')[1] || x.nome).trim()).join(' | ')})</button>`).join('')
      + '<h2>Ou só uma esteira</h2>' + D.esteiras.map(x => `<button class="grande" data-est="${x.id}">${esc(x.nome)}${x.ativa ? '' : ' (desligada)'}</button>`).join('');
    mostra('escolha');
  }
  function abrirTroca(id) {
    TROCA = id; const est = D.esteiras.find(x => x.id === id), t = D.turnos[id];
    const op = papel => '<option value="">— escolher —</option>' + D.func.filter(f => f.papel === papel).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');
    $('#trocaTit').textContent = 'Quem está na ' + (est ? est.nome : 'esteira') + ' agora?';
    $('#sp').innerHTML = op('pizzaiolo'); $('#sf').innerHTML = op('forneiro');
    if (t) { $('#sp').value = t.pizzaiolo_id || ''; $('#sf').value = t.forneiro_id || ''; }
    mostra('troca');
  }
  // Itens organizados: pizza em destaque, sabores/borda embaixo, observação em vermelho, outros itens (bebida, doce) em cinza.
  function itensHtml(lista) {
    const out = []; let topo = '', pizza = false;
    for (let t of (lista || []).map(String)) {
      if (t.startsWith('✎ ')) { out.push(`<div class="it-obs">OBS: ${esc(t.slice(2).replace(/^Pedido:\s*/, ''))}</div>`); continue; }
      if (t.startsWith('↳ ')) {
        t = t.slice(2);
        if (t.replace(/^\d+x\s*/, '').trim().toLowerCase() === topo.toLowerCase()) continue; // repetiu o nome do item
        if (/:$/.test(t)) { out.push(`<div class="it-grupo">${esc(t.slice(0, -1))}</div>`); continue; }
        const nome = t.replace(/^1x\s+/, '');
        out.push(`<div class="it-sub${/borda/i.test(t) ? ' it-borda' : ''}">${esc(nome)}</div>`);
        continue;
      }
      const m = t.match(/^(\d+)x\s+(.*)$/); const q = m ? m[1] : '1'; topo = (m ? m[2] : t).trim();
      pizza = /pizza|sabor|broto|calzone|esfiha/i.test(topo);
      out.push(pizza ? `<div class="it-top"><span class="q">${esc(q)}×</span>${esc(topo)}</div>` : `<div class="it-outro">${esc(q)}× ${esc(topo)}</div>`);
    }
    return out.join('');
  }
  function coluna(id) {
    const est = D.esteiras.find(x => x.id === id) || {}, t = D.turnos[id];
    const pd = x => D.pedidos.find(p => p.id === x) || {};
    const ss = D.saidas.filter(s => s.esteira_id === id);
    const cards = ss.map((s, i) => {
      const acao = s.status === 'fila' ? `<button class="grande pri" data-st="montando" data-id="${s.id}" data-est="${id}">Começar a montar</button>` : s.status === 'montando' ? `<button class="grande laranja" data-st="forno" data-id="${s.id}" data-est="${id}">Foi pro forno</button>` : `<button class="grande ok" data-st="pronta" data-id="${s.id}" data-est="${id}">Saiu do forno · pronta</button>`;
      const tempo = s.status === 'fila' ? 'aguardando há ' + minDesde(s.criada) + ' min' : s.status === 'montando' ? 'montando há ' + minDesde(s.ts_montando) + ' min' : 'no forno há ' + minDesde(s.ts_forno) + ' min';
      return `<div class="card s-${s.status}${i === 0 ? ' atual' : ''}"><div class="h"><span>${i + 1}ª saída · ${s.pedidos.length} pedido${s.pedidos.length > 1 ? 's' : ''}</span><span class="tag st-${s.status}">${esc(tempo)}</span></div>${s.pedidos.map(x => { const p = pd(x); return `<div class="ped"><div class="l1"><span>Pedido #${esc(p.num || '?')}</span><span class="mut">${hm(p.criado)}</span></div><div class="itens">${itensHtml(p.itens) || 'itens não lidos'}</div></div>`; }).join('')}${acao}</div>`;
    }).join('');
    const livre = !ss.some(s => ['fila', 'montando'].includes(s.status));
    const aviso = livre ? '<div class="card s-fila"><div class="h"><span>Pizzaiolo livre</span><span class="tag st-fila">aguardando</span></div><div class="mut">A próxima saída aparece aqui assim que a expedição mandar.</div></div>' : '';
    return `<section class="col-est"><div class="cab-est"><div><b>${esc(est.nome || '')}</b>${est.ativa === false ? ' <span class="tag erro">desligada</span>' : ''}</div><div class="mut">${t ? `Pizzaiolo: <b>${esc(nomeF(t.pizzaiolo_id))}</b> · Forneiro: <b>${esc(nomeF(t.forneiro_id))}</b>` : 'sem equipe'} <button class="mini-b" data-trocar="${id}">Trocar</button></div></div><div class="list">${aviso}${cards}</div></section>`;
  }
  function render() {
    $('#rel').textContent = hm(Date.now());
    $('#equipe').innerHTML = '';
    $('#lista').innerHTML = `<div class="${ESTS.length > 1 ? 'split' : ''}">${ESTS.map(coluna).join('')}</div>`;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.forno) { ESTS = b.dataset.forno.split(',').map(Number); guardar(); TROCA = null; return carregar(); }
    if (b.dataset.est && !b.dataset.st) { ESTS = [+b.dataset.est]; guardar(); TROCA = null; return carregar(); }
    if (b.id === 'outra') { ESTS = []; guardar(); return carregar(); }
    if (b.dataset.trocar) return abrirTroca(+b.dataset.trocar);
    if (b.id === 'cancelaTroca') { TROCA = null; if (ESTS.every(id => D.turnos[id])) { mostra('painel'); render(); } return; }
    if (b.id === 'salvar') {
      const pz = $('#sp').value || null, fo = $('#sf').value || null; if (!pz || !fo) { alert('Escolha o pizzaiolo e o forneiro.'); return; }
      b.disabled = true; const agora = new Date().toISOString(), id = TROCA;
      await sb.from('turnos').update({ fim: agora }).eq('esteira_id', id).is('fim', null);
      await sb.from('turnos').insert({ esteira_id: id, pizzaiolo_id: pz, forneiro_id: fo });
      b.disabled = false; TROCA = null; $('#troca').hidden = true; return carregar();
    }
    if (b.dataset.st) {
      b.disabled = true; const agora = new Date().toISOString(); const st = b.dataset.st; const prev = { montando: 'fila', forno: 'montando', pronta: 'forno' }[st];
      const t = D.turnos[+b.dataset.est]; const up = { status: st };
      if (st === 'montando') { up.ts_montando = agora; up.pizzaiolo_id = t && t.pizzaiolo_id; }
      if (st === 'forno') { up.ts_forno = agora; up.forneiro_id = t && t.forneiro_id; }
      if (st === 'pronta') up.ts_pronta = agora;
      await sb.from('saidas').update(up).eq('id', b.dataset.id).eq('status', prev);
      return carregar();
    }
  });
  aoVivo('cozinha', ['saidas', 'turnos', 'esteiras', 'funcionarios'], carregar);
  setInterval(() => { if (!$('#painel').hidden) render(); }, 30000);
  carregar();
})();
