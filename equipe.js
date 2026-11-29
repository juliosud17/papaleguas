(async () => {
  await exigirLogin();
  const PAPEL = { pizzaiolo: 'Pizzaiolo', forneiro: 'Forneiro', motoboy: 'Motoboy', expedicao: 'Expedição' };
  const msg = t => { $('#msg').textContent = t || ''; };
  async function carregar() {
    const [f, e, l] = await Promise.all([sb.from('funcionarios').select(FUNC_COLS).order('papel').order('nome'), sb.from('esteiras').select('*').order('id'), sb.from('loja').select('*').eq('id', 1).single()]);
    if (f.error) { msg('Erro ao ler: ' + f.error.message); return; }
    const todos = f.data || [], pend = todos.filter(x => x.pendente);
    const tel = x => x.telefone ? ` <span class="mut">${esc(x.telefone.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3'))}</span>` : '';
    $('#pend').innerHTML = pend.length ? `<h2>Aguardando aprovação (${pend.length})</h2><div class="list">${pend.map(x => `<div class="card urg"><div class="h"><span>${esc(x.nome)} <span class="tag">Motoboy</span>${tel(x)}</span><span class="row"><button class="ok" data-aprovar="${x.id}">Aprovar</button><button data-recusar="${x.id}">Recusar</button></span></div></div>`).join('')}</div>` : '';
    $('#lista').innerHTML = todos.filter(x => !x.pendente).map(x => `<div class="card"><div class="h"><span>${esc(x.nome)} <span class="tag">${PAPEL[x.papel]}</span>${x.ativo ? '' : ' <span class="tag erro">inativo</span>'}${tel(x)}</span><span class="row"><button data-pin="${x.id}">Novo PIN</button><button data-at="${x.id}" data-v="${x.ativo ? 0 : 1}">${x.ativo ? 'Desativar' : 'Reativar'}</button></span></div></div>`).join('') || '<div class="vazio">Ninguém cadastrado ainda.</div>';
    $('#est').innerHTML = (e.data || []).map(x => `<div class="card"><div class="h"><span>${esc(x.nome)}</span><button class="${x.ativa ? 'ok' : ''}" data-est="${x.id}" data-v="${x.ativa ? 0 : 1}">${x.ativa ? 'Ligada' : 'Desligada'}</button></div></div>`).join('');
    const L = l.data || {};
    $('#loc').textContent = L.lat ? `Marcada em ${L.lat.toFixed(5)}, ${L.lng.toFixed(5)}` : 'Ainda não marcada: o motoboy entra na fila de qualquer lugar.';
    $('#raio').value = L.raio_chegada_m || 150;
    const link = new URL('motoboy.html?c=' + encodeURIComponent(L.codigo_convite || ''), location.href).href;
    let qr = ''; try { const q = qrcode(0, 'M'); q.addData(link); q.make(); qr = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch (err) {}
    $('#convite').innerHTML = L.codigo_convite ? `<div id="qrbox" style="text-align:center"><div style="font-size:24px;font-weight:800">Motoboy: cadastre-se aqui</div><div style="max-width:280px;margin:8px auto">${qr}</div><div>Código da pizzaria: <b style="font-size:22px">${esc(L.codigo_convite)}</b></div><div class="mut" style="word-break:break-all">${esc(link)}</div></div><div class="row"><button id="imprimir">Imprimir QR code</button><button id="novoCod">Trocar código</button></div>` : '<div class="erro">Rode o arquivo atualizacao-motoboy.sql no Supabase para gerar o código.</div>';
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return; msg('');
    b.disabled = true;
    try {
      if (b.id === 'add') {
        const nome = $('#n').value.trim(), papel = $('#p').value, pin = $('#pin').value.trim(), telefone = $('#tel').value.replace(/\D/g, '') || null;
        if (!nome) throw new Error('Digite o nome.');
        if (papel === 'motoboy' && !/^\d{4,6}$/.test(pin)) throw new Error('Motoboy precisa de PIN com 4 a 6 números.');
        const { data, error } = await sb.from('funcionarios').insert({ nome, papel, telefone: papel === 'motoboy' ? telefone : null }).select('id').single(); if (error) throw error;
        if (pin) { const r = await sb.rpc('definir_pin', { p_id: data.id, p_pin: pin }); if (r.error) throw r.error; }
        $('#n').value = ''; $('#pin').value = ''; $('#tel').value = '';
      } else if (b.dataset.pin) {
        const pin = prompt('Novo PIN (4 a 6 números):'); if (pin && /^\d{4,6}$/.test(pin)) { const r = await sb.rpc('definir_pin', { p_id: b.dataset.pin, p_pin: pin }); if (r.error) throw r.error; msg('PIN trocado.'); }
      } else if (b.dataset.aprovar) { const r = await sb.from('funcionarios').update({ ativo: true, pendente: false }).eq('id', b.dataset.aprovar); if (r.error) throw r.error; }
      else if (b.dataset.recusar) { if (confirm('Recusar e apagar este cadastro?')) { const r = await sb.from('funcionarios').delete().eq('id', b.dataset.recusar); if (r.error) throw r.error; } }
      else if (b.id === 'imprimir') { const w = window.open('', '_blank'); w.document.write('<html><body style="font-family:sans-serif;text-align:center;padding:40px">' + $('#qrbox').innerHTML.replace('max-width:280px', 'max-width:420px') + '</body></html>'); w.document.close(); w.focus(); w.print(); }
      else if (b.id === 'novoCod') { if (confirm('Trocar o código? O QR code impresso antigo para de funcionar para cadastros novos.')) { const c = Math.random().toString(36).slice(2, 8).toUpperCase(); const r = await sb.from('loja').update({ codigo_convite: c }).eq('id', 1); if (r.error) throw r.error; } }
      else if (b.dataset.at) await sb.from('funcionarios').update({ ativo: b.dataset.v === '1' }).eq('id', b.dataset.at);
      else if (b.dataset.est) await sb.from('esteiras').update({ ativa: b.dataset.v === '1' }).eq('id', +b.dataset.est);
      else if (b.id === 'aqui') {
        const p = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(x => res(x.coords), rej, { enableHighAccuracy: true, timeout: 15000 }));
        await sb.from('loja').update({ lat: p.latitude, lng: p.longitude }).eq('id', 1); msg('Localização salva.');
      } else if (b.id === 'salvaRaio') await sb.from('loja').update({ raio_chegada_m: +$('#raio').value || 150 }).eq('id', 1);
    } catch (err) { msg('Não salvou: ' + (err.message || err)); }
    b.disabled = false; carregar();
  });
  carregar();
})();
