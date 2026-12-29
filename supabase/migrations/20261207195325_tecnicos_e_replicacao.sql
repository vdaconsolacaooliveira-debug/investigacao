-- ── Unidades que faltavam (resumo de responsabilidades enviado em 07/12) ──
insert into public.unidades (sigla, nome, complexo, ordem) values
  ('FRC', 'Fábrica de Ração Chuá',        'Chuá',      12),
  ('FRB', 'Fábrica de Ração Bom Retiro',  'Chuá',      13),
  ('FSZ', 'Faz. São Zeferino',            'São João',  14),
  ('GSR', 'Granjas São Romão',            'São Romão', 15)
on conflict (sigla) do nothing;

-- ── Técnicos de segurança e as unidades de cada um ──
create table if not exists public.tecnicos (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null,
  perfil_id uuid references public.perfis(id) on delete set null,
  ativo     boolean not null default true,
  criado_em timestamptz not null default now()
);
create index if not exists tecnicos_perfil on public.tecnicos (perfil_id);

create table if not exists public.tecnico_unidades (
  tecnico_id uuid not null references public.tecnicos(id) on delete cascade,
  unidade    text not null references public.unidades(sigla),
  primary key (tecnico_id, unidade)
);
create index if not exists tecnico_unidades_unidade on public.tecnico_unidades (unidade);

alter table public.tecnicos enable row level security;
alter table public.tecnico_unidades enable row level security;
drop policy if exists tec_ver on public.tecnicos;
create policy tec_ver on public.tecnicos for select to authenticated using (true);
drop policy if exists tec_ins on public.tecnicos;
create policy tec_ins on public.tecnicos for insert to authenticated with check (privado.eh_admin());
drop policy if exists tec_upd on public.tecnicos;
create policy tec_upd on public.tecnicos for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
drop policy if exists tu_ver on public.tecnico_unidades;
create policy tu_ver on public.tecnico_unidades for select to authenticated using (true);
drop policy if exists tu_ins on public.tecnico_unidades;
create policy tu_ins on public.tecnico_unidades for insert to authenticated with check (privado.eh_admin());
drop policy if exists tu_del on public.tecnico_unidades;
create policy tu_del on public.tecnico_unidades for delete to authenticated using (privado.eh_admin());

-- Nomes trocados por fictícios nesta cópia (repositório público); no banco em uso estão os reais.
-- Carga inicial, ligando ao usuário do sistema quando o nome é único
do $$
declare
  t record;
  tid uuid;
  pid uuid;
begin
  if exists (select 1 from public.tecnicos) then return; end if;
  for t in select * from (values
    ('Técnico A', 'técnico a%', array['FCH','GCH','FRC','FBR','GBR','FRB']),
    ('Técnico B', 'técnico b%', array['FSJ','FSZ']),
    ('Técnico C', 'técnico c%', array['GSJ']),
    ('Técnico D', 'técnico d%', array['FST','FSF','GSR'])
  ) as x(nome, padrao, uns) loop
    pid := null;
    if (select count(*) from public.perfis where lower(nome) like t.padrao) = 1 then
      select id into pid from public.perfis where lower(nome) like t.padrao;
    end if;
    insert into public.tecnicos (nome, perfil_id) values (t.nome, pid) returning id into tid;
    insert into public.tecnico_unidades (tecnico_id, unidade) select tid, u from unnest(t.uns) u;
  end loop;
end $$;

-- ── Ações replicadas: uma cópia por técnico, com status próprio ──
create table if not exists public.acoes_replicadas (
  id            uuid primary key default gen_random_uuid(),
  relatorio_id  uuid not null references public.relatorios(id) on delete cascade,
  acao_id       text not null,
  acao          text not null default '',
  prazo         text not null default '',
  origem_numero text not null default '',
  tecnico_id    uuid not null references public.tecnicos(id),
  tecnico_nome  text not null default '',
  status        text not null default 'pendente' check (status in ('pendente','andamento','concluida','cancelada')),
  concluida_em  date,
  obs           text not null default '',
  criado_por    uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em     timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em timestamptz not null default now(),
  unique (relatorio_id, acao_id, tecnico_id)
);
create index if not exists acoes_rep_tecnico on public.acoes_replicadas (tecnico_id);
create index if not exists acoes_rep_criado_por on public.acoes_replicadas (criado_por);
create index if not exists acoes_rep_atualizado_por on public.acoes_replicadas (atualizado_por);

create or replace function privado.dono_relatorio(rid uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from public.relatorios r where r.id = rid
                 and (r.responsavel = auth.uid() or privado.eh_admin()));
$fn$;
create or replace function privado.sou_tecnico(tid uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from public.tecnicos t where t.id = tid and t.perfil_id = auth.uid());
$fn$;

alter table public.acoes_replicadas enable row level security;
drop policy if exists rep_ver on public.acoes_replicadas;
create policy rep_ver on public.acoes_replicadas for select to authenticated
  using (privado.eh_ativo() and (privado.dono_relatorio(relatorio_id) or privado.sou_tecnico(tecnico_id)));
drop policy if exists rep_ins on public.acoes_replicadas;
create policy rep_ins on public.acoes_replicadas for insert to authenticated
  with check (privado.eh_ativo() and privado.dono_relatorio(relatorio_id));
drop policy if exists rep_upd on public.acoes_replicadas;
create policy rep_upd on public.acoes_replicadas for update to authenticated
  using (privado.eh_ativo() and (privado.dono_relatorio(relatorio_id) or privado.sou_tecnico(tecnico_id)))
  with check (privado.eh_ativo() and (privado.dono_relatorio(relatorio_id) or privado.sou_tecnico(tecnico_id)));
drop policy if exists rep_del on public.acoes_replicadas;
create policy rep_del on public.acoes_replicadas for delete to authenticated
  using (privado.eh_ativo() and privado.dono_relatorio(relatorio_id));

-- O técnico designado só mexe no status e na observação da cópia dele
create or replace function public.ajustar_replica()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then
    select nome into new.tecnico_nome from public.tecnicos where id = new.tecnico_id;
    select numero into new.origem_numero from public.relatorios where id = new.relatorio_id;
    new.criado_por := coalesce(auth.uid(), new.criado_por);
  else
    if not privado.dono_relatorio(old.relatorio_id) then
      new.relatorio_id := old.relatorio_id; new.acao_id := old.acao_id; new.acao := old.acao;
      new.prazo := old.prazo; new.tecnico_id := old.tecnico_id; new.tecnico_nome := old.tecnico_nome;
    end if;
    new.criado_por := old.criado_por; new.criado_em := old.criado_em;
    select numero into new.origem_numero from public.relatorios where id = new.relatorio_id;
  end if;
  if new.status = 'concluida' then
    new.concluida_em := coalesce(new.concluida_em, current_date);
  else
    new.concluida_em := null;
  end if;
  new.atualizado_por := auth.uid();
  new.atualizado_em := now();
  return new;
end;
$fn$;
drop trigger if exists ajustar_replica on public.acoes_replicadas;
create trigger ajustar_replica before insert or update on public.acoes_replicadas
  for each row execute function public.ajustar_replica();

-- ── Histórico ──
create or replace function public.log_cadastros()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  rot text; mud jsonb; ac text;
  o jsonb;
  n jsonb;
  nomes jsonb := '{"categoria":"Categoria","parte_corpo":"Parte do corpo","tipo_lesao":"Tipo de lesão","tipo_contato":"Tipo de contato"}';
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_table_name = 'ishikawa_itens' then
    rot := coalesce(n->>'texto', o->>'texto') || ' (' ||
           coalesce((select nome from ishikawa_grupos where id = coalesce(n->>'grupo_id', o->>'grupo_id')::uuid), '?') || ')';
  elsif tg_table_name = 'opcoes_lista' then
    rot := coalesce(n->>'texto', o->>'texto') || ' (' || coalesce(nomes ->> coalesce(n->>'lista', o->>'lista'), '?') || ')';
  elsif tg_table_name = 'tecnico_unidades' then
    rot := coalesce((select nome from tecnicos where id = coalesce(n->>'tecnico_id', o->>'tecnico_id')::uuid), '?') || ' — ' ||
           coalesce((select nome from unidades where sigla = coalesce(n->>'unidade', o->>'unidade')), coalesce(n->>'unidade', o->>'unidade'));
  elsif tg_table_name = 'acoes_replicadas' then
    rot := coalesce(n->>'origem_numero', o->>'origem_numero') || ' → ' || coalesce(n->>'tecnico_nome', o->>'tecnico_nome') || ': ' ||
           left(coalesce(n->>'acao', o->>'acao'), 80);
  else
    rot := coalesce(n->>'nome', o->>'nome');
  end if;
  if tg_op = 'INSERT' then
    ac := 'criou';
    mud := privado.diferencas('{}'::jsonb, n, '', array['id','criado_em','grupo_id','ordem','lista','tecnico_id','relatorio_id','acao_id','criado_por','atualizado_por','atualizado_em','origem_numero','tecnico_nome','perfil_id']);
  elsif tg_op = 'DELETE' then
    ac := 'excluiu'; mud := '[]'::jsonb;
  else
    mud := privado.diferencas(o, n, '', array['id','criado_em','atualizado_em','atualizado_por','origem_numero']);
    if (o ? 'ativo') and (o->>'ativo')::boolean and not coalesce((n->>'ativo')::boolean, true) then
      ac := 'excluiu'; mud := '[]'::jsonb;
    else
      ac := 'alterou';
    end if;
  end if;
  if ac <> 'alterou' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, coalesce(n->>'id', o->>'id', n->>'sigla', o->>'sigla', n->>'tecnico_id', o->>'tecnico_id'), rot, ac, mud);
  end if;
  return null;
end;
$fn$;

drop trigger if exists log_tecnicos on public.tecnicos;
create trigger log_tecnicos after insert or update or delete on public.tecnicos
  for each row execute function public.log_cadastros();
drop trigger if exists log_tecnico_unidades on public.tecnico_unidades;
create trigger log_tecnico_unidades after insert or delete on public.tecnico_unidades
  for each row execute function public.log_cadastros();
drop trigger if exists log_acoes_replicadas on public.acoes_replicadas;
create trigger log_acoes_replicadas after insert or update or delete on public.acoes_replicadas
  for each row execute function public.log_cadastros();

revoke execute on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;
revoke execute on function public.ajustar_replica() from public, anon, authenticated;
revoke execute on function public.log_cadastros() from public, anon, authenticated;
