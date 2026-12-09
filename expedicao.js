(async () => {
  await exigirLogin(); await carregarRuas();
  let D = { pedidos: [], saidas: [], esteiras: [], fila: [], func: [], entregas: [], loja: {} }, SUG = [], ESP = [], ocupado = false, pendente = false;
  const SEL = new Set(); // pedidos marcados para mandar juntos
  // Modo sem fila: os motoboys não usam o app; a expedição toca no nome de quem pegou a saída e ela já sai.
  let SEMFILA = false; try { SEMFILA = localStorage.getItem('semFila') === '1'; } catch (e) {}
  const BAIRROS = ['Melvi', 'Imperador', 'Samambaia', 'Parque das Américas', 'Esmeralda', 'Curva do S', 'Ribeirópolis', 'Jardim Princesa', 'Jardim Real', 'Caiçara', 'Maracanã', 'Mirim', 'Nova Mirim', 'Aloha', 'Ocian', 'Vila Tupi', 'Tupiry', 'Quietude', 'Anhanguera', 'Outro'];
  const motoboys = () => D.func.filter(f => f.papel === 'motoboy' && f.ativo).sort((a, b) => a.nome.localeCompare(b.nome));
  const ocupado_ = id => D.saidas.filter(s => s.motoboy_id === id && s.status === 'em_rota').length;
  // Chaves do piloto automático: ficam no banco e valem para todos os aparelhos.
  const CHAVES = { autoMandar: 'auto_mandar', autoMoto: 'auto_motoboy', qrOn: 'chegada_qr' };
  for (const [el, col] of Object.entries(CHAVES)) $('#' + el).onchange = async e => { await sb.from('loja').update({ [col]: e.target.checked }).eq('id', 1); carregar(); };
  const nomeF = id => (D.func.find(f => f.id === id) || {}).nome || '—';
  const ped = id => D.pedidos.find(p => p.id === id);
  const brl = n => 'R$ ' + Number(n).toFixed(2).replace('.', ',');
  const ABERTAS = ['fila', 'montando', 'forno', 'pronta'];
  const NOME_ST = { fila: 'na fila', montando: 'montando', forno: 'no forno', pronta: 'pronta', em_rota: 'na rua' };
  const inicioTurno = () => { const d = new Date(); if (d.getHours() < 6) d.setDate(d.getDate() - 1); d.setHours(6, 0, 0, 0); return d; };

  async function carregar() {
    const desde = new Date(Date.now() - 16 * 3600e3).toISOString();
    const [p, s, e, f, fu, en, lj] = await Promise.all([
      sb.from('pedidos').select('*').gte('criado', desde),
      sb.from('saidas').select('*').gte('criada', desde).neq('status', 'cancelada').order('ordem'),
      sb.from('esteiras').select('*').order('id'),
      sb.from('fila_motoboys').select('*').order('chegou_em'),
      sb.from('funcionarios').select(FUNC_COLS),
      sb.from('entregas').select('saida_id,pedido_id,ts_entregue').gte('ts_entregue', desde),
      sb.from('loja').select('*').eq('id', 1).single()
    ]);
    if (p.error || s.error) { $('#aviso').textContent = 'Erro ao ler o banco: ' + (p.error || s.error).message; return; }
    D = { pedidos: (p.data || []).map(prepararPedido), saidas: s.data || [], esteiras: e.data || [], fila: f.data || [], func: fu.data || [], entregas: en.data || [], loja: lj.data || {} };
    for (const [el, col] of Object.entries(CHAVES)) $('#' + el).checked = !!D.loja[col];
    $('#aviso').textContent = D.pedidos.length ? '' : 'Nenhum pedido chegou ainda. Confira se o Chrome com a extensão e o painel do Anota AI estão abertos.';
    // Número pulado: se chegou o #46 há mais de 2 min e o #45 não, avisa (pode ter ficado fora do sistema).
    const hoje = D.pedidos.filter(p => !p.por_fora && /^\d+$/.test(String(p.num)) && new Date(p.criado) >= inicioTurno());
    const nums = new Map(hoje.map(p => [+p.num, p])), pulados = [];
    let ign = []; try { ign = JSON.parse(localStorage.getItem('pulados_ok') || '[]'); } catch (e) {}
    if (nums.size) { const max = Math.max(...nums.keys()); for (let n = Math.max(1, Math.min(...nums.keys())); n < max; n++) { if (nums.has(n) || ign.includes(inicioTurno().toISOString().slice(0, 10) + ':' + n)) continue; let prox = n + 1; while (!nums.has(prox) && prox <= max) prox++; const p = nums.get(prox); if (p && Date.now() - new Date(p.visto || p.criado).getTime() > 120000) pulados.push(n); } }
    $('#pulados').innerHTML = pulados.length ? `<div class="card s-forno" style="background:#fff7e0"><div class="h"><span>⚠ Não chegaram ao sistema: ${pulados.map(n => '<b>#' + n + '</b>').join(', ')}</span></div><div class="mut">Confira no Anota. Se for delivery, lance em "Saída por fora". Se foi cancelado, retirada ou iFood, toque em OK.</div><div class="row">${pulados.map(n => `<button class="mini-b" data-puladook="${n}">#${n} OK</button>`).join('')}</div></div>` : '';
    // Não redesenha enquanto alguém escolhe numa lista (senão a lista fecha na mão).
    if (document.activeElement && document.activeElement.tagName === 'SELECT') { pendente = true; return; }
    render(); piloto();
  }
  document.addEventListener('focusout', () => { if (pendente) { pendente = false; setTimeout(render, 50); } });

  const cardPed = (p, comSel) => {
    const tags = [];
    if (p.status_anota === 0) tags.push('<span class="tag st-fila" title="no Anota ainda aparece como em análise">em análise no Anota</span>');
    if (p.geo_origem === 'memoria') tags.push('<span class="tag st-pronta" title="local aprendido nas entregas">📍 no mapa</span>');
    if (!p.ruaRef) tags.push('<span class="tag erro">rua não reconhecida</span>');
    else if (p.longa && p.trechoIncerto) tags.push('<span class="tag erro">avenida longa: confira o bairro</span>');
    else if (p.longa) tags.push('<span class="tag">avenida longa · trecho pelo bairro</span>');
    else if (!p.longa && p.bairro && !p.ruaRef.b.some(b => b.toLowerCase() === p.bairro.toLowerCase()) && !nomeSetor(p.setor).toLowerCase().includes(p.bairro.toLowerCase().split(' ')[0])) tags.push(`<span class="tag alerta">cliente digitou ${esc(p.bairro)}</span>`);
    return `<div class="ped"><div class="l1"><span>${comSel ? `<label class="sel"><input type="checkbox" data-sel="${esc(p.id)}"${SEL.has(p.id) ? ' checked' : ''}></label>` : ''}#${esc(p.num)} · ${hm(p.criado)}</span><span${p.folga <= 5 ? ' class="erro"' : ''}>folga ${p.folga} min</span></div><div>${esc(p.ruaRef ? p.ruaRef.n : p.rua)}${p.numero ? ', ' + esc(p.numero) : ''}</div>${p.referencia ? `<div class="ref">${esc(p.referencia)}</div>` : ''}<div><span class="tag">${esc(nomeSetor(p.setor))}</span>${p.pizzas ? `<span class="tag">${p.pizzas} pizza${p.pizzas > 1 ? 's' : ''}</span>` : ''}${tags.join('')}</div></div>`;
  };

  // Linha de um pedido dentro de uma saída já criada: tirar ou mover para outra saída.
  const linhaSaida = (s, id, outras) => {
    const p = ped(id) || { num: '?', rua: '' };
    const opts = outras.filter(o => o.id !== s.id).map(o => `<option value="${o.id}">${o.pedidos.map(x => '#' + esc((ped(x) || {}).num || '?')).join('+')} (${esc(NOME_ST[o.status] || o.status)}${o.motoboy_id ? ' · ' + esc(nomeF(o.motoboy_id)) : ''})</option>`).join('');
    return `<div class="ped mini"><div class="l1"><span>#${esc(p.num)} · ${esc(p.ruaRef ? p.ruaRef.n : p.rua)}${p.numero ? ', ' + esc(p.numero) : ''}</span><span class="tag">${esc(nomeSetor(p.setor))}</span></div>${p.referencia ? `<div class="ref">${esc(p.referencia)}</div>` : ''}<div class="row">${p.por_fora ? `<button data-excluir="${esc(id)}">Excluir (lançado por fora)</button>` : `<button data-tirar="${s.id}|${esc(id)}">Tirar desta saída</button>`}${opts ? `<select data-mover="${s.id}|${esc(id)}"><option value="">Mover para…</option>${opts}</select>` : ''}</div></div>`;
  };

  const opcoesMotoboy = (selecionado) => {
    const naFila = D.fila.map(f => f.motoboy_id);
    const fora = D.func.filter(f => f.papel === 'motoboy' && f.ativo && !naFila.includes(f.id)).sort((a, b) => a.nome.localeCompare(b.nome));
    const com = id => { const n = D.saidas.filter(s => s.motoboy_id === id && ['pronta', 'em_rota'].includes(s.status)).length; return n ? ` · já com ${n} saída${n > 1 ? 's' : ''}` : ''; };
    return naFila.map((id, i) => `<option value="${id}"${id === selecionado ? ' selected' : ''}>${i + 1}º da fila · ${esc(nomeF(id))}</option>`).join('') + fora.map(f => `<option value="${f.id}"${f.id === selecionado ? ' selected' : ''}>${esc(f.nome)} (fora da fila${com(f.id)})</option>`).join('');
  };

  function render() {
    $('#rel').textContent = hm(Date.now());
    const emSaida = new Set(D.saidas.flatMap(s => s.pedidos));
    // Entra também quem ainda está "em análise" no Anota (0): se a aba do Anota não atualizar o status, a expedição não trava.
    const fila = D.pedidos.filter(p => p.modo === 'delivery' && [0, 1, 2].includes(p.status_anota) && !emSaida.has(p.id));
    for (const id of [...SEL]) if (!fila.some(p => p.id === id)) SEL.delete(id);
    const { sug, esp } = sugerirSaidas(fila); SUG = sug; ESP = esp;
    const coz = D.saidas.filter(s => ['fila', 'montando', 'forno'].includes(s.status));
    const prontas = D.saidas.filter(s => s.status === 'pronta');
    const rota = D.saidas.filter(s => s.status === 'em_rota');
    const abertas = D.saidas.filter(s => ABERTAS.includes(s.status));
    $('#k-fila').textContent = fila.length; $('#k-coz').textContent = coz.length; $('#k-pr').textContent = prontas.length; $('#k-mb').textContent = D.fila.length; $('#k-rota').textContent = rota.length;
    const ativas = D.esteiras.filter(e => e.ativa);
    const estOpts = sel => `<option value="">Esteira mais livre</option>` + ativas.map(e => `<option value="${e.id}"${e.id === sel ? ' selected' : ''}>${esc(e.nome)}</option>`).join('');
    const estAtual = $('#estSel') ? $('#estSel').value : '';

    $('#selbar').innerHTML = `<div class="row"><select id="estSel">${estOpts(+estAtual || null)}</select>${SEL.size ? `<button class="pri" id="mandarSel">Mandar ${SEL.size} selecionado${SEL.size > 1 ? 's' : ''} juntos</button><button id="limparSel">Limpar</button>` : '<span class="mut">Marque pedidos (☐) para montar uma saída do seu jeito.</span>'}</div>`;
    $('#sug').innerHTML = sug.map((s, i) => `<div class="card${s.urg ? ' urg' : ''}"><div class="h"><span>${s.grupo.length} entrega${s.grupo.length > 1 ? 's' : ''}</span><button class="pri" data-mandar="${i}">Mandar</button></div><div class="mut">${esc(s.motivo)}</div>${s.grupo.map(p => cardPed(p, true)).join('')}</div>`).join('') || '<div class="vazio">Nada para sugerir agora.</div>';
    $('#esp').innerHTML = esp.map(p => `<div class="card">${cardPed(p, true)}<button data-sozinho="${esc(p.id)}">Mandar sozinho</button></div>`).join('') || '<div class="vazio">Ninguém esperando.</div>';

    $('#est').innerHTML = ativas.map(e => { const ss = coz.filter(s => s.esteira_id === e.id); return `<div class="card"><div class="h"><span>${esc(e.nome)}</span><span class="mut">${ss.length} na fila</span></div>${ss.map(s => `<div class="saida s-${s.status}"><div class="l1"><span>${s.pedidos.map(id => '#' + esc((ped(id) || {}).num || '?')).join(' + ')}</span><span class="tag st-${s.status}">${esc(NOME_ST[s.status])}</span></div><div class="mut">${s.status === 'fila' ? 'na fila há ' + minDesde(s.criada) + ' min' : s.status === 'montando' ? 'montando há ' + minDesde(s.ts_montando) + ' min · ' + esc(nomeF(s.pizzaiolo_id)) : 'no forno há ' + minDesde(s.ts_forno) + ' min · ' + esc(nomeF(s.forneiro_id))}</div>${s.pedidos.map(id => linhaSaida(s, id, abertas)).join('')}${s.status === 'fila' ? `<div class="row"><select data-trocaest="${s.id}">${ativas.map(x => `<option value="${x.id}"${x.id === s.esteira_id ? ' selected' : ''}>${esc(x.nome)}</option>`).join('')}</select><button data-cancelar="${s.id}">Desfazer saída</button></div>` : ''}</div>`).join('')}</div>`; }).join('') || '<div class="vazio">Nenhuma esteira ativa. Ative em Equipe.</div>';

    const naFila = new Set(D.fila.map(f => f.motoboy_id));
    const foraFila = D.func.filter(f => f.papel === 'motoboy' && f.ativo && !naFila.has(f.id) && !D.saidas.some(s => s.motoboy_id === f.id && ['pronta', 'em_rota'].includes(s.status)));
    $('#fila').innerHTML = (D.fila.map((f, i) => `<div class="card"><div class="h"><span>${i + 1}º · ${esc(nomeF(f.motoboy_id))}</span><span class="mut">chegou ${hm(f.chegou_em)} <button data-tirafila="${f.motoboy_id}">Tirar</button></span></div></div>`).join('') || '<div class="vazio">Nenhum motoboy na pizzaria.</div>')
      + (foraFila.length ? `<div class="row"><select id="chegouSel">${foraFila.map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('')}</select><button id="chegou">Chegou (pôr na fila)</button></div>` : '');

    const botoesBoys = s => `<div class="boys">${motoboys().map(f => `<button data-sairmb="${s.id}|${f.id}">${esc(f.nome)}${ocupado_(f.id) ? ' <small>(na rua)</small>' : ''}</button>`).join('') || '<span class="erro">Cadastre motoboys em Equipe</span>'}</div>`;
    $('#prontas').innerHTML = prontas.map(s => `<div class="card s-pronta"><div class="h"><span>${s.pedidos.length} entrega${s.pedidos.length > 1 ? 's' : ''}${s.motivo && /voltou|por fora/.test(s.motivo) ? ` <span class="tag alerta">${esc(s.motivo)}</span>` : ''}</span><span class="mut">pronta há ${minDesde(s.ts_pronta)} min</span></div>${s.pedidos.map(id => linhaSaida(s, id, abertas)).join('')}${s.motoboy_id
      ? `<div><b>Com ${esc(nomeF(s.motoboy_id))}</b>, aguardando sair</div><div class="row"><button class="ok" data-saiu="${s.id}">Saiu</button><select data-trocamb="${s.id}"><option value="">Trocar motoboy…</option>${opcoesMotoboy(null)}</select><button data-soltar="${s.id}">Desfazer</button></div>`
      : SEMFILA ? `<div class="mut">Quem pegou? Toque no nome (já marca como saiu):</div>${botoesBoys(s)}`
      : (D.func.some(f => f.papel === 'motoboy' && f.ativo) ? `<div class="row"><select id="mb-${s.id}">${opcoesMotoboy(D.fila[0] && D.fila[0].motoboy_id)}</select><button class="ok" data-atribuir="${s.id}">Entregar</button></div>` : '<div class="erro">Cadastre motoboys em Equipe</div>')}</div>`).join('') || '<div class="vazio">Nenhuma pronta.</div>';

    $('#rota').innerHTML = rota.map(s => { const dev = s.devolvidos || []; const feitas = D.entregas.filter(e => e.saida_id === s.id).length; return `<div class="card s-em_rota"><div class="h"><span>🛵 ${esc(nomeF(s.motoboy_id))}</span><span class="mut">saiu há ${minDesde(s.ts_saiu)} min</span></div>${s.pedidos.map(id => { const p = ped(id) || { num: '?' }; const voltou = dev.includes(id); return `<div class="l1 mini"><span>#${esc(p.num)} · ${esc(p.ruaRef ? p.ruaRef.n : (p.rua || p.bairro || ''))}${voltou ? ' <span class="tag erro">voltou sem entregar</span>' : ''}</span>${voltou ? '' : `<button class="mini-b" data-devolver="${s.id}|${esc(id)}">Voltou sem entregar</button>`}${p.por_fora ? `<button class="mini-b" data-excluir="${esc(id)}">Excluir</button>` : ''}</div>`; }).join('')}<div class="mut">${feitas}/${s.pedidos.length - dev.length} marcadas como entregues no app</div><div class="row"><button class="ok" data-voltou="${s.id}">${SEMFILA ? 'Voltou' : 'Voltou (entra na fila)'}</button><select data-trocamb="${s.id}"><option value="">Trocar motoboy…</option>${opcoesMotoboy(null)}</select></div></div>`; }).join('') || '<div class="vazio">Ninguém na rua.</div>';

    // Saídas já finalizadas no turno: dá para corrigir o motoboy lançado errado (muda a taxa também).
    const ini = inicioTurno().getTime();
    const feitas = D.saidas.filter(s => s.status === 'concluida' && s.motoboy_id && new Date(s.ts_saiu || s.criada).getTime() >= ini).sort((a, b) => new Date(b.ts_voltou || b.ts_saiu) - new Date(a.ts_voltou || a.ts_saiu));
    $('#feitas').innerHTML = feitas.length ? `<details class="card"><summary class="h"><span>Finalizadas no turno (${feitas.length})</span><span class="mut">trocar motoboy</span></summary>${feitas.map(s => `<div class="saida s-pronta"><div class="l1"><span>🛵 <b>${esc(nomeF(s.motoboy_id))}</b> · ${s.pedidos.map(id => '#' + esc((ped(id) || {}).num || '?')).join(' + ')}</span><span class="mut">saiu ${s.ts_saiu ? hm(s.ts_saiu) : '—'}${s.ts_voltou ? ' · voltou ' + hm(s.ts_voltou) : ''}</span></div><div class="mut">${s.pedidos.map(id => { const p = ped(id); return p ? esc(p.ruaRef ? p.ruaRef.n : (p.rua || p.bairro || '')) : ''; }).filter(Boolean).join(' · ')}</div><div class="row"><select data-trocamb="${s.id}"><option value="">Trocar motoboy…</option>${motoboys().filter(f => f.id !== s.motoboy_id).map(f => `<option value="${f.id}">${esc(f.nome)}</option>`).join('')}</select></div></div>`).join('')}</details>` : '<div class="vazio">Nenhuma saída finalizada ainda.</div>';

    // Saída por fora (iFood que não está no Anota): só o bairro, e o motoboy se já souber.
    if (!$('#foraBairro').options.length) $('#foraBairro').innerHTML = '<option value="">Bairro…</option>' + BAIRROS.map(b => `<option>${esc(b)}</option>`).join('');
    const mbAtual = $('#foraMb').value;
    $('#foraMb').innerHTML = '<option value="">Motoboy (depois)</option>' + motoboys().map(f => `<option value="${f.id}"${f.id === mbAtual ? ' selected' : ''}>${esc(f.nome)}</option>`).join('');
    $('#semFila').checked = SEMFILA;

    renderTaxas();
  }

  // Taxas do turno (desde as 6h): cada pedido que saiu com o motoboy conta a taxa do setor.
  let TXT = '';
  function renderTaxas() {
    const ini = inicioTurno().getTime();
    const por = new Map();
    for (const s of D.saidas) {
      if (!s.motoboy_id || !['em_rota', 'concluida'].includes(s.status) || !s.ts_saiu || new Date(s.ts_saiu).getTime() < ini) continue;
      for (const id of s.pedidos) {
        const p = ped(id); if (!p) continue;
        const t = taxaDe(p); if (p.por_fora) t.certo = true;
        const m = por.get(s.motoboy_id) || { n: 0, total: 0, itens: [] };
        m.n++; m.total += t.v; m.itens.push({ num: p.num, local: nomeSetor(p.setor) !== 'sem setor' ? nomeSetor(p.setor) : (p.bairro || '?'), v: t.v, certo: t.certo });
        por.set(s.motoboy_id, m);
      }
    }
    const lista = [...por.entries()].sort((a, b) => nomeF(a[0]).localeCompare(nomeF(b[0])));
    const geral = lista.reduce((a, [, m]) => a + m.total, 0);
    TXT = `Taxas dos motoboys · ${inicioTurno().toLocaleDateString('pt-BR')}\n` + lista.map(([id, m]) => `${nomeF(id)}: ${m.n} entregas · ${brl(m.total)}`).join('\n') + `\nTotal: ${brl(geral)}`;
    $('#taxas').innerHTML = lista.length ? lista.map(([id, m]) => `<details class="card"><summary class="h"><span>${esc(nomeF(id))}</span><span><b>${brl(m.total)}</b> · ${m.n} entrega${m.n > 1 ? 's' : ''}</span></summary>${m.itens.map(i => `<div class="l1 mini"><span>#${esc(i.num)} · ${esc(i.local)}</span><span${i.certo ? '' : ' class="alerta" title="rua não reconhecida, taxa pelo bairro digitado"'}>${brl(i.v)}${i.certo ? '' : ' ?'}</span></div>`).join('')}</details>`).join('') + `<div class="row"><b>Total do turno: ${brl(geral)}</b><button id="copiarTaxas">Copiar fechamento</button></div>` : '<div class="vazio">Nenhuma saída com motoboy neste turno.</div>';
  }

  const esteiraLivre = () => { const ativas = D.esteiras.filter(e => e.ativa); if (!ativas.length) return null; const carga = e => D.saidas.filter(s => s.esteira_id === e.id && ['fila', 'montando', 'forno'].includes(s.status)).length; return ativas.sort((a, b) => carga(a) - carga(b) || a.id - b.id)[0].id; };
  async function mandar(grupo, motivo, auto, estForcada) {
    const escolhida = estForcada || (auto ? null : (+($('#estSel') && $('#estSel').value) || null));
    const est = escolhida || esteiraLivre(); if (!est) { alertar('Ative ao menos uma esteira em Equipe.'); return; }
    const { error } = await sb.rpc('criar_saida', { p_pedidos: grupo.map(p => p.id), p_setores: grupo.map(p => p.setor || ''), p_motivo: motivo, p_esteira: est });
    if (error) { alertar('Não criou a saída: ' + error.message); return false; }
    D.saidas.push({ id: 'tmp', esteira_id: est, status: 'fila', pedidos: grupo.map(p => p.id) }); // conta na carga até recarregar
    return true;
  }
  async function atribuir(sid, m) {
    m = m || (D.fila[0] && D.fila[0].motoboy_id); if (!m) return;
    const { error } = await sb.from('saidas').update({ motoboy_id: m, ts_atribuida: new Date().toISOString() }).eq('id', sid).is('motoboy_id', null);
    if (!error) await sb.from('fila_motoboys').delete().eq('motoboy_id', m);
  }
  // Piloto automático: manda as sugestões para as esteiras e entrega as prontas aos motoboys da fila.
  async function piloto() {
    if (ocupado || (!D.loja.auto_mandar && !D.loja.auto_motoboy)) return;
    ocupado = true; let mexeu = false;
    try {
      if (D.loja.auto_mandar) {
        // Uma saída por vez para cada pizzaiolo: só manda para a esteira que não tem nada na fila nem montando.
        // Até lá os pedidos ficam soltos e o agrupamento continua melhorando a cada pedido novo.
        const livres = D.esteiras.filter(e => e.ativa && !D.saidas.some(s => s.esteira_id === e.id && ['fila', 'montando'].includes(s.status)))
          .sort((a, b) => D.saidas.filter(s => s.esteira_id === a.id && s.status === 'forno').length - D.saidas.filter(s => s.esteira_id === b.id && s.status === 'forno').length || a.id - b.id);
        for (const s of SUG) { const e = livres.shift(); if (!e) break; if (await mandar(s.grupo, 'automático: ' + s.motivo, true, e.id)) mexeu = true; else break; }
        // Pizzaiolo parado e nada combinando: adianta o pedido mais apertado (folga até 20 min).
        for (const p of [...ESP].sort((a, b) => a.folga - b.folga)) { if (!livres.length || p.folga > 20) break; const e = livres.shift(); if (await mandar([p], 'automático: pizzaiolo livre, adiantando o mais apertado', true, e.id)) mexeu = true; }
      }
      if (D.loja.auto_motoboy) mexeu = (await autoAtribuir()) || mexeu;
    } finally { ocupado = false; }
    if (mexeu) setTimeout(carregar, 300);
  }
  const notaSaidas = (a, b) => { let m = 0; for (const x of a.pedidos) for (const y of b.pedidos) { const p = ped(x), q = ped(y); if (p && q) m = Math.max(m, pontos(p, q)[0]); } return m; };
  const atrasada = s => s.pedidos.some(id => { const p = ped(id); return p && p.prazo - Date.now() < 15 * 60000; });
  async function autoAtribuir() {
    const semBoy = D.saidas.filter(s => s.status === 'pronta' && !s.motoboy_id).sort((a, b) => new Date(a.ts_pronta) - new Date(b.ts_pronta));
    const fila = D.fila.map(f => f.motoboy_id); let mexeu = false;
    while (semBoy.length && fila.length) {
      const m = fila.shift(), dar = [semBoy.shift()];
      // Sua regra: acumulou pronta sem motoboy (4 ou mais esperando e ninguém na fila) → até 4 pedidos por motoboy.
      if (!fila.length && semBoy.length >= 3 && !atrasada(dar[0])) {
        let total = dar[0].pedidos.length;
        while (total < 4) {
          let melhor = null, nota = 0;
          for (const s of semBoy) { const v = notaSaidas(dar[0], s); if (v >= 35 && total + s.pedidos.length <= 4 && v > nota && !atrasada(s)) { melhor = s; nota = v; } }
          if (!melhor) break;
          dar.push(melhor); semBoy.splice(semBoy.indexOf(melhor), 1); total += melhor.pedidos.length;
        }
      }
      for (const s of dar) await sb.from('saidas').update({ motoboy_id: m, ts_atribuida: new Date().toISOString() }).eq('id', s.id).is('motoboy_id', null);
      await sb.from('fila_motoboys').delete().eq('motoboy_id', m); mexeu = true;
    }
    return mexeu;
  }
  const setoresDe = ids => ids.map(id => (ped(id) || {}).setor || '');
  async function tirar(sid, pid) {
    const s = D.saidas.find(x => x.id === sid); if (!s) return;
    const resto = s.pedidos.filter(x => x !== pid);
    await sb.from('saidas').update(resto.length ? { pedidos: resto, setores: setoresDe(resto) } : { pedidos: resto, status: 'cancelada' }).eq('id', sid);
  }
  async function mover(sid, pid, destino) {
    const d = D.saidas.find(x => x.id === destino); if (!d) return;
    const novos = [...d.pedidos.filter(x => x !== pid), pid];
    const { error } = await sb.from('saidas').update({ pedidos: novos, setores: setoresDe(novos) }).eq('id', destino);
    if (!error) await tirar(sid, pid);
  }
  async function porNaFila(m) { if (m) await sb.from('fila_motoboys').upsert({ motoboy_id: m, chegou_em: new Date().toISOString() }); }
  const alertar = t => { $('#aviso').textContent = t; };

  document.addEventListener('change', async e => {
    const el = e.target;
    try {
      if (el.id === 'semFila') { SEMFILA = el.checked; try { localStorage.setItem('semFila', SEMFILA ? '1' : '0'); } catch (err) {} render(); return; }
      if (el.dataset.sel) { el.checked ? SEL.add(el.dataset.sel) : SEL.delete(el.dataset.sel); render(); return; }
      if (el.dataset.mover && el.value) { const [sid, pid] = el.dataset.mover.split('|'); await mover(sid, pid, el.value); }
      else if (el.dataset.trocaest) await sb.from('saidas').update({ esteira_id: +el.value }).eq('id', el.dataset.trocaest).eq('status', 'fila');
      else if (el.dataset.trocamb && el.value) { const s = D.saidas.find(x => x.id === el.dataset.trocamb); const fim = s && s.status === 'concluida'; await sb.from('saidas').update(fim ? { motoboy_id: el.value } : { motoboy_id: el.value, ts_atribuida: new Date().toISOString() }).eq('id', el.dataset.trocamb); if (!fim) await sb.from('fila_motoboys').delete().eq('motoboy_id', el.value); if (s && s.motoboy_id && s.status === 'pronta') await porNaFila(s.motoboy_id); }
      else return;
    } catch (err) { alertar('Não salvou: ' + err.message); }
    el.blur(); await carregar();
  });
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return; b.disabled = true;
    try {
      if (b.dataset.mandar) { const s = SUG[+b.dataset.mandar]; if (s) await mandar(s.grupo, s.motivo); }
      else if (b.dataset.sozinho) { const p = ped(b.dataset.sozinho); if (p) await mandar([p], 'mandado sozinho pela expedição'); }
      else if (b.id === 'mandarSel') { const g = [...SEL].map(ped).filter(Boolean); if (g.length) await mandar(g, 'montada à mão pela expedição'); SEL.clear(); }
      else if (b.id === 'limparSel') { SEL.clear(); render(); b.disabled = false; return; }
      else if (b.dataset.cancelar) await sb.from('saidas').update({ status: 'cancelada' }).eq('id', b.dataset.cancelar).eq('status', 'fila');
      else if (b.dataset.atribuir) { const sel = $('#mb-' + b.dataset.atribuir); await atribuir(b.dataset.atribuir, sel && sel.value); }
      else if (b.dataset.tirar) { const [sid, pid] = b.dataset.tirar.split('|'); await tirar(sid, pid); }
      else if (b.dataset.saiu) await sb.from('saidas').update({ status: 'em_rota', ts_saiu: new Date().toISOString() }).eq('id', b.dataset.saiu).eq('status', 'pronta');
      else if (b.dataset.soltar) { const s = D.saidas.find(x => x.id === b.dataset.soltar); await sb.from('saidas').update({ motoboy_id: null, ts_atribuida: null }).eq('id', b.dataset.soltar).eq('status', 'pronta'); if (s) await porNaFila(s.motoboy_id); }
      else if (b.dataset.voltou) { const s = D.saidas.find(x => x.id === b.dataset.voltou); await sb.from('saidas').update({ status: 'concluida', ts_voltou: new Date().toISOString() }).eq('id', b.dataset.voltou).eq('status', 'em_rota'); if (s && !SEMFILA) await porNaFila(s.motoboy_id); }
      else if (b.dataset.sairmb) { const [sid, m] = b.dataset.sairmb.split('|'); const agora = new Date().toISOString(); await sb.from('saidas').update({ motoboy_id: m, ts_atribuida: agora, status: 'em_rota', ts_saiu: agora }).eq('id', sid).eq('status', 'pronta').is('motoboy_id', null); await sb.from('fila_motoboys').delete().eq('motoboy_id', m); }
      else if (b.dataset.devolver) {
        const [sid, pid] = b.dataset.devolver.split('|'); const s = D.saidas.find(x => x.id === sid); if (!s) return;
        await sb.from('saidas').update({ devolvidos: [...new Set([...(s.devolvidos || []), pid])] }).eq('id', sid);
        // Volta para "Prontas" para sair de novo com outro motoboy (não passa pela cozinha).
        await sb.from('saidas').insert({ pedidos: [pid], setores: [(ped(pid) || {}).setor || ''], motivo: 'voltou sem entregar', esteira_id: s.esteira_id, status: 'pronta', ts_pronta: new Date().toISOString() });
      }
      else if (b.id === 'foraSair') {
        const bairro = $('#foraBairro').value; if (!bairro) { alertar('Escolha o bairro da saída por fora.'); b.disabled = false; return; }
        const agora = new Date().toISOString(), id = 'fora-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
        const num = $('#foraNum').value.trim() || 'fora ' + hm(Date.now());
        const { error } = await sb.from('pedidos').insert({ id, num, criado: agora, status_anota: 2, modo: 'delivery', rua: $('#foraRua').value.trim(), numero: '', bairro, por_fora: true, prazo_max: 59 });
        if (error) { alertar('Não salvou: ' + error.message); b.disabled = false; return; }
        const m = $('#foraMb').value || null;
        await sb.from('saidas').insert({ pedidos: [id], setores: [trechoDe(bairro) || ''], motivo: 'por fora', status: m ? 'em_rota' : 'pronta', ts_pronta: agora, motoboy_id: m, ts_atribuida: m ? agora : null, ts_saiu: m ? agora : null });
        $('#foraNum').value = ''; $('#foraRua').value = ''; $('#foraBairro').value = '';
      }
      else if (b.dataset.excluir) { if (!doisToques(b)) { b.disabled = false; return; } const err = await excluirPorFora(b.dataset.excluir); if (err) alertar('Não excluiu: ' + err); }
      else if (b.dataset.puladook) { let ign = []; try { ign = JSON.parse(localStorage.getItem('pulados_ok') || '[]'); } catch (e) {} ign.push(inicioTurno().toISOString().slice(0, 10) + ':' + b.dataset.puladook); try { localStorage.setItem('pulados_ok', JSON.stringify(ign.slice(-300))); } catch (e) {} }
      else if (b.dataset.tirafila) await sb.from('fila_motoboys').delete().eq('motoboy_id', b.dataset.tirafila);
      else if (b.id === 'chegou') await porNaFila($('#chegouSel').value);
      else if (b.id === 'copiarTaxas') { try { await navigator.clipboard.writeText(TXT); b.textContent = 'Copiado!'; } catch (err) { alertar('Não consegui copiar.'); } b.disabled = false; return; }
    } catch (err) { alertar('Não salvou: ' + err.message); }
    await carregar();
  });
  aoVivo('expedicao', ['pedidos', 'saidas', 'fila_motoboys', 'esteiras', 'entregas', 'loja'], carregar);
  setInterval(() => $('#rel').textContent = hm(Date.now()), 15000);
  carregar();
})();
