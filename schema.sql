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
revoke select on funcionarios from authenticated, anon;
grant select (id, nome, papel, ativo, criado) on funcionarios to authenticated;
grant execute on function definir_pin(uuid, text), conferir_pin(uuid, text) to authenticated;

-- Tempo real para as telas se atualizarem sozinhas
do $$ declare t text; begin
  foreach t in array array['pedidos','saidas','entregas','fila_motoboys','turnos','esteiras','funcionarios'] loop
    begin execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null; end;
  end loop;
end $$;
