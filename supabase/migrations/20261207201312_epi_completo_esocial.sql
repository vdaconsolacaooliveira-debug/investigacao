-- Colaborador: dados exigidos no S-2240
alter table public.colaboradores add column if not exists cpf text not null default '';
alter table public.colaboradores add column if not exists funcao_id uuid;
alter table public.colaboradores add column if not exists desligamento date;
alter table public.epis add column if not exists tipo text not null default '';
alter table public.epis add column if not exists estoque_minimo int not null default 0;
alter table public.unidades add column if not exists insc_tipo int not null default 1;   -- 1 CNPJ, 3 CAEPF, 4 CNO
alter table public.unidades add column if not exists insc_numero text not null default '';

-- Funções (ou GHE): atividades, kit de EPI e agentes nocivos
create table public.funcoes (
  id uuid primary key default gen_random_uuid(),
  nome text not null, cbo text not null default '', setor text not null default '',
  atividades text not null default '', ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table public.colaboradores add constraint colaboradores_funcao_fk foreign key (funcao_id) references public.funcoes(id) on delete set null;
create index on public.colaboradores (funcao_id);
create table public.funcao_epis (
  funcao_id uuid not null references public.funcoes(id) on delete cascade,
  epi_id uuid not null references public.epis(id) on delete cascade,
  quantidade int not null default 1,
  primary key (funcao_id, epi_id)
);
create index on public.funcao_epis (epi_id);
create table public.funcao_riscos (
  id uuid primary key default gen_random_uuid(),
  funcao_id uuid not null references public.funcoes(id) on delete cascade,
  cod_agente text not null,              -- Tabela 24 do eSocial (ex.: 01.01.001 ruído)
  descricao text not null default '',
  tp_aval int not null default 2 check (tp_aval in (1,2)),   -- 1 quantitativo, 2 qualitativo
  intensidade numeric, limite numeric, un_med int, tecnica text not null default '',
  utiliza_epc int not null default 0 check (utiliza_epc in (0,1,2)), epc_eficaz boolean,
  utiliza_epi int not null default 2 check (utiliza_epi in (0,1,2)), epi_eficaz boolean default true,
  epis uuid[] not null default '{}',     -- EPIs que neutralizam este agente (CA vai no S-2240)
  ordem int not null default 0, criado_em timestamptz not null default now()
);
create index on public.funcao_riscos (funcao_id);

-- Estoque de EPI por unidade (entrada, saída por entrega, devolução, ajuste)
create table public.epi_movimentos (
  id uuid primary key default gen_random_uuid(),
  epi_id uuid not null references public.epis(id),
  unidade text references public.unidades(sigla),
  tipo text not null check (tipo in ('entrada','saida','devolucao','ajuste','descarte')),
  quantidade int not null, data date not null default current_date,
  entrega_id uuid references public.entregas_epi(id) on delete cascade,
  obs text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now()
);
create index on public.epi_movimentos (epi_id);
create index on public.epi_movimentos (entrega_id);
create index on public.epi_movimentos (criado_por);
create index on public.epi_movimentos (unidade);

-- Devolução / troca: o item devolvido sai da posse do colaborador
create table public.devolucoes_epi (
  id uuid primary key default gen_random_uuid(),
  colaborador_id uuid not null references public.colaboradores(id),
  epi_id uuid references public.epis(id),
  epi_nome text not null default '', ca text not null default '',
  quantidade int not null default 1, data date not null default current_date,
  motivo text not null default '', destino text not null default 'descarte' check (destino in ('descarte','estoque','higienizacao')),
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now()
);
create index on public.devolucoes_epi (colaborador_id);
create index on public.devolucoes_epi (epi_id);
create index on public.devolucoes_epi (criado_por);

-- Configuração geral (empregador e responsável pelos registros ambientais do S-2240)
create table public.configuracao (
  chave text primary key, valor jsonb not null default '{}', atualizado_em timestamptz not null default now()
);
insert into public.configuracao (chave, valor) values ('esocial', '{"tpInsc":1,"nrInsc":"","respCpf":"","respIdeOC":4,"respDscOC":"","respNrOC":"","respUfOC":"MG","tpAmb":1}') on conflict do nothing;

-- Entrega: unidade do estoque e saída automática
alter table public.entregas_epi add column if not exists unidade text references public.unidades(sigla);
create or replace function public.baixar_estoque_entrega()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare it jsonb;
begin
  for it in select * from jsonb_array_elements(new.itens) loop
    if (it->>'epi_id') is not null then
      insert into public.epi_movimentos (epi_id, unidade, tipo, quantidade, data, entrega_id, criado_por)
      values ((it->>'epi_id')::uuid, new.unidade, 'saida', coalesce((it->>'qtd')::int, 1), new.data, new.id, new.entregue_por);
    end if;
  end loop;
  return null;
end $fn$;
create trigger baixar_estoque_entrega after insert on public.entregas_epi
  for each row execute function public.baixar_estoque_entrega();

create or replace function public.devolver_ao_estoque()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  new.criado_por := coalesce(auth.uid(), new.criado_por);
  if new.destino = 'estoque' and new.epi_id is not null then
    insert into public.epi_movimentos (epi_id, unidade, tipo, quantidade, data, obs, criado_por)
    values (new.epi_id, (select unidade from public.colaboradores where id = new.colaborador_id), 'devolucao', new.quantidade, new.data,
            'Devolução de ' || coalesce((select nome from public.colaboradores where id = new.colaborador_id), ''), new.criado_por);
  end if;
  return new;
end $fn$;
create trigger devolver_ao_estoque before insert on public.devolucoes_epi
  for each row execute function public.devolver_ao_estoque();

create or replace view public.epi_saldo with (security_invoker = true) as
  select epi_id, unidade,
         sum(case when tipo in ('entrada','devolucao') then quantidade when tipo in ('saida','descarte') then -quantidade else quantidade end)::int as saldo
  from public.epi_movimentos group by epi_id, unidade;

-- RLS
alter table public.funcoes enable row level security;
alter table public.funcao_epis enable row level security;
alter table public.funcao_riscos enable row level security;
alter table public.epi_movimentos enable row level security;
alter table public.devolucoes_epi enable row level security;
alter table public.configuracao enable row level security;
create policy fun_ver on public.funcoes for select to authenticated using (privado.eh_ativo());
create policy fun_ins on public.funcoes for insert to authenticated with check (privado.eh_ativo());
create policy fun_upd on public.funcoes for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy fe_ver on public.funcao_epis for select to authenticated using (privado.eh_ativo());
create policy fe_ins on public.funcao_epis for insert to authenticated with check (privado.eh_ativo());
create policy fe_upd on public.funcao_epis for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy fe_del on public.funcao_epis for delete to authenticated using (privado.eh_ativo());
create policy fr_ver on public.funcao_riscos for select to authenticated using (privado.eh_ativo());
create policy fr_ins on public.funcao_riscos for insert to authenticated with check (privado.eh_ativo());
create policy fr_upd on public.funcao_riscos for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy fr_del on public.funcao_riscos for delete to authenticated using (privado.eh_ativo());
create policy mov_ver on public.epi_movimentos for select to authenticated using (privado.eh_ativo());
create policy mov_ins on public.epi_movimentos for insert to authenticated with check (privado.eh_ativo() and entrega_id is null and tipo in ('entrada','ajuste','descarte'));
create policy mov_del on public.epi_movimentos for delete to authenticated using (privado.eh_admin() and entrega_id is null);
create policy dev_ver on public.devolucoes_epi for select to authenticated using (privado.eh_ativo());
create policy dev_ins on public.devolucoes_epi for insert to authenticated with check (privado.eh_ativo());
create policy dev_del on public.devolucoes_epi for delete to authenticated using (privado.eh_admin());
create policy cfg_ver on public.configuracao for select to authenticated using (privado.eh_ativo());
create policy cfg_upd on public.configuracao for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
create policy cfg_ins on public.configuracao for insert to authenticated with check (privado.eh_admin());

-- Histórico
do $$ declare t text; begin
  foreach t in array array['funcoes','funcao_riscos','epi_movimentos','devolucoes_epi'] loop
    execute format('create trigger log_%1$s after insert or update or delete on public.%1$s for each row execute function public.log_modulos()', t);
  end loop;
end $$;
create or replace function public.log_modulos()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare o jsonb; n jsonb; r jsonb; rot text; ac text; mud jsonb;
  ign text[] := array['id','criado_em','atualizado_em','atualizado_por','criado_por','criado_por_nome','sequencia','ano','senha','entregue_por','entregue_por_nome','validado_em','termo','modelo_id','extintor_id','colaborador_id','ordem','funcao_id','epi_id','entrega_id','epis'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  r := coalesce(n, o);
  rot := case tg_table_name
    when 'checklist_modelos' then (r->>'nr') || ' — ' || (r->>'titulo')
    when 'checklist_itens' then left(r->>'texto', 80) || ' (' || coalesce((select nr from checklist_modelos where id = (r->>'modelo_id')::uuid), '?') || ')'
    when 'inspecoes' then r->>'numero'
    when 'extintores' then 'Extintor ' || (r->>'codigo')
    when 'extintor_eventos' then 'Extintor ' || coalesce((select codigo from extintores where id = (r->>'extintor_id')::uuid), '?') || ' — ' || (r->>'tipo')
    when 'entregas_epi' then 'Entrega de EPI — ' || coalesce((select nome from colaboradores where id = (r->>'colaborador_id')::uuid), '?')
    when 'devolucoes_epi' then 'Devolução de EPI — ' || coalesce((select nome from colaboradores where id = (r->>'colaborador_id')::uuid), '?') || ': ' || (r->>'epi_nome')
    when 'epi_movimentos' then 'Estoque — ' || coalesce((select nome from epis where id = (r->>'epi_id')::uuid), '?') || ' (' || (r->>'tipo') || ' ' || (r->>'quantidade') || ')'
    when 'funcao_riscos' then 'Agente ' || (r->>'cod_agente') || ' — ' || coalesce((select nome from funcoes where id = (r->>'funcao_id')::uuid), '?')
    else r->>'nome' end;
  if tg_op = 'INSERT' then ac := 'criou'; mud := privado.diferencas('{}'::jsonb, n - 'itens', '', ign);
  elsif tg_op = 'DELETE' then ac := 'excluiu'; mud := '[]'::jsonb;
  else
    mud := privado.diferencas(o - 'itens', n - 'itens', '', ign);
    if (o->'itens') is distinct from (n->'itens') then
      mud := mud || jsonb_build_array(jsonb_build_object('campo', 'Itens', 'de', '', 'para', 'alterados'));
    end if;
    ac := case when (o ? 'ativo') and (o->>'ativo')::boolean and not (n->>'ativo')::boolean then 'excluiu' else 'alterou' end;
  end if;
  if ac <> 'alterou' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, r->>'id', rot, ac, mud);
  end if;
  return null;
end $fn$;

revoke execute on function public.baixar_estoque_entrega(), public.devolver_ao_estoque(), public.log_modulos() from public, anon, authenticated;