(async () => {
  await exigirLogin();
  let EST = null; try { EST = +localStorage.getItem('esteira') || null; } catch (e) {}
  let D = { esteiras: [], func: [], turno: null, saidas: [], pedidos: [] };
  const nomeF = id => (D.func.find(f => f.id === id) || {}).nome || '—';
  const mostra = id => ['escolha', 'troca', 'painel'].forEach(x => $('#' + x).hidden = x !== id);

  async function carregar() {
    const [e, f] = await Promise.all([sb.from('esteiras').select('*').order('id'), sb.from('funcionarios').select(FUNC_COLS).eq('ativo', true).order('nome')]);
    D.esteiras = e.data || []; D.func = f.data || [];
    if (!EST) { $('#ests').innerHTML = D.esteiras.map(x => `<button class="grande" data-est="${x.id}">${esc(x.nome)}${x.ativa ? '' : ' (desligada)'}</button>`).join(''); mostra('escolha'); return; }
    const est = D.esteiras.find(x => x.id === EST); $('#titulo').textContent = est ? est.nome : 'Esteira ' + EST;
    const [t, s] = await Promise.all([
      sb.from('turnos').select('*').eq('esteira_id', EST).is('fim', null).order('inicio', { ascending: false }).limit(1),
      sb.from('saidas').select('*').eq('esteira_id', EST).in('status', ['fila', 'montando', 'forno']).order('ordem')
    ]);
    D.turno = (t.data || [])[0] || null; D.saidas = s.data || [];
    const ids = [...new Set(D.saidas.flatMap(x => x.pedidos))];
    D.pedidos = ids.length ? ((await sb.from('pedidos').select('id,num,itens,pizzas,criado').in('id', ids)).data || []) : [];
    $('#equipe').innerHTML = D.turno ? `<span>Pizzaiolo: <b>${esc(nomeF(D.turno.pizzaiolo_id))}</b></span><span>Forneiro: <b>${esc(nomeF(D.turno.forneiro_id))}</b></span>` : '<span><b>Sem equipe cadastrada</b></span>';
    if (!D.turno) { abrirTroca(); return; }
    if ($('#troca').hidden || !$('#painel').hidden) { mostra('painel'); render(); }
  }
  function abrirTroca() {
    const op = papel => '<option value="">— escolher —</option>' + D.func.filter(f => f.papel === papel).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('');
    $('#sp').innerHTML = op('pizzaiolo'); $('#sf').innerHTML = op('forneiro');
    if (D.turno) { $('#sp').value = D.turno.pizzaiolo_id || ''; $('#sf').value = D.turno.forneiro_id || ''; }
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
  function render() {
    $('#rel').textContent = hm(Date.now());
    const pd = id => D.pedidos.find(p => p.id === id) || {};
    $('#lista').innerHTML = D.saidas.map((s, i) => {
      const acao = s.status === 'fila' ? `<button class="grande pri" data-st="montando" data-id="${s.id}">Começar a montar</button>` : s.status === 'montando' ? `<button class="grande laranja" data-st="forno" data-id="${s.id}">Foi pro forno</button>` : `<button class="grande ok" data-st="pronta" data-id="${s.id}">Saiu do forno · pronta</button>`;
      const tempo = s.status === 'fila' ? 'aguardando há ' + minDesde(s.criada) + ' min' : s.status === 'montando' ? 'montando há ' + minDesde(s.ts_montando) + ' min' : 'no forno há ' + minDesde(s.ts_forno) + ' min';
      return `<div class="card s-${s.status}${i === 0 ? ' atual' : ''}"><div class="h"><span>${i + 1}ª saída · ${s.pedidos.length} pedido${s.pedidos.length > 1 ? 's' : ''}</span><span class="tag st-${s.status}">${esc(tempo)}</span></div>${s.pedidos.map(id => { const p = pd(id); return `<div class="ped"><div class="l1"><span>Pedido #${esc(p.num || '?')}</span><span class="mut">${hm(p.criado)}</span></div><div class="itens">${itensHtml(p.itens) || 'itens não lidos'}</div></div>`; }).join('')}${acao}</div>`;
    }).join('') || '<div class="vazio" style="font-size:22px">Nenhuma saída para esta esteira agora.</div>';
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.est) { EST = +b.dataset.est; try { localStorage.setItem('esteira', EST); } catch (err) {} return carregar(); }
    if (b.id === 'outra') { EST = null; try { localStorage.removeItem('esteira'); } catch (err) {} return carregar(); }
    if (b.id === 'trocar') return abrirTroca();
    if (b.id === 'cancelaTroca') { if (D.turno) { mostra('painel'); render(); } return; }
    if (b.id === 'salvar') {
      const pz = $('#sp').value || null, fo = $('#sf').value || null; if (!pz || !fo) { alert('Escolha o pizzaiolo e o forneiro.'); return; }
      b.disabled = true; const agora = new Date().toISOString();
      await sb.from('turnos').update({ fim: agora }).eq('esteira_id', EST).is('fim', null);
      await sb.from('turnos').insert({ esteira_id: EST, pizzaiolo_id: pz, forneiro_id: fo });
      b.disabled = false; mostra('painel'); return carregar();
    }
    if (b.dataset.st) {
      b.disabled = true; const agora = new Date().toISOString(); const st = b.dataset.st; const prev = { montando: 'fila', forno: 'montando', pronta: 'forno' }[st];
      const up = { status: st };
      if (st === 'montando') { up.ts_montando = agora; up.pizzaiolo_id = D.turno && D.turno.pizzaiolo_id; }
      if (st === 'forno') { up.ts_forno = agora; up.forneiro_id = D.turno && D.turno.forneiro_id; }
      if (st === 'pronta') up.ts_pronta = agora;
      await sb.from('saidas').update(up).eq('id', b.dataset.id).eq('status', prev);
      return carregar();
    }
  });
  aoVivo('cozinha', ['saidas', 'turnos', 'esteiras', 'funcionarios'], carregar);
  setInterval(() => { if (!$('#painel').hidden) render(); }, 30000);
  carregar();
})();
