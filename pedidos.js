// Pedidos da noite em quadrinhos: chegou, produção, pronto, na rua (com quem), entregue, cancelado.
(async () => {
  await exigirLogin();
  const ET = {
    chegou: ['Chegou', '#8b5cf6', '#f0eafe', '#4c1d95'],
    producao: ['Em produção', '#e0561b', '#fde9df', '#8a2f0a'],
    pronto: ['Pronto', '#1d8a4e', '#e3f5ea', '#14532d'],
    rua: ['Saiu · na rua', '#2463c9', '#e5eefc', '#1e3a8a'],
    entregue: ['Entregue', '#78716c', '#f1efec', '#44403c'],
    cancelado: ['Cancelado', '#d92d20', '#fdecea', '#9b1c14'],
    retirada: ['Retirada no balcão', '#0f9f8f', '#dff5f2', '#115e59'],
    faltou: ['Não chegou ao sistema', '#a8a29e', '#f5f5f4', '#57534e']
  };
  const ORDEM = ['todos', 'faltou', 'chegou', 'producao', 'pronto', 'rua', 'entregue', 'cancelado', 'retirada'];
  let ABA = 'todos', LISTA = [];
  let CONF = new Set(); try { CONF = new Set(JSON.parse(localStorage.getItem('conferidos') || '[]')); } catch (e) {}
  const salvarConf = () => { try { localStorage.setItem('conferidos', JSON.stringify([...CONF].slice(-800))); } catch (e) {} };
  const nomeF = (F, id) => (F.find(f => f.id === id) || {}).nome || '';

  async function carregar() {
    const desde = new Date(Date.now() - 16 * 3600e3).toISOString();
    const [p, s, en, f] = await Promise.all([
      sb.from('pedidos').select('id,num,criado,visto,status_anota,modo,rua,numero,bairro,referencia,pizzas,pagamento,pago,total,prazo_max,por_fora').gte('criado', desde).order('criado', { ascending: false }),
      sb.from('saidas').select('id,pedidos,devolvidos,status,motoboy_id,ts_saiu,ts_pronta,ts_voltou').gte('criada', desde),
      sb.from('entregas').select('pedido_id,ts_entregue').gte('ts_entregue', desde),
      sb.from('funcionarios').select(FUNC_COLS)
    ]);
    if (p.error) { $('#aviso').textContent = 'Erro ao ler o banco: ' + p.error.message; return; }
    $('#aviso').textContent = '';
    const F = f.data || [], ENT = new Map((en.data || []).map(x => [x.pedido_id, x.ts_entregue]));
    const saidaDe = new Map(); for (const x of (s.data || [])) if (x.status !== 'cancelada') for (const id of x.pedidos) if (!(x.devolvidos || []).includes(id)) saidaDe.set(id, x);
    LISTA = (p.data || []).map(x => {
      const sd = saidaDe.get(x.id), st = x.status_anota; let et;
      // Anota: 0 em análise · 1 em produção · 2 pronto · 3 finalizado · outros (4, 5, negativos) = cancelado/recusado
      if (st !== null && st !== undefined && (st >= 4 || (st < 0 && st !== -3))) et = 'cancelado';
      else if (x.modo === 'take') et = st === 3 ? 'entregue' : 'retirada';
      else if (ENT.has(x.id) || (sd && sd.status === 'concluida')) et = 'entregue';
      else if (sd && sd.status === 'em_rota') et = 'rua';
      else if (sd && sd.status === 'pronta') et = 'pronto';
      else if (sd) et = 'producao';
      else if (st === 3) et = 'entregue';
      else if (st === 2) et = 'pronto';
      else et = 'chegou';
      const prazo = new Date(x.criado).getTime() + (x.prazo_max || 59) * 60000;
      return { ...x, et, boy: sd && sd.motoboy_id ? nomeF(F, sd.motoboy_id) : '', saiu: sd && sd.ts_saiu, entregue: ENT.get(x.id) || (sd && sd.ts_voltou), atraso: Math.round((Date.now() - prazo) / 60000) };
    });
    // Números pulados: se o #46 já chegou há mais de 2 min e o #45 não, mostra o #45 como "não chegou"
    // (pode ser cancelamento, iFood, pedido lançado à mão ou falha no envio).
    const ini = (() => { const d = new Date(); if (d.getHours() < 6) d.setDate(d.getDate() - 1); d.setHours(6, 0, 0, 0); return d; })();
    const nums = new Map(LISTA.filter(x => !x.por_fora && /^\d+$/.test(String(x.num)) && new Date(x.criado) >= ini).map(x => [+x.num, x]));
    if (nums.size) {
      const max = Math.max(...nums.keys());
      for (let n = Math.max(1, Math.min(...nums.keys())); n < max; n++) {
        if (nums.has(n)) continue;
        let prox = n + 1; while (!nums.has(prox) && prox <= max) prox++;
        const depois = nums.get(prox); if (!depois || Date.now() - new Date(depois.visto || depois.criado).getTime() < 120000) continue;
        const antes = [...nums.keys()].filter(k => k < n).sort((a, b) => b - a)[0];
        LISTA.push({ id: 'faltou-' + n, num: String(n), et: 'faltou', faltou: true, criado: (nums.get(antes) || depois).criado, entre: [antes, prox] });
      }
      LISTA.sort((a, b) => +b.num - +a.num);
    }
    render();
  }

  function render() {
    $('#rel').textContent = hm(Date.now());
    const cont = { todos: LISTA.length }; for (const x of LISTA) cont[x.et] = (cont[x.et] || 0) + 1;
    $('#abas').innerHTML = ORDEM.filter(k => k === 'todos' || cont[k]).map(k => `<button data-aba="${k}" class="${ABA === k ? 'on' : ''}">${k === 'todos' ? 'Todos' : ET[k][0]}<b>${cont[k] || 0}</b></button>`).join('');
    const b = fold($('#busca').value || '');
    const ver = LISTA.filter(x => (ABA === 'todos' || x.et === ABA) && (!$('#esconder').checked || !CONF.has(x.id))
      && (!b || fold(`${x.num} ${x.rua} ${x.bairro} ${x.boy}`).includes(b)));
    $('#grade').innerHTML = ver.map(x => {
      const [nome, c, cs, ct] = ET[x.et];
      if (x.faltou) return `<div class="q falta${CONF.has(x.id) ? ' ok' : ''}" style="--c:${c};--cs:${cs};--ct:${ct}">
        <div class="n"><b>#${esc(x.num)}</b><span class="tm">entre #${x.entre[0] || '?'} e #${x.entre[1]}</span></div>
        <span class="et">${nome}</span>
        <div class="end mut">Cancelado no Anota, iFood, pedido lançado à mão ou falha no envio. Confira no Anota.</div>
        <button class="conf" data-conf="${esc(x.id)}">${CONF.has(x.id) ? '✓ conferido' : 'conferir'}</button>
      </div>`;
      const atrasado = !['entregue', 'cancelado'].includes(x.et) && x.atraso > 0;
      return `<div class="q${CONF.has(x.id) ? ' ok' : ''}" style="--c:${c};--cs:${cs};--ct:${ct}">
        <div class="n"><b>#${esc(x.num)}</b><span class="tm">${hm(x.criado)}</span></div>
        <span class="et">${nome}</span>
        <div class="end">${esc(x.rua || (x.modo === 'take' ? 'Retirada' : '—'))}${x.numero ? ', ' + esc(x.numero) : ''}<br><span class="mut">${esc(x.bairro || '')}${x.pizzas ? ' · ' + x.pizzas + ' pizza' + (x.pizzas > 1 ? 's' : '') : ''}</span></div>
        ${x.boy ? `<div class="boy">🛵 ${esc(x.boy)}</div>` : ''}
        <div class="tm">${x.saiu ? 'saiu ' + hm(x.saiu) : ''}${x.saiu && x.entregue ? ' · ' : ''}${x.entregue ? 'entregue ' + hm(x.entregue) : ''}</div>
        ${atrasado ? `<div class="atraso">atrasado ${x.atraso} min</div>` : ''}
        ${x.por_fora ? `<div class="row"><span class="tag alerta">lançado por fora</span><button class="mini-b" data-excluir="${esc(x.id)}">Excluir</button></div>` : ''}
        <button class="conf" data-conf="${esc(x.id)}">${CONF.has(x.id) ? '✓ conferido' : 'conferir'}</button>
      </div>`;
    }).join('') || '<div class="vazio">Nenhum pedido aqui.</div>';
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.aba) { ABA = t.dataset.aba; render(); }
    if (t.dataset.excluir) { if (!doisToques(t)) return; t.disabled = true; excluirPorFora(t.dataset.excluir).then(err => { $('#aviso').textContent = err ? 'Não excluiu: ' + err : ''; carregar(); }); return; }
    if (t.dataset.conf) { const id = t.dataset.conf; CONF.has(id) ? CONF.delete(id) : CONF.add(id); salvarConf(); render(); }
  });
  $('#busca').oninput = render; $('#esconder').onchange = render;
  aoVivo('pedidos-painel', ['pedidos', 'saidas', 'entregas'], carregar);
  setInterval(carregar, 60000);
  carregar();
})();
