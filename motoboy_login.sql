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
