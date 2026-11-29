(async () => {
  await exigirLogin(); await carregarRuas();
  let D = { pedidos: [], saidas: [], esteiras: [], fila: [], func: [], entregas: [] }, SUG = [], ocupado = false;
  try { $('#auto').checked = localStorage.getItem('auto') === '1'; } catch (e) {}
  $('#auto').onchange = () => { try { localStorage.setItem('auto', $('#auto').checked ? '1' : '0'); } catch (e) {} };
  const nomeF = id => (D.func.find(f => f.id === id) || {}).nome || '—';
  const ped = id => D.pedidos.find(p => p.id === id);

  async function carregar() {
    const desde = new Date(Date.now() - 16 * 3600e3).toISOString();
    const [p, s, e, f, fu, en] = await Promise.all([
      sb.from('pedidos').select('*').gte('criado', desde),
      sb.from('saidas').select('*').gte('criada', desde).neq('status', 'cancelada').order('ordem'),
      sb.from('esteiras').select('*').order('id'),
      sb.from('fila_motoboys').select('*').order('chegou_em'),
      sb.from('funcionarios').select(FUNC_COLS),
      sb.from('entregas').select('saida_id,pedido_id,ts_entregue').gte('ts_entregue', desde)
    ]);
    if (p.error || s.error) { $('#aviso').textContent = 'Erro ao ler o banco: ' + (p.error || s.error).message; return; }
    D = { pedidos: (p.data || []).map(prepararPedido), saidas: s.data || [], esteiras: e.data || [], fila: f.data || [], func: fu.data || [], entregas: en.data || [] };
    $('#aviso').textContent = D.pedidos.length ? '' : 'Nenhum pedido chegou ainda. Confira se o Chrome com a extensão e o painel do Anota AI estão abertos.';
    const pend = D.func.filter(f => f.pendente).length;
    if (pend) $('#aviso').innerHTML = esc($('#aviso').textContent) + ` <a href="equipe.html">${pend} motoboy${pend > 1 ? 's' : ''} aguardando aprovação →</a>`;
    render(); if ($('#auto').checked) autoAtribuir();
  }

  const cardPed = p => {
    const tags = [];
    if (!p.ruaRef) tags.push('<span class="tag erro">rua não reconhecida</span>');
    else if (p.bairro && !p.ruaRef.b.some(b => b.toLowerCase() === p.bairro.toLowerCase()) && !nomeSetor(p.setor).toLowerCase().includes(p.bairro.toLowerCase().split(' ')[0])) tags.push(`<span class="tag alerta">cliente digitou ${esc(p.bairro)}</span>`);
    return `<div class="ped"><div class="l1"><span>#${esc(p.num)} · ${hm(p.criado)}</span><span${p.folga <= 5 ? ' class="erro"' : ''}>folga ${p.folga} min</span></div><div>${esc(p.ruaRef ? p.ruaRef.n : p.rua)}${p.numero ? ', ' + esc(p.numero) : ''}</div><div><span class="tag">${esc(nomeSetor(p.setor))}</span>${p.pizzas ? `<span class="tag">${p.pizzas} pizza${p.pizzas > 1 ? 's' : ''}</span>` : ''}${tags.join('')}</div></div>`;
  };

  function render() {
    $('#rel').textContent = hm(Date.now());
    const emSaida = new Set(D.saidas.flatMap(s => s.pedidos));
    const fila = D.pedidos.filter(p => p.modo === 'delivery' && (p.status_anota === 1 || p.status_anota === 2) && !emSaida.has(p.id));
    const { sug, esp } = sugerirSaidas(fila); SUG = sug;
    const coz = D.saidas.filter(s => ['fila', 'montando', 'forno'].includes(s.status));
    const prontas = D.saidas.filter(s => s.status === 'pronta');
    const rota = D.saidas.filter(s => s.status === 'em_rota');
    $('#k-fila').textContent = fila.length; $('#k-coz').textContent = coz.length; $('#k-pr').textContent = prontas.length; $('#k-mb').textContent = D.fila.length; $('#k-rota').textContent = rota.length;
    $('#sug').innerHTML = sug.map((s, i) => `<div class="card${s.urg ? ' urg' : ''}"><div class="h"><span>${s.grupo.length} entrega${s.grupo.length > 1 ? 's' : ''}</span><button class="pri" data-mandar="${i}">Mandar</button></div><div class="mut">${esc(s.motivo)}</div>${s.grupo.map(cardPed).join('')}</div>`).join('') || '<div class="vazio">Nada para sugerir agora.</div>';
    $('#esp').innerHTML = esp.map(p => `<div class="card">${cardPed(p)}<button data-sozinho="${esc(p.id)}">Mandar sozinho</button></div>`).join('') || '<div class="vazio">Ninguém esperando.</div>';
    const ativas = D.esteiras.filter(e => e.ativa);
    $('#est').innerHTML = ativas.map(e => { const ss = coz.filter(s => s.esteira_id === e.id); return `<div class="card"><div class="h"><span>${esc(e.nome)}</span><span class="mut">${ss.length} na fila</span></div>${ss.map(s => `<div class="ped"><div class="l1"><span>${s.pedidos.map(id => '#' + esc((ped(id) || {}).num || '?')).join(' + ')}</span><span class="tag st-${s.status}">${esc(s.status)}</span></div><div class="mut">${s.status === 'fila' ? 'na fila há ' + minDesde(s.criada) + ' min' : s.status === 'montando' ? 'montando há ' + minDesde(s.ts_montando) + ' min · ' + esc(nomeF(s.pizzaiolo_id)) : 'no forno há ' + minDesde(s.ts_forno) + ' min · ' + esc(nomeF(s.forneiro_id))}</div>${s.status === 'fila' ? `<div class="row"><button data-cancelar="${s.id}">Desfazer</button></div>` : ''}</div>`).join('') || '<div class="vazio">Vazia.</div>'}</div>`; }).join('') || '<div class="vazio">Nenhuma esteira ativa. Ative em Equipe.</div>';
    $('#fila').innerHTML = D.fila.map((f, i) => `<div class="card"><div class="h"><span>${i + 1}º · ${esc(nomeF(f.motoboy_id))}</span><span class="mut">chegou ${hm(f.chegou_em)}</span></div></div>`).join('') || '<div class="vazio">Nenhum motoboy na pizzaria.</div>';
    $('#prontas').innerHTML = prontas.map(s => `<div class="card${s.motoboy_id ? '' : ' urg'}"><div class="h"><span>${s.pedidos.map(id => '#' + esc((ped(id) || {}).num || '?')).join(' + ')}</span><span class="mut">pronta há ${minDesde(s.ts_pronta)} min</span></div>${s.motoboy_id ? `<div>Com ${esc(nomeF(s.motoboy_id))}, aguardando ele sair</div>` : (D.fila.length ? `<button class="ok" data-atribuir="${s.id}">Entregar a ${esc(nomeF(D.fila[0].motoboy_id))}</button>` : '<div class="erro">Sem motoboy na fila</div>')}</div>`).join('') || '<div class="vazio">Nenhuma pronta.</div>';
    $('#rota').innerHTML = rota.map(s => { const feitas = D.entregas.filter(e => e.saida_id === s.id).length; return `<div class="card"><div class="h"><span>${esc(nomeF(s.motoboy_id))}</span><span class="mut">saiu há ${minDesde(s.ts_saiu)} min</span></div><div>${s.pedidos.map(id => '#' + esc((ped(id) || {}).num || '?')).join(' + ')} · ${feitas}/${s.pedidos.length} entregues</div></div>`; }).join('') || '<div class="vazio">Ninguém na rua.</div>';
  }

  const esteiraLivre = () => { const ativas = D.esteiras.filter(e => e.ativa); if (!ativas.length) return null; const carga = e => D.saidas.filter(s => s.esteira_id === e.id && ['fila', 'montando', 'forno'].includes(s.status)).length; return ativas.sort((a, b) => carga(a) - carga(b) || a.id - b.id)[0].id; };
  async function mandar(grupo, motivo) {
    const est = esteiraLivre(); if (!est) { alertar('Ative ao menos uma esteira em Equipe.'); return; }
    await sb.from('saidas').insert({ pedidos: grupo.map(p => p.id), setores: grupo.map(p => p.setor || ''), motivo, esteira_id: est });
  }
  async function atribuir(sid) {
    if (!D.fila.length) return; const m = D.fila[0].motoboy_id;
    const { error } = await sb.from('saidas').update({ motoboy_id: m, ts_atribuida: new Date().toISOString() }).eq('id', sid).is('motoboy_id', null);
    if (!error) await sb.from('fila_motoboys').delete().eq('motoboy_id', m);
  }
  async function autoAtribuir() { if (ocupado) return; ocupado = true; try { for (const s of D.saidas.filter(s => s.status === 'pronta' && !s.motoboy_id).sort((a, b) => new Date(a.ts_pronta) - new Date(b.ts_pronta))) { if (!D.fila.length) break; await atribuir(s.id); D.fila.shift(); } } finally { ocupado = false; } }
  const alertar = t => { $('#aviso').textContent = t; };
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return; b.disabled = true;
    try {
      if (b.dataset.mandar) { const s = SUG[+b.dataset.mandar]; if (s) await mandar(s.grupo, s.motivo); }
      else if (b.dataset.sozinho) { const p = D.pedidos.find(x => x.id === b.dataset.sozinho); if (p) await mandar([p], 'mandado sozinho pela expedição'); }
      else if (b.dataset.cancelar) await sb.from('saidas').update({ status: 'cancelada' }).eq('id', b.dataset.cancelar).eq('status', 'fila');
      else if (b.dataset.atribuir) await atribuir(b.dataset.atribuir);
    } catch (err) { alertar('Não salvou: ' + err.message); }
    await carregar();
  });
  aoVivo('expedicao', ['pedidos', 'saidas', 'fila_motoboys', 'esteiras', 'entregas'], carregar);
  setInterval(() => $('#rel').textContent = hm(Date.now()), 15000);
  carregar();
})();
