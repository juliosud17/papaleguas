-- Atualização: motoboy se cadastra sozinho (QR code) e recebe aviso no celular com a tela apagada.
-- Cole tudo no SQL Editor do Supabase e clique em Run. Pode rodar de novo sem problema.

create extension if not exists pgcrypto;
create extension if not exists pg_net;

-- Código da pizzaria usado no QR code de cadastro
alter table loja add column if not exists codigo_convite text;
update loja set codigo_convite = upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6)) where id = 1 and codigo_convite is null;

-- Dados do motoboy: telefone, aprovação, aparelho conectado
alter table funcionarios add column if not exists telefone text;
alter table funcionarios add column if not exists pendente boolean not null default false;
alter table funcionarios add column if not exists token_hash text;
alter table funcionarios add column if not exists pin_erros int not null default 0;
create unique index if not exists funcionarios_tel_motoboy on funcionarios (telefone) where papel = 'motoboy' and telefone is not null;

-- Marca quando o aviso da saída foi mandado (para não avisar duas vezes)
alter table saidas add column if not exists ts_avisado timestamptz;

-- Inscrições de notificação de cada celular (só o servidor lê)
create table if not exists push_inscricoes (
  endpoint text primary key,
  motoboy_id uuid not null references funcionarios(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  criado timestamptz not null default now()
);
alter table push_inscricoes enable row level security;

-- As telas da pizzaria veem telefone e pendência, mas nunca PIN nem token
revoke select on funcionarios from authenticated, anon;
grant select (id, nome, papel, ativo, criado, telefone, pendente) on funcionarios to authenticated;

-- Trocar PIN zera as tentativas erradas
create or replace function definir_pin(p_id uuid, p_pin text) returns void
language sql security definer set search_path = public, extensions as $$
  update funcionarios set pin_hash = crypt(p_pin, gen_salt('bf')), pin_erros = 0 where id = p_id;
$$;

-- ---------- Funções do celular do motoboy (não precisam da conta da pizzaria) ----------
create or replace function _motoboy(p_token text) returns funcionarios
language plpgsql stable security definer set search_path = public, extensions as $$
declare v funcionarios;
begin
  if p_token is null or length(p_token) < 20 then return null; end if;
  select * into v from funcionarios where papel = 'motoboy' and token_hash = encode(digest(p_token, 'sha256'), 'hex');
  return v;
end $$;
revoke execute on function _motoboy(text) from public, anon, authenticated;

-- Cadastro novo (precisa do código do QR), ou entrar de novo com o mesmo telefone + PIN
create or replace function mb_cadastrar(p_codigo text, p_nome text, p_telefone text, p_pin text) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v_codigo text; v funcionarios;
  v_tel text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_tok text := encode(gen_random_bytes(24), 'hex');
begin
  select codigo_convite into v_codigo from loja where id = 1;
  if length(v_tel) < 10 then raise exception 'Digite o telefone com DDD.'; end if;
  if coalesce(p_pin, '') !~ '^\d{4,6}$' then raise exception 'O PIN precisa ter de 4 a 6 números.'; end if;
  select * into v from funcionarios where papel = 'motoboy' and telefone = v_tel;
  if found then
    if v.pin_erros >= 5 then return json_build_object('erro', 'PIN bloqueado por muitas tentativas. Peça para a expedição criar um PIN novo.'); end if;
    if v.pin_hash is null or v.pin_hash <> crypt(p_pin, v.pin_hash) then
      update funcionarios set pin_erros = pin_erros + 1 where id = v.id;
      return json_build_object('erro', 'Esse telefone já tem cadastro e o PIN não confere.');
    end if;
    update funcionarios set token_hash = encode(digest(v_tok, 'sha256'), 'hex'), pin_erros = 0 where id = v.id;
  else
    if v_codigo is null or upper(trim(coalesce(p_codigo, ''))) <> v_codigo then raise exception 'Código da pizzaria errado. Leia o QR code da pizzaria de novo.'; end if;
    if length(trim(coalesce(p_nome, ''))) < 2 then raise exception 'Digite seu nome.'; end if;
    insert into funcionarios (nome, papel, telefone, pin_hash, ativo, pendente, token_hash)
    values (trim(p_nome), 'motoboy', v_tel, crypt(p_pin, gen_salt('bf')), false, true, encode(digest(v_tok, 'sha256'), 'hex'));
  end if;
  return json_build_object('token', v_tok);
end $$;

-- Tudo o que a tela do motoboy precisa mostrar
create or replace function mb_estado(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare v funcionarios; l loja; f fila_motoboys; s saidas; v_pos int;
begin
  v := _motoboy(p_token);
  if v.id is null then return json_build_object('erro', 'sem_cadastro'); end if;
  if v.pendente or not v.ativo then return json_build_object('nome', v.nome, 'pendente', v.pendente, 'ativo', v.ativo); end if;
  select * into l from loja where id = 1;
  select * into f from fila_motoboys where motoboy_id = v.id;
  if f.motoboy_id is not null then select count(*) + 1 into v_pos from fila_motoboys where chegou_em < f.chegou_em; end if;
  select * into s from saidas where motoboy_id = v.id and status in ('pronta', 'em_rota') order by ts_atribuida desc nulls last limit 1;
  return json_build_object(
    'nome', v.nome, 'pendente', false, 'ativo', true,
    'loja', json_build_object('lat', l.lat, 'lng', l.lng, 'raio', l.raio_chegada_m),
    'fila', case when f.motoboy_id is null then null else json_build_object('pos', v_pos, 'chegou_em', f.chegou_em) end,
    'saida', case when s.id is null then null else json_build_object('id', s.id, 'status', s.status) end,
    'pedidos', coalesce((select json_agg(json_build_object('id', p.id, 'num', p.num, 'rua', p.rua, 'numero', p.numero, 'bairro', p.bairro, 'lat', p.lat, 'lng', p.lng, 'pizzas', p.pizzas) order by array_position(s.pedidos, p.id)) from pedidos p where p.id = any(s.pedidos)), '[]'::json),
    'entregues', coalesce((select json_agg(e.pedido_id) from entregas e where e.saida_id = s.id), '[]'::json)
  );
end $$;

-- "Cheguei": confere o GPS, fecha a saída anterior e entra no fim da fila
create or replace function mb_cheguei(p_token text, p_lat double precision, p_lng double precision) returns json
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v funcionarios; l loja; d double precision;
begin
  v := _motoboy(p_token);
  if v.id is null or v.pendente or not v.ativo then raise exception 'Cadastro não liberado.'; end if;
  select * into l from loja where id = 1;
  if l.lat is not null then
    if p_lat is null then return json_build_object('erro', 'Ative a localização do celular para entrar na fila.'); end if;
    d := 2 * 6371000 * asin(sqrt(sin(radians(p_lat - l.lat) / 2) ^ 2 + cos(radians(l.lat)) * cos(radians(p_lat)) * sin(radians(p_lng - l.lng) / 2) ^ 2));
    if d > coalesce(l.raio_chegada_m, 150) then return json_build_object('erro', 'Você está a ' || round(d) || ' m da pizzaria. Chegue mais perto.'); end if;
  end if;
  update saidas set status = 'concluida', ts_voltou = now() where motoboy_id = v.id and status = 'em_rota';
  insert into fila_motoboys (motoboy_id, chegou_em, lat, lng) values (v.id, now(), p_lat, p_lng)
  on conflict (motoboy_id) do update set chegou_em = excluded.chegou_em, lat = excluded.lat, lng = excluded.lng;
  return json_build_object('ok', true);
end $$;

create or replace function mb_sair_fila(p_token text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v funcionarios;
begin
  v := _motoboy(p_token); if v.id is null then raise exception 'Sem cadastro.'; end if;
  delete from fila_motoboys where motoboy_id = v.id;
end $$;

create or replace function mb_peguei(p_token text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v funcionarios;
begin
  v := _motoboy(p_token); if v.id is null then raise exception 'Sem cadastro.'; end if;
  update saidas set status = 'em_rota', ts_saiu = now() where motoboy_id = v.id and status = 'pronta';
end $$;

create or replace function mb_entreguei(p_token text, p_pedido text, p_lat double precision, p_lng double precision) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v funcionarios; s saidas;
begin
  v := _motoboy(p_token); if v.id is null then raise exception 'Sem cadastro.'; end if;
  select * into s from saidas where motoboy_id = v.id and status = 'em_rota' and p_pedido = any(pedidos) limit 1;
  if s.id is null then raise exception 'Esse pedido não está com você.'; end if;
  insert into entregas (saida_id, pedido_id, lat, lng, ts_entregue) values (s.id, p_pedido, p_lat, p_lng, now())
  on conflict (saida_id, pedido_id) do update set lat = excluded.lat, lng = excluded.lng, ts_entregue = excluded.ts_entregue;
end $$;

-- Guarda a inscrição de notificação deste celular
create or replace function mb_push(p_token text, p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v funcionarios;
begin
  v := _motoboy(p_token); if v.id is null then raise exception 'Sem cadastro.'; end if;
  if p_endpoint !~ '^https://' then raise exception 'Inscrição inválida.'; end if;
  insert into push_inscricoes (endpoint, motoboy_id, p256dh, auth) values (p_endpoint, v.id, p_p256dh, p_auth)
  on conflict (endpoint) do update set motoboy_id = excluded.motoboy_id, p256dh = excluded.p256dh, auth = excluded.auth, criado = now();
end $$;

-- Desconecta este celular (para trocar de motoboy no aparelho)
create or replace function mb_sair(p_token text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v funcionarios;
begin
  v := _motoboy(p_token); if v.id is null then return; end if;
  update funcionarios set token_hash = null where id = v.id;
  delete from push_inscricoes where motoboy_id = v.id;
end $$;

grant execute on function mb_cadastrar(text, text, text, text), mb_estado(text), mb_cheguei(text, double precision, double precision),
  mb_sair_fila(text), mb_peguei(text), mb_entreguei(text, text, double precision, double precision),
  mb_push(text, text, text, text), mb_sair(text) to anon, authenticated;

-- ---------- Aviso no celular quando a saída é entregue a um motoboy ----------
create or replace function saidas_aviso() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.motoboy_id is distinct from old.motoboy_id then new.ts_avisado := null; end if;
  if new.motoboy_id is not null and new.status = 'pronta' and new.ts_avisado is null
     and (new.motoboy_id is distinct from old.motoboy_id or old.status is distinct from 'pronta') then
    perform net.http_post(
      url := 'https://sooowsqkbxpknruwyagy.supabase.co/functions/v1/avisar-motoboy',
      body := jsonb_build_object('saida_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  end if;
  return new;
end $$;
drop trigger if exists saidas_aviso on saidas;
create trigger saidas_aviso before update on saidas for each row execute function saidas_aviso();
