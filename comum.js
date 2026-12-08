// Funções compartilhadas por todas as telas
window.$ = s => document.querySelector(s);
window.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
window.hm = t => t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';
window.minDesde = t => Math.round((Date.now() - new Date(t).getTime()) / 60000);
window.FUNC_COLS = 'id,nome,papel,ativo,criado';

window.sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

// Tela de login da conta da pizzaria (feita uma vez por aparelho)
window.exigirLogin = async () => {
  const { data } = await sb.auth.getSession();
  if (data.session) return data.session;
  document.body.innerHTML = `<main class="login"><h1>Papaleguas · Expedição</h1><p>Entre com a conta da pizzaria. Isso é feito uma vez em cada aparelho.</p>
  <form id="f"><label>E-mail<input id="em" type="email" autocomplete="username" required></label><label>Senha<input id="pw" type="password" autocomplete="current-password" required></label><button class="pri">Entrar</button><p id="er" class="erro"></p></form></main>`;
  return new Promise(res => {
    $('#f').onsubmit = async e => {
      e.preventDefault();
      const { data, error } = await sb.auth.signInWithPassword({ email: $('#em').value.trim(), password: $('#pw').value });
      if (error) { $('#er').textContent = 'Não entrou: confira e-mail e senha.'; return; }
      location.reload(); res(data.session);
    };
  });
};

// Assina mudanças em tempo real de várias tabelas e chama "recarregar"
window.aoVivo = (nome, tabelas, recarregar) => {
  let t = null; const agendar = () => { clearTimeout(t); t = setTimeout(recarregar, 250); };
  const ch = sb.channel(nome);
  tabelas.forEach(tb => ch.on('postgres_changes', { event: '*', schema: 'public', table: tb }, agendar));
  ch.subscribe();
  setInterval(recarregar, 60000);
};

// ---------- Base de ruas, setores e regras de agrupamento ----------
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
window.fold = fold;
const TIPOS = /^\s*(RUA|R|AVENIDA|AV|TRAVESSA|TV|ALAMEDA|AL|PRACA|PCA|ESTRADA|VIELA|BECO)\s+/;
const TITLES = /\b(DOUTORA?|DR|DRA|PROFESSORA?|PROFA?|PADRE|CORRETOR|COMENDADOR|HUMORISTA|JORNALISTA|CANTOR|BRIGADEIRO|BRIG|BRG|PRESIDENTE|FREI|FREIO|VISCONDE|BARAO|MARQUES|DONA|DOM|DEPUTADO|VEREADOR|PREFEITO|CAPITAO|COMANDANTE|SARGENTO|ENGENHEIRO|ENG|MINISTRO|MAESTRO|SAO|SANTA|SANTO)\b/g;
// Números por extenso viram algarismos ("Trinta e Um de Março" = "31 de Março"; "08" = "8"; "XV" = "15").
const UNID = { UM: 1, UMA: 1, DOIS: 2, DUAS: 2, TRES: 3, QUATRO: 4, CINCO: 5, SEIS: 6, SETE: 7, OITO: 8, NOVE: 9 };
const NUMS = { ...UNID, DEZ: 10, ONZE: 11, DOZE: 12, TREZE: 13, QUATORZE: 14, CATORZE: 14, QUINZE: 15, DEZESSEIS: 16, DEZESEIS: 16, DEZESSETE: 17, DEZESETE: 17, DEZOITO: 18, DEZENOVE: 19, VINTE: 20, TRINTA: 30 };
const numerais = t => {
  const w = t.split(/\s+/).filter(Boolean), out = [];
  for (let i = 0; i < w.length; i++) {
    let x = w[i];
    if (/^\d+[OA]?$/.test(x)) { out.push(String(parseInt(x, 10))); continue; }      // 08 -> 8, 1O (1º) -> 1
    if ((x === 'PRIMEIRO' || x === 'XV') && w[i + 1] === 'DE') { out.push(x === 'XV' ? '15' : '1'); continue; }
    if (x in NUMS) {
      let v = NUMS[x];
      if ((x === 'VINTE' || x === 'TRINTA') && w[i + 1] === 'E' && w[i + 2] in UNID) { v += UNID[w[i + 2]]; i += 2; }
      out.push(String(v)); continue;
    }
    out.push(x);
  }
  return out.join(' ');
};
// Complemento escrito junto com a rua ("casa 2", "apto 31", "bloco B", "fundos") sai antes de comparar.
const COMPL = /\s+(CASA|CS|APTO|APT|AP|APARTAMENTO|BLOCO|BL|LOTE|LT|QUADRA|QD|KITNET|KIT|SALA)\s*(\d+|[A-Z])\b.*$|\s+(FUNDOS|SOBRADO|TERREO)\b.*$/;
const palavrasDe = s => {
  // Corta o que vem depois da vírgula (número da casa) e um número solto no fim; mantém "31 de Março", "Rua 1 do loteamento".
  s = fold(String(s || '').split(',')[0]).replace(/\(.*?\)/g, ' ').replace(/º|ª/g, '').replace(/[.;:'"-]/g, ' ').replace(COMPL, '');
  s = numerais(s).replace(/\s+(N|NO|NUMERO)?\s*\d+\s*$/, m => (s.trim().split(/\s+/).length > 2 ? '' : m));
  s = s.replace(TIPOS, ' ').replace(TITLES, ' ').replace(/\b(DE|DA|DO|DOS|DAS|E|D)\b/g, ' ').replace(/[^A-Z0-9 ]/g, '');
  return s.split(/\s+/).filter(Boolean).map(w => w.replace(/Y/g, 'I').replace(/LL/g, 'L').replace(/TH/g, 'T').replace(/Z/g, 'S').replace(/PH/g, 'F'));
};
const chave = s => palavrasDe(s).join('');
const lev = (a, b) => { const m = a.length, n = b.length; if (Math.abs(m - n) > 4) return 99; let p = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; };
window.SETOR_NOME = { 'esmeralda': 'Esmeralda', 'intermediaria': 'Intermediária', 'ribeiropolis-fundao': 'Ribeirópolis fundão', 'samambaia': 'Samambaia', 'parque-das-americas': 'Parque das Américas', 'melvi': 'Melvi', 'imperador': 'Imperador (Melvi)', 'jardim-princesa': 'Princesa', 'jardim-real': 'Real', 'caicara': 'Caiçara', 'maracana': 'Maracanã', 'mirim': 'Mirim', 'nova-mirim': 'Nova Mirim', 'aloha': 'Aloha', 'tupi': 'Tupi', 'quietude': 'Quietude', 'anhanguera': 'Anhanguera', 'tupiry': 'Tupiry', 'ocian': 'Ocian' };
const par = (a, b) => [a, b].sort().join('|');
const LIG = new Map();
const liga = (pares, pt, m) => pares.forEach(([a, b]) => LIG.set(par(a, b), [pt, m]));
liga([['samambaia', 'parque-das-americas'], ['maracana', 'mirim'], ['melvi', 'imperador'], ['nova-mirim', 'aloha']], 45, 'setores que sempre vão juntos');
liga([['esmeralda', 'intermediaria'], ['intermediaria', 'ribeiropolis-fundao'], ['jardim-princesa', 'jardim-real'], ['jardim-princesa', 'caicara'], ['jardim-real', 'caicara']], 35, 'mesmo grupo');
// Grupo Maracanã/Mirim/Tupi: todos casam entre si. Dentro dele, bairros que fazem divisa têm prioridade
// (divisas tiradas da própria base de ruas: travessas e vizinhas que cruzam de um bairro para o outro).
const G4 = ['maracana', 'mirim', 'nova-mirim', 'aloha', 'tupi', 'quietude', 'anhanguera', 'ocian', 'tupiry'];
liga([['anhanguera', 'nova-mirim'], ['mirim', 'nova-mirim'], ['anhanguera', 'quietude'], ['anhanguera', 'tupiry'], ['ocian', 'quietude'], ['ocian', 'tupi'], ['tupi', 'tupiry'], ['anhanguera', 'mirim'], ['anhanguera', 'ocian'], ['aloha', 'maracana'], ['aloha', 'mirim']], 42, 'bairros vizinhos (grupo Maracanã/Mirim/Tupi)');
for (const a of G4) for (const b of G4) if (a < b && !LIG.has(par(a, b))) LIG.set(par(a, b), [36, 'mesmo grupo (Maracanã/Mirim/Tupi)']);
liga([['samambaia', 'melvi'], ['parque-das-americas', 'melvi'], ['samambaia', 'imperador'], ['parque-das-americas', 'imperador'], ['esmeralda', 'ribeiropolis-fundao'], ['jardim-princesa', 'melvi'], ['jardim-real', 'melvi']], 18, 'plano B do grupo');

let RUAS = null, IDX = null, KEYS = null;
window.carregarRuas = async () => {
  if (RUAS) return;
  const raw = await (await fetch('base.json')).json();
  RUAS = new Map(); IDX = new Map();
  for (const x of raw) {
    const r = { id: x[0], n: x[1], b: x[3], prox: new Set(x[7].map(i => raw[i][0])), cruz: new Set(x[8].map(i => raw[i][0])), s: x[9] };
    RUAS.set(r.id, r);
    r.pal = [];
    for (const nm of [x[1], ...(x[11] || [])]) { const pw = palavrasDe(nm), k = pw.join(''); if (!k) continue; r.pal.push(pw); const l = IDX.get(k) || []; if (!l.includes(r.id)) l.push(r.id); IDX.set(k, l); }
  }
  KEYS = [...IDX.keys()];
};
// Acha a rua oficial. Aceita erro de digitação e nome incompleto ("Agostinho", "Freei Vicente…")
// e, quando há mais de uma rua possível, prefere a do bairro que o cliente digitou.
window.ruaDe = (texto, bairro) => {
  const k = chave(texto); if (!k || !IDX) return null;
  const cand = new Map(); // id -> distância
  const add = (key, d) => { for (const id of IDX.get(key) || []) if (!cand.has(id) || cand.get(id) > d) cand.set(id, d); };
  const tentar = (kk, extra) => {
    if (!kk) return;
    if (IDX.has(kk)) add(kk, extra);
    if (kk.length < 4) return;
    const lim = Math.max(2, Math.floor(kk.length / 6));
    for (const c of KEYS) {
      if (kk.length >= 6 && c.length >= 6 && (c.includes(kk) || kk.includes(c))) add(c, extra + 1);
      else { const d = lev(kk, c); if (d <= lim) add(c, extra + d); }
    }
  };
  tentar(k, 0);
  // Sem a primeira palavra (ex.: "Freei Vicente Salvador" → "Vicente Salvador")
  const palavras = fold(texto).replace(TIPOS, ' ').trim().split(/\s+/);
  if (palavras.length > 2) tentar(chave(palavras.slice(1).join(' ')), 1);
  // Último recurso: compara palavra por palavra ("Geziel Pereira da Silva" = "Geziael Pereira da Silva").
  if (!cand.size) {
    const pe = palavrasDe(texto).filter(w => w.length >= 3 || /\d/.test(w));
    const parecida = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && lev(a, b) <= (Math.min(a.length, b.length) >= 7 ? 2 : 1));
    if (pe.length >= 2) for (const r of RUAS.values()) for (const pw of r.pal) {
      const ps = pw.filter(w => w.length >= 3 || /\d/.test(w)); if (ps.length < 2) continue;
      const bate = pe.filter(w => ps.some(v => parecida(w, v))).length;
      const nota = bate / Math.max(pe.length, ps.length);
      if (bate >= 2 && nota >= 0.66) { const d = 3 + Math.round((1 - nota) * 6); if (!cand.has(r.id) || cand.get(r.id) > d) cand.set(r.id, d); }
    }
  }
  if (!cand.size) return null;
  const bf = fold(bairro).replace(/^(JARDIM|JD|VILA|VL|BALNEARIO|PARQUE)\s+/, '');
  // "Curva do S" (nome antigo, não oficial) = Esmeralda e parte do Ribeirópolis
  const alvo = /CURVA/.test(bf) ? ['ESMERALDA', 'RIBEIROPOLIS'] : (bf ? [bf] : []);
  const noBairro = r => r.b.some(x => { const xb = fold(x); return alvo.some(a => a.includes(xb) || xb.includes(a)); });
  let best = null, bs = 1e9;
  for (const [id, d] of cand) { const r = RUAS.get(id); const sc = d - (noBairro(r) ? 3 : 0); if (sc < bs) { bs = sc; best = r; } }
  return best;
};
const pontos = (a, b) => {
  if (a.ruaRef && b.ruaRef && (a.longa || b.longa)) {
    // Avenida que corta vários bairros: só vale "mesma rua/vizinha" se for no mesmo trecho (mesmo setor).
    if (a.setor && a.setor === b.setor) {
      if (a.ruaRef.id === b.ruaRef.id) return [95, 'mesma avenida, mesmo trecho'];
      if (a.ruaRef.prox.has(b.ruaRef.id)) return [85, 'ruas próximas'];
      if (a.ruaRef.cruz.has(b.ruaRef.id)) return [70, 'ruas que se cruzam'];
    }
  } else if (a.ruaRef && b.ruaRef) {
    if (a.ruaRef.id === b.ruaRef.id) return [100, 'mesma rua'];
    if (a.ruaRef.prox.has(b.ruaRef.id)) return [85, 'ruas próximas'];
    if (a.ruaRef.cruz.has(b.ruaRef.id)) return [70, 'ruas que se cruzam'];
  }
  let r = (a.setor && a.setor === b.setor) ? [50, 'mesmo setor'] : ((a.setor && b.setor && LIG.get(par(a.setor, b.setor))) || [0, '']);
  // Quando os dois pedidos têm GPS, a distância real desempata: quanto mais perto, mais pontos.
  if (r[0] > 0 && a.lat && a.lng && b.lat && b.lng) {
    const d = distanciaM(a.lat, a.lng, b.lat, b.lng);
    if (d < 600) r = [Math.max(r[0], 75), r[1] + ' · ' + Math.round(d) + ' m'];
    else if (d < 1200) r = [r[0] + 8, r[1] + ' · ' + (d / 1000).toFixed(1) + ' km'];
    else if (d > 2500) r = [r[0] - 8, r[1] + ' · ' + (d / 1000).toFixed(1) + ' km'];
  }
  return r;
};
// Prepara um pedido do banco: rua oficial, setor e folga no prazo
// Avenidas que atravessam vários bairros: o trecho (setor) sai do bairro que o cliente informou.
const LONGAS = new Set(['diamantino-cruz-ferreira-mourao', 'doutor-roberto-de-almeida-vinhas-marginal', 'presidente-kennedy', 'presidente-castelo-branco-orla']);
const TRECHO = [[/NOVA MIRIM|ALOHA/, 'nova-mirim'], [/CURVA/, 'esmeralda'], [/ESMERALDA/, 'esmeralda'], [/RIBEIROPOLIS|JAPURA/, 'intermediaria'], [/SAMAMBAIA/, 'samambaia'], [/AMERICAS/, 'parque-das-americas'], [/MELVI/, 'melvi'], [/IMPERADOR/, 'imperador'], [/PRINCESA/, 'jardim-princesa'], [/\bREAL\b/, 'jardim-real'], [/CAICARA/, 'caicara'], [/MARACANA/, 'maracana'], [/MIRIM/, 'mirim'], [/OCIAN/, 'ocian'], [/TUPIRY|TUPIRI|CAIEIRAS/, 'tupiry'], [/\bTUPI\b/, 'tupi'], [/QUIETUDE/, 'quietude'], [/ANHANGUERA/, 'anhanguera']];
const trechoDe = bairro => { const b = fold(bairro); for (const [re, s] of TRECHO) if (re.test(b)) return s; return null; };
window.trechoDe = trechoDe;
window.pontos = pontos;
window.prepararPedido = p => {
  const ruaRef = ruaDe(p.rua, p.bairro);
  if (ruaRef && LONGAS.has(ruaRef.id)) {
    const t = trechoDe(p.bairro), prazo = new Date(p.criado).getTime() + (p.prazo_max || 59) * 60000;
    return { ...p, ruaRef, longa: true, trechoIncerto: !t, setor: t || ruaRef.s, prazo, folga: Math.round((prazo - Date.now() - 15 * 60000) / 60000) };
  }
  const prazo = new Date(p.criado).getTime() + (p.prazo_max || 59) * 60000;
  return { ...p, ruaRef, setor: ruaRef ? ruaRef.s : null, prazo, folga: Math.round((prazo - Date.now() - 15 * 60000) / 60000) };
};
// Sugere saídas a partir dos pedidos que ainda não estão em nenhuma saída
window.sugerirSaidas = fila => {
  fila = [...fila].sort((a, b) => a.folga - b.folga);
  const usado = new Set(), sug = [], esp = [], grande = fila.length >= 8;
  for (const p of fila) {
    if (usado.has(p.id)) continue;
    let m = null;
    for (const q of fila) { if (q === p || usado.has(q.id)) continue; const [pt, mot] = pontos(p, q); if (pt >= 18 && (!m || pt > m.pt || pt === m.pt && q.folga < m.q.folga)) m = { q, pt, mot }; }
    if (m && (m.pt >= 35 || p.folga <= 10)) {
      const g = [p, m.q]; usado.add(p.id); usado.add(m.q.id); let motivo = m.mot;
      if (grande) { let t = null; for (const q of fila) { if (usado.has(q.id)) continue; const v = Math.min(pontos(p, q)[0], pontos(m.q, q)[0]); if (v >= 45 && (!t || v > t.v)) t = { q, v }; } if (t) { g.push(t.q); usado.add(t.q.id); motivo += ' · fila grande: lote de 3'; } }
      sug.push({ grupo: g, motivo, urg: Math.min(...g.map(x => x.folga)) <= 5 });
    } else if (p.folga <= 10) { usado.add(p.id); sug.push({ grupo: [p], motivo: 'folga acabando e sem par próximo: sai sozinho', urg: true }); }
    else esp.push(p);
  }
  return { sug, esp };
};
window.nomeSetor = s => s ? (SETOR_NOME[s] || s) : 'sem setor';
window.distanciaM = (a, b, c, d) => { const R = 6371000, r = x => x * Math.PI / 180; const dl = r(c - a), dn = r(d - b); const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

// Taxa do motoboy por entrega, pelo setor da rua (ajuste os valores aqui).
window.TAXAS = {
  4: ['melvi', 'imperador', 'samambaia', 'parque-das-americas', 'esmeralda', 'intermediaria', 'ribeiropolis-fundao', 'ribeiropolis'],
  8: ['jardim-real', 'jardim-princesa', 'tupi', 'tupiry'],
  7: ['ocian', 'quietude']
};
window.TAXA_PADRAO = 6;
const TAXA_POR_SETOR = new Map(); for (const v in TAXAS) for (const s of TAXAS[v]) TAXA_POR_SETOR.set(s, +v);
// Quando a rua não foi reconhecida, tenta pelo bairro que o cliente digitou.
const TAXA_POR_BAIRRO = [[/REAL|PRINCESA|TUPIRY|TUPIRI|CAIEIRAS|\bTUPI\b/, 8], [/MELVI|IMPERADOR|SAMAMBAIA|AMERICAS|ESMERALDA|RIBEIROPOLIS|JAPURA|CURVA/, 4], [/OCIAN|QUIETUDE/, 7]];
window.taxaDe = p => {
  if (p.setor && TAXA_POR_SETOR.has(p.setor)) return { v: TAXA_POR_SETOR.get(p.setor), certo: true };
  if (p.setor) return { v: TAXA_PADRAO, certo: true };
  const b = fold(p.bairro); for (const [re, v] of TAXA_POR_BAIRRO) if (re.test(b)) return { v, certo: false };
  return { v: TAXA_PADRAO, certo: false };
};

// Apaga uma saída "por fora" lançada errado: tira o pedido das saídas (cancela a saída que ficar vazia) e apaga o pedido.
window.excluirPorFora = async id => {
  if (!String(id).startsWith('fora-')) return 'só dá para excluir pedido lançado por fora';
  const { data: ss } = await sb.from('saidas').select('id,pedidos').contains('pedidos', [id]);
  for (const s of (ss || [])) {
    const resto = s.pedidos.filter(x => x !== id);
    await sb.from('saidas').update(resto.length ? { pedidos: resto } : { pedidos: resto, status: 'cancelada' }).eq('id', s.id);
  }
  const { error } = await sb.from('pedidos').delete().eq('id', id).eq('por_fora', true);
  return error ? error.message : '';
};
// Botão que pede um segundo toque para confirmar (sem janela de alerta).
window.doisToques = (b, texto = 'Toque de novo para excluir') => {
  if (b.dataset.armado) return true;
  b.dataset.armado = '1'; const antes = b.textContent; b.textContent = texto; b.classList.add('perigo');
  setTimeout(() => { if (b.isConnected) { delete b.dataset.armado; b.textContent = antes; b.classList.remove('perigo'); } }, 4000);
  return false;
};
