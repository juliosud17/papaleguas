-- Sistema de expedição Papaleguas Pizza — esquema do banco (Supabase / Postgres)
-- Cole tudo no SQL Editor do Supabase e clique em Run. Pode rodar de novo sem problema.

create extension if not exists pgcrypto;

-- Configuração da loja (uma linha só)
create table if not exists loja (
  id int primary key default 1 check (id = 1),
  nome text not null default 'Papaleguas Pizza',
  lat double precision,
  lng double precision,
  raio_chegada_m int not null default 150
);
insert into loja (id) values (1) on conflict do nothing;

-- Equipe: pizzaiolos, forneiros, motoboys, expedição
create table if not exists funcionarios (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  papel text not null check (papel in ('pizzaiolo','forneiro','motoboy','expedicao')),
  pin_hash text,
  ativo boolean not null default true,
  criado timestamptz not null default now()
);

-- Esteiras (forno A pista 1, forno A pista 2, forno B pista 1, forno B pista 2)
create table if not exists esteiras (
  id int primary key,
  nome text not null,
  ativa boolean not null default true
);
insert into esteiras (id, nome, ativa) values
  (1, 'Forno A · pista 1', true), (2, 'Forno A · pista 2', true),
  (3, 'Forno B · pista 1', false), (4, 'Forno B · pista 2', false)
on conflict (id) do nothing;

-- Quem está em cada esteira em cada turno (para saber quem fez cada pizza)
create table if not exists turnos (
  id uuid primary key default gen_random_uuid(),
  esteira_id int not null references esteiras(id),
  pizzaiolo_id uuid references funcionarios(id),
  forneiro_id uuid references funcionarios(id),
  inicio timestamptz not null default now(),
  fim timestamptz
);
create index if not exists turnos_esteira_aberto on turnos (esteira_id) where fim is null;

-- Pedidos lidos do Anota AI pela extensão do Chrome (sem nome nem telefone do cliente)
create table if not exists pedidos (
  id text primary key,              -- _id do Anota AI
  num text,
  criado timestamptz not null,
  status_anota int,
  modo text,
  rua text, numero text, bairro text,
  lat double precision, lng double precision,
  pizzas int default 0,
  itens jsonb default '[]',
  prazo_max int default 59,
  visto timestamptz default now()
);
create index if not exists pedidos_criado on pedidos (criado desc);

-- v0.4: dados para o motoboy
alter table pedidos add column if not exists referencia text default '';
alter table pedidos add column if not exists telefone text;
alter table pedidos add column if not exists pagamento text default '';
alter table pedidos add column if not exists pago boolean default false;
alter table pedidos add column if not exists total numeric;


-- Saídas (lotes de entrega) e todo o caminho delas
create table if not exists saidas (
  id uuid primary key default gen_random_uuid(),
  criada timestamptz not null default now(),
  pedidos text[] not null,
  setores text[] default '{}',
  motivo text,
  esteira_id int references esteiras(id),
  status text not null default 'fila' check (status in ('fila','montando','forno','pronta','em_rota','concluida','cancelada')),
  pizzaiolo_id uuid references funcionarios(id),
  forneiro_id uuid references funcionarios(id),
  motoboy_id uuid references funcionarios(id),
  ts_montando timestamptz, ts_forno timestamptz, ts_pronta timestamptz,
  ts_atribuida timestamptz, ts_saiu timestamptz, ts_voltou timestamptz,
  ordem double precision not null default extract(epoch from now())
);
create index if not exists saidas_status on saidas (status);

-- Cada entrega dentro de uma saída (baixa do motoboy com GPS)
create table if not exists entregas (
  id uuid primary key default gen_random_uuid(),
  saida_id uuid not null references saidas(id) on delete cascade,
  pedido_id text not null,
  ts_entregue timestamptz not null default now(),
  lat double precision, lng double precision,
  unique (saida_id, pedido_id)
);

-- Fila de motoboys na pizzaria (ordem de chegada)
create table if not exists fila_motoboys (
  motoboy_id uuid primary key references funcionarios(id) on delete cascade,
  chegou_em timestamptz not null default now(),
  lat double precision, lng double precision
);

-- PIN do funcionário (guardado só como hash)
create or replace function definir_pin(p_id uuid, p_pin text) returns void
language sql security definer set search_path = public, extensions as $$
  update funcionarios set pin_hash = crypt(p_pin, gen_salt('bf')) where id = p_id;
$$;
create or replace function conferir_pin(p_id uuid, p_pin text) returns boolean
language sql security definer set search_path = public, extensions as $$
  select coalesce((select pin_hash = crypt(p_pin, pin_hash) from funcionarios where id = p_id and ativo), false);
$$;

-- Segurança: só aparelhos logados na conta da pizzaria leem e escrevem
do $$ declare t text; begin
  foreach t in array array['loja','funcionarios','esteiras','turnos','pedidos','saidas','entregas','fila_motoboys'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists equipe on %I', t);
    execute format('create policy equipe on %I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;
-- Permissões explícitas para a conta da pizzaria (projetos novos do Supabase não dão por padrão)
grant usage on schema public to authenticated;
grant select, insert, update, delete on loja, esteiras, turnos, pedidos, saidas, entregas, fila_motoboys to authenticated;
grant insert, update, delete on funcionarios to authenticated;
revoke select on funcionarios from authenticated, anon;
grant select (id, nome, papel, ativo, criado) on funcionarios to authenticated;
revoke execute on function definir_pin(uuid, text), conferir_pin(uuid, text) from public, anon;
grant execute on function definir_pin(uuid, text), conferir_pin(uuid, text) to authenticated;

-- Tempo real para as telas se atualizarem sozinhas
do $$ declare t text; begin
  foreach t in array array['pedidos','saidas','entregas','fila_motoboys','turnos','esteiras','funcionarios'] loop
    begin execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;


-- Login separado dos motoboys: só nome + PIN, sem a conta da pizzaria.
-- O celular do motoboy recebe uma "sessão" própria e só consegue mexer na fila dele e na saída dele.
-- Rode uma vez no SQL Editor do Supabase (pode rodar de novo sem problema).

alter table funcionarios add column if not exists falhas int not null default 0;
alter table funcionarios add column if not exists bloqueado_ate timestamptz;

create table if not exists motoboy_sessoes (
  token uuid primary key default gen_random_uuid(),
  motoboy_id uuid not null references funcionarios(id) on delete cascade,
  criada timestamptz not null default now(),
  expira timestamptz not null default now() + interval '20 hours'
);
alter table motoboy_sessoes enable row level security;  -- sem política: ninguém lê direto, só pelas funções abaixo
revoke all on motoboy_sessoes from anon, authenticated;

-- Quem está logado com este token (ou erro)
create or replace function mb_quem(p_token uuid) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid;
begin
  select s.motoboy_id into m from motoboy_sessoes s join funcionarios f on f.id = s.motoboy_id
   where s.token = p_token and s.expira > now() and f.ativo and f.papel = 'motoboy';
  if m is null then raise exception 'sessao_expirada'; end if;
  return m;
end $$;

-- Lista de nomes para a tela de entrada (só id e nome)
create or replace function mb_lista() returns table (id uuid, nome text)
language sql security definer set search_path = public, extensions as $$
  select id, nome from funcionarios where papel = 'motoboy' and ativo order by nome;
$$;

-- Entrar com nome + PIN. 5 erros seguidos bloqueiam aquele motoboy por 10 minutos.
create or replace function mb_entrar(p_id uuid, p_pin text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare f funcionarios; t uuid;
begin
  select * into f from funcionarios where id = p_id and papel = 'motoboy' and ativo;
  if f.id is null then return json_build_object('erro', 'Motoboy não encontrado.'); end if;
  if f.bloqueado_ate is not null and f.bloqueado_ate > now() then
    return json_build_object('erro', 'Muitas tentativas. Tente de novo às ' || to_char(f.bloqueado_ate at time zone 'America/Sao_Paulo', 'HH24:MI') || '.');
  end if;
  if f.pin_hash is null or f.pin_hash <> crypt(p_pin, f.pin_hash) then
    update funcionarios set falhas = case when falhas + 1 >= 5 then 0 else falhas + 1 end,
      bloqueado_ate = case when falhas + 1 >= 5 then now() + interval '10 minutes' else bloqueado_ate end
      where id = p_id;
    return json_build_object('erro', 'PIN não confere.');
  end if;
  update funcionarios set falhas = 0, bloqueado_ate = null where id = p_id;
  delete from motoboy_sessoes where expira < now();
  insert into motoboy_sessoes (motoboy_id) values (p_id) returning token into t;
  return json_build_object('token', t, 'nome', f.nome);
end $$;

create or replace function mb_sair(p_token uuid) returns void
language sql security definer set search_path = public, extensions as $$
  delete from motoboy_sessoes where token = p_token;
$$;

-- Tudo o que a tela do motoboy precisa: posição na fila, a saída dele e os pedidos dela.
create or replace function mb_estado(p_token uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); s saidas; pos int; r json;
begin
  select * into s from saidas where motoboy_id = m and status in ('pronta', 'em_rota') order by ts_atribuida desc nulls last limit 1;
  select n into pos from (select motoboy_id, row_number() over (order by chegou_em) n from fila_motoboys) x where x.motoboy_id = m;
  select json_build_object(
    'nome', (select nome from funcionarios where id = m),
    'loja', (select json_build_object('lat', lat, 'lng', lng, 'raio', raio_chegada_m) from loja where id = 1),
    'fila', pos,
    'chegou_em', (select chegou_em from fila_motoboys where motoboy_id = m),
    'saida', case when s.id is null then null else json_build_object('id', s.id, 'status', s.status) end,
    'pedidos', coalesce((select json_agg(json_build_object('id', p.id, 'num', p.num, 'rua', p.rua, 'numero', p.numero, 'bairro', p.bairro, 'lat', p.lat, 'lng', p.lng,
                 'pizzas', p.pizzas, 'referencia', p.referencia, 'telefone', p.telefone, 'pagamento', p.pagamento, 'pago', p.pago, 'total', p.total,
                 'entregue', exists (select 1 from entregas e where e.saida_id = s.id and e.pedido_id = p.id)) order by array_position(s.pedidos, p.id))
               from pedidos p where s.id is not null and p.id = any (s.pedidos)), '[]'::json)
  ) into r;
  return r;
end $$;

-- "Cheguei na pizzaria": confere a distância (se a loja tiver localização), fecha a saída que estava na rua e entra na fila.
create or replace function mb_cheguei(p_token uuid, p_lat double precision, p_lng double precision) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); l loja; d double precision;
begin
  select * into l from loja where id = 1;
  if l.lat is not null then
    if p_lat is null then return json_build_object('erro', 'Ative a localização do celular para entrar na fila.'); end if;
    d := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - l.lat) / 2), 2) + cos(radians(l.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - l.lng) / 2), 2)));
    if d > coalesce(l.raio_chegada_m, 150) then return json_build_object('erro', 'Você está a ' || round(d) || ' m da pizzaria. Chegue mais perto.'); end if;
  end if;
  update saidas set status = 'concluida', ts_voltou = now() where motoboy_id = m and status = 'em_rota';
  insert into fila_motoboys (motoboy_id, chegou_em, lat, lng) values (m, now(), p_lat, p_lng)
    on conflict (motoboy_id) do update set chegou_em = excluded.chegou_em, lat = excluded.lat, lng = excluded.lng;
  return json_build_object('ok', true);
end $$;

create or replace function mb_sair_fila(p_token uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin delete from fila_motoboys where motoboy_id = mb_quem(p_token); end $$;

create or replace function mb_peguei(p_token uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin update saidas set status = 'em_rota', ts_saiu = now() where motoboy_id = mb_quem(p_token) and status = 'pronta'; end $$;

create or replace function mb_entreguei(p_token uuid, p_pedido text, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); s saidas;
begin
  select * into s from saidas where motoboy_id = m and status = 'em_rota' and p_pedido = any (pedidos) limit 1;
  if s.id is null then raise exception 'pedido_nao_e_seu'; end if;
  insert into entregas (saida_id, pedido_id, lat, lng, ts_entregue) values (s.id, p_pedido, p_lat, p_lng, now())
    on conflict (saida_id, pedido_id) do nothing;
end $$;

-- Só essas funções ficam abertas para o celular do motoboy (sem a conta da pizzaria).
revoke execute on function mb_quem(uuid) from public, anon, authenticated;
grant execute on function mb_lista(), mb_entrar(uuid, text), mb_sair(uuid), mb_estado(uuid), mb_cheguei(uuid, double precision, double precision),
  mb_sair_fila(uuid), mb_peguei(uuid), mb_entreguei(uuid, text, double precision, double precision) to anon, authenticated;


-- Chegada por QR code + várias saídas por motoboy.
-- Rode uma vez no SQL Editor do Supabase (pode rodar de novo sem problema).

alter table loja add column if not exists chegada_qr boolean not null default true;  -- true = só entra na fila lendo o QR
alter table loja add column if not exists qr_codigo text;
alter table loja add column if not exists qr_anterior text;
alter table loja add column if not exists qr_em timestamptz;

-- Código do QR que está na tela da pizzaria. Troca sozinho a cada 60 s, então foto do QR não serve depois.
create or replace function qr_atual() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare l loja;
begin
  select * into l from loja where id = 1;
  if l.qr_codigo is null or l.qr_em is null or l.qr_em < now() - interval '60 seconds' then
    update loja set qr_anterior = qr_codigo, qr_codigo = encode(gen_random_bytes(9), 'hex'), qr_em = now() where id = 1 returning * into l;
  end if;
  return json_build_object('codigo', l.qr_codigo, 'troca_em', extract(epoch from (l.qr_em + interval '60 seconds')) * 1000);
end $$;
revoke execute on function qr_atual() from public, anon;
grant execute on function qr_atual() to authenticated;

-- Motoboy leu o QR: confere o código (o atual ou o anterior, até 2 min) e entra na fila.
create or replace function mb_cheguei_qr(p_token uuid, p_codigo text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); l loja;
begin
  select * into l from loja where id = 1;
  if coalesce(p_codigo, '') = '' or l.qr_em is null or l.qr_em < now() - interval '2 minutes'
     or p_codigo not in (coalesce(l.qr_codigo, '-'), coalesce(l.qr_anterior, '-')) then
    return json_build_object('erro', 'QR vencido. Leia de novo o QR da tela da pizzaria.');
  end if;
  update saidas set status = 'concluida', ts_voltou = now() where motoboy_id = m and status = 'em_rota';
  insert into fila_motoboys (motoboy_id, chegou_em) values (m, now())
    on conflict (motoboy_id) do update set chegou_em = excluded.chegou_em, lat = null, lng = null;
  return json_build_object('ok', true);
end $$;

-- Chegada pelo GPS só vale quando o QR estiver desligado.
create or replace function mb_cheguei(p_token uuid, p_lat double precision, p_lng double precision) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); l loja; d double precision;
begin
  select * into l from loja where id = 1;
  if l.chegada_qr then return json_build_object('erro', 'Leia o QR code da tela da pizzaria para entrar na fila.'); end if;
  if l.lat is not null then
    if p_lat is null then return json_build_object('erro', 'Ative a localização do celular para entrar na fila.'); end if;
    d := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - l.lat) / 2), 2) + cos(radians(l.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - l.lng) / 2), 2)));
    if d > coalesce(l.raio_chegada_m, 150) then return json_build_object('erro', 'Você está a ' || round(d) || ' m da pizzaria. Chegue mais perto.'); end if;
  end if;
  update saidas set status = 'concluida', ts_voltou = now() where motoboy_id = m and status = 'em_rota';
  insert into fila_motoboys (motoboy_id, chegou_em, lat, lng) values (m, now(), p_lat, p_lng)
    on conflict (motoboy_id) do update set chegou_em = excluded.chegou_em, lat = excluded.lat, lng = excluded.lng;
  return json_build_object('ok', true);
end $$;

-- Estado do motoboy juntando TODAS as saídas dele (a expedição pode dar mais de uma).
create or replace function mb_estado(p_token uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); pos int; r json;
begin
  select n into pos from (select motoboy_id, row_number() over (order by chegou_em) n from fila_motoboys) x where x.motoboy_id = m;
  with minhas as (
    select s.*, row_number() over (order by s.ts_atribuida nulls last, s.criada) ord from saidas s where s.motoboy_id = m and s.status in ('pronta', 'em_rota')
  ), itens as (
    select s.id sid, s.ord, array_position(s.pedidos, p.id) posi, p.*,
           exists (select 1 from entregas e where e.saida_id = s.id and e.pedido_id = p.id) entregue
      from minhas s join pedidos p on p.id = any (s.pedidos)
  )
  select json_build_object(
    'nome', (select nome from funcionarios where id = m),
    'loja', (select json_build_object('lat', lat, 'lng', lng, 'raio', raio_chegada_m, 'qr', chegada_qr) from loja where id = 1),
    'fila', pos,
    'chegou_em', (select chegou_em from fila_motoboys where motoboy_id = m),
    'saida', (select case when count(*) = 0 then null else json_build_object(
                 'id', string_agg(id::text, ',' order by ord),
                 'status', case when bool_or(status = 'pronta') then 'pronta' else 'em_rota' end,
                 'qtd', count(*)) end from minhas),
    'pedidos', coalesce((select json_agg(json_build_object('id', id, 'num', num, 'rua', rua, 'numero', numero, 'bairro', bairro, 'lat', lat, 'lng', lng,
                 'pizzas', pizzas, 'referencia', referencia, 'telefone', telefone, 'pagamento', pagamento, 'pago', pago, 'total', total,
                 'entregue', entregue) order by ord, posi) from itens), '[]'::json)
  ) into r;
  return r;
end $$;

grant execute on function mb_cheguei_qr(uuid, text), mb_cheguei(uuid, double precision, double precision), mb_estado(uuid) to anon, authenticated;


-- Piloto automático da expedição + mapa próprio de endereços.
-- Rode uma vez no SQL Editor do Supabase (pode rodar de novo sem problema).

-- 1) Chaves do piloto automático (valem para todos os aparelhos)
alter table loja add column if not exists auto_mandar boolean not null default false;
alter table loja add column if not exists auto_motoboy boolean not null default false;

-- Cria uma saída só se nenhum desses pedidos já estiver em outra saída (evita duplicar quando 2 telas estão abertas)
create or replace function criar_saida(p_pedidos text[], p_setores text[], p_motivo text, p_esteira int) returns uuid
language plpgsql security invoker set search_path = public, extensions as $$
declare novo uuid;
begin
  perform pg_advisory_xact_lock(4242);
  if exists (select 1 from saidas where status <> 'cancelada' and pedidos && p_pedidos) then return null; end if;
  insert into saidas (pedidos, setores, motivo, esteira_id) values (p_pedidos, p_setores, p_motivo, p_esteira) returning id into novo;
  return novo;
end $$;
revoke execute on function criar_saida(text[], text[], text, int) from public, anon;
grant execute on function criar_saida(text[], text[], text, int) to authenticated;

-- 2) Mapa de endereços: cada "Entreguei" com GPS ensina onde fica Rua + número.
create table if not exists enderecos (
  chave text primary key,
  lat double precision not null,
  lng double precision not null,
  n int not null default 1,
  atualizado timestamptz not null default now()
);
alter table enderecos enable row level security;
drop policy if exists equipe on enderecos;
create policy equipe on enderecos for select to authenticated using (true);
grant select on enderecos to authenticated;
alter table pedidos add column if not exists geo_origem text;  -- 'anota' (veio do cliente) ou 'memoria' (aprendido nas entregas)

-- "Rua São Lourenço" + "491" -> "SAOLOURENCO|491"
create or replace function chave_end(p_rua text, p_num text) returns text
language sql immutable as $$
  select case when coalesce(regexp_replace(p_num, '\D', '', 'g'), '') = '' or coalesce(p_rua, '') = '' then null else
    regexp_replace(regexp_replace(upper(translate(p_rua, 'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ', 'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN')),
      '^(RUA|R|AVENIDA|AV|ALAMEDA|AL|TRAVESSA|TV|ESTRADA|PRACA)\.?\s+', ''), '[^A-Z0-9]', '', 'g')
    || '|' || regexp_replace(p_num, '\D', '', 'g') end;
$$;

-- Pedido sem GPS: usa o ponto aprendido. Atualização da extensão sem GPS não apaga o ponto que já existe.
create or replace function pedidos_geo() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare e enderecos;
begin
  if new.lat is not null and new.lng is not null then
    if tg_op = 'INSERT' or old.lat is null or new.geo_origem is null then new.geo_origem := coalesce(new.geo_origem, 'anota'); end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.lat is not null then new.lat := old.lat; new.lng := old.lng; new.geo_origem := old.geo_origem; return new; end if;
  select * into e from enderecos where chave = chave_end(new.rua, new.numero);
  if e.chave is not null then new.lat := e.lat; new.lng := e.lng; new.geo_origem := 'memoria'; end if;
  return new;
end $$;
drop trigger if exists pedidos_geo on pedidos;
create trigger pedidos_geo before insert or update on pedidos for each row execute function pedidos_geo();

-- Aprende com o GPS do "Entreguei". Ponto a mais de 300 m do que já se sabe é ignorado (motoboy longe da porta).
create or replace function aprender_endereco(p_pedido text, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare p pedidos; k text; e enderecos; d double precision;
begin
  if p_lat is null or p_lng is null then return; end if;
  select * into p from pedidos where id = p_pedido;
  k := chave_end(p.rua, p.numero); if k is null then return; end if;
  select * into e from enderecos where chave = k;
  if e.chave is null then
    insert into enderecos (chave, lat, lng) values (k, p_lat, p_lng);
  else
    d := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - e.lat) / 2), 2) + cos(radians(e.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - e.lng) / 2), 2)));
    if d <= 300 or e.n < 2 then
      update enderecos set lat = (lat * least(n, 9) + p_lat) / (least(n, 9) + 1), lng = (lng * least(n, 9) + p_lng) / (least(n, 9) + 1), n = n + 1, atualizado = now() where chave = k;
    end if;
  end if;
  update pedidos set lat = p_lat, lng = p_lng, geo_origem = 'entrega' where id = p_pedido and lat is null;
end $$;
revoke execute on function aprender_endereco(text, double precision, double precision) from public, anon, authenticated;

-- "Entreguei" do motoboy agora também ensina o endereço
create or replace function mb_entreguei(p_token uuid, p_pedido text, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare m uuid := mb_quem(p_token); s saidas;
begin
  select * into s from saidas where motoboy_id = m and status = 'em_rota' and p_pedido = any (pedidos) limit 1;
  if s.id is null then raise exception 'pedido_nao_e_seu'; end if;
  insert into entregas (saida_id, pedido_id, lat, lng, ts_entregue) values (s.id, p_pedido, p_lat, p_lng, now())
    on conflict (saida_id, pedido_id) do nothing;
  perform aprender_endereco(p_pedido, p_lat, p_lng);
end $$;
grant execute on function mb_entreguei(uuid, text, double precision, double precision) to anon, authenticated;

-- Entregas antigas que já tinham GPS também entram no mapa
do $$ declare r record; begin
  if exists (select 1 from enderecos) then return; end if;
  for r in select pedido_id, lat, lng from entregas where lat is not null order by ts_entregue loop
    perform aprender_endereco(r.pedido_id, r.lat, r.lng);
  end loop;
end $$;

-- Telas se atualizam quando alguém liga/desliga o piloto automático ou o QR
do $$ begin alter publication supabase_realtime add table loja; exception when duplicate_object then null; end $$;
-- Pedido que voltou sem entregar + saída "por fora" (iFood que não está no Anota).
-- Rode uma vez no SQL Editor do Supabase (pode rodar de novo sem problema).
alter table saidas add column if not exists devolvidos text[] not null default '{}';  -- pedidos que voltaram sem entregar nessa viagem
alter table pedidos add column if not exists por_fora boolean not null default false;  -- lançado à mão na expedição
grant insert on pedidos to authenticated;
