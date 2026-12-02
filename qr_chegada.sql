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
