// Tela fixa na pizzaria com o QR de chegada. O código troca a cada 60 s (foto antiga não funciona).
(async () => {
  await exigirLogin();
  let atual = '', trocaEm = 0;
  const base = location.href.replace(/[^/]*([?#].*)?$/, '') + 'motoboy.html?q=';
  async function atualizar() {
    const { data, error } = await sb.rpc('qr_atual');
    if (error || !data) { $('#aviso').textContent = 'Sem conexão com o sistema. Tentando de novo…'; return; }
    $('#aviso').textContent = '';
    trocaEm = data.troca_em;
    if (data.codigo !== atual) {
      atual = data.codigo;
      const q = qrcode(0, 'M'); q.addData(base + atual); q.make();
      $('#qr').innerHTML = q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
    }
  }
  function relogio() {
    $('#rel').textContent = hm(Date.now());
    const s = Math.max(0, Math.round((trocaEm - Date.now()) / 1000));
    $('#info').textContent = `O código muda em ${s} s. Abriu o link no celular? É só confirmar a entrada na fila.`;
    if (s <= 0) atualizar();
  }
  // Mantém a tela acesa, se o aparelho deixar.
  try { if ('wakeLock' in navigator) { let w = await navigator.wakeLock.request('screen'); document.addEventListener('visibilitychange', async () => { if (!document.hidden) try { w = await navigator.wakeLock.request('screen'); } catch (e) {} }); } } catch (e) {}
  await atualizar();
  setInterval(relogio, 1000);
  setInterval(atualizar, 20000);
})();
