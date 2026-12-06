-- Pedido que voltou sem entregar + saída "por fora" (iFood que não está no Anota).
-- Rode uma vez no SQL Editor do Supabase (pode rodar de novo sem problema).
alter table saidas add column if not exists devolvidos text[] not null default '{}';  -- pedidos que voltaram sem entregar nessa viagem
alter table pedidos add column if not exists por_fora boolean not null default false;  -- lançado à mão na expedição
grant insert on pedidos to authenticated;
