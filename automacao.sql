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
