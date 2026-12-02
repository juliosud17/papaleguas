(async () => {
  document.addEventListener('change', async e => { if (e.target.id === 'qrOn') { await sb.from('loja').update({ chegada_qr: e.target.checked }).eq('id', 1); } });
  await exigirLogin();
  const PAPEL = { pizzaiolo: 'Pizzaiolo', forneiro: 'Forneiro', motoboy: 'Motoboy', expedicao: 'Expedição' };
  const msg = t => { $('#msg').textContent = t || ''; };
  async function carregar() {
    const [f, e, l] = await Promise.all([sb.from('funcionarios').select(FUNC_COLS).order('papel').order('nome'), sb.from('esteiras').select('*').order('id'), sb.from('loja').select('*').eq('id', 1).single()]);
    if (f.error) { msg('Erro ao ler: ' + f.error.message); return; }
    $('#lista').innerHTML = (f.data || []).map(x => `<div class="card"><div class="h"><span>${esc(x.nome)} <span class="tag">${PAPEL[x.papel]}</span>${x.ativo ? '' : ' <span class="tag erro">inativo</span>'}</span><span class="row"><button data-pin="${x.id}">Novo PIN</button><button data-at="${x.id}" data-v="${x.ativo ? 0 : 1}">${x.ativo ? 'Desativar' : 'Reativar'}</button></span></div></div>`).join('') || '<div class="vazio">Ninguém cadastrado ainda.</div>';
    $('#est').innerHTML = (e.data || []).map(x => `<div class="card"><div class="h"><span>${esc(x.nome)}</span><button class="${x.ativa ? 'ok' : ''}" data-est="${x.id}" data-v="${x.ativa ? 0 : 1}">${x.ativa ? 'Ligada' : 'Desligada'}</button></div></div>`).join('');
    const L = l.data || {};
    $('#loc').textContent = L.lat ? `Marcada em ${L.lat.toFixed(5)}, ${L.lng.toFixed(5)}` : 'Ainda não marcada: o motoboy entra na fila de qualquer lugar.';
    $('#raio').value = L.raio_chegada_m || 150;
    $('#qrOn').checked = L.chegada_qr !== false;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return; msg('');
    b.disabled = true;
    try {
      if (b.id === 'add') {
        const nome = $('#n').value.trim(), papel = $('#p').value, pin = $('#pin').value.trim();
        if (!nome) throw new Error('Digite o nome.');
        if (papel === 'motoboy' && !/^\d{4,6}$/.test(pin)) throw new Error('Motoboy precisa de PIN com 4 a 6 números.');
        const { data, error } = await sb.from('funcionarios').insert({ nome, papel }).select('id').single(); if (error) throw error;
        if (pin) { const r = await sb.rpc('definir_pin', { p_id: data.id, p_pin: pin }); if (r.error) throw r.error; }
        $('#n').value = ''; $('#pin').value = '';
      } else if (b.dataset.pin) {
        const pin = prompt('Novo PIN (4 a 6 números):'); if (pin && /^\d{4,6}$/.test(pin)) { const r = await sb.rpc('definir_pin', { p_id: b.dataset.pin, p_pin: pin }); if (r.error) throw r.error; msg('PIN trocado.'); }
      } else if (b.dataset.at) await sb.from('funcionarios').update({ ativo: b.dataset.v === '1' }).eq('id', b.dataset.at);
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
