-- Reunião do Comitê de Segurança: pauta com vários assuntos, a decisão de cada um e as ações que saíram dele.
-- Sigilo: pauta e decisão só para o Administrador e os membros do Comitê. Quem executa uma ação sem ser membro lê só a própria ação.

create table public.comite_reunioes (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null default privado.empresa_atual() references public.empresas(id),
  numero text not null default '',
  data date not null,
  hora time,
  local text not null default '',
  presentes jsonb not null default '[]' check (jsonb_typeof(presentes) = 'array'),   -- [{id, nome}] dos membros
  convidados text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_por_nome text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em timestamptz not null default now(),
  unique (empresa_id, numero)
);
create index on public.comite_reunioes (empresa_id, data desc);
create index on public.comite_reunioes (criado_por);
create index on public.comite_reunioes (atualizado_por);

create table public.comite_assuntos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null default privado.empresa_atual() references public.empresas(id),
  reuniao_id uuid not null references public.comite_reunioes(id) on delete cascade,
  ordem integer not null default 0,
  assunto text not null check (trim(assunto) <> ''),
  unidade text,
  detalhes text not null default '',
  decisao text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em timestamptz not null default now(),
  constraint comite_assuntos_unidade_fkey foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla)
);
create index on public.comite_assuntos (reuniao_id, ordem);
create index on public.comite_assuntos (empresa_id, unidade);
create index on public.comite_assuntos (atualizado_por);

-- Assunto com ação não pode ser apagado: a ação perderia a origem
alter table public.acoes_comite add column assunto_id uuid references public.comite_assuntos(id);
create index on public.acoes_comite (assunto_id);

create or replace function public.ajustar_reuniao() returns trigger
language plpgsql security definer set search_path = public as $f$
declare ano text := to_char(new.data, 'YYYY'); n int;
begin
  if tg_op = 'UPDATE' then
    new.empresa_id := old.empresa_id; new.numero := old.numero; new.criado_em := old.criado_em; new.criado_por_nome := old.criado_por_nome;
    new.criado_por := case when new.criado_por is null then null else old.criado_por end;
  else
    new.criado_por := coalesce(auth.uid(), new.criado_por); new.criado_em := now();
    new.criado_por_nome := coalesce((select nome from public.perfis where id = new.criado_por), '');
  end if;
  -- numeração por ano da reunião; só muda se a data for para outro ano
  if tg_op = 'INSERT' or to_char(old.data, 'YYYY') <> ano then
    perform pg_advisory_xact_lock(hashtext('comite_reunioes' || new.empresa_id::text));
    select coalesce(max(substring(numero from '^REU-(\d+)/')::int), 0) + 1 into n from public.comite_reunioes where empresa_id = new.empresa_id and numero like 'REU-%/' || ano;
    new.numero := 'REU-' || lpad(n::text, 3, '0') || '/' || ano;
  end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $f$;
create trigger ajustar_reuniao before insert or update on public.comite_reunioes for each row execute function public.ajustar_reuniao();

create or replace function public.ajustar_assunto() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if tg_op = 'UPDATE' then new.empresa_id := old.empresa_id; new.reuniao_id := old.reuniao_id; new.criado_em := old.criado_em;
  else
    if not exists (select 1 from public.comite_reunioes where id = new.reuniao_id and empresa_id = new.empresa_id) then raise exception 'Reunião não encontrada nesta empresa.'; end if;
    new.criado_em := now();
    if new.ordem = 0 then select coalesce(max(ordem), 0) + 1 into new.ordem from public.comite_assuntos where reuniao_id = new.reuniao_id; end if;
  end if;
  new.unidade := nullif(trim(new.unidade), '');
  -- mudar só a ordem não conta como alteração do assunto
  if tg_op = 'UPDATE' and to_jsonb(new) - 'ordem' = to_jsonb(old) - 'ordem' then return new; end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $f$;
create trigger ajustar_assunto before insert or update on public.comite_assuntos for each row execute function public.ajustar_assunto();

-- O Histórico é só do Administrador. O título do registro não traz o assunto.
create or replace function public.log_reuniao() returns trigger
language plpgsql security definer set search_path = public as $f$
declare o jsonb := '{}'; n jsonb := '{}'; rid uuid; rot text; mud jsonb;
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_table_name = 'comite_reunioes' then rid := coalesce(n->>'id', o->>'id')::uuid; rot := 'Reunião ' || coalesce(n->>'numero', o->>'numero');
    if tg_op <> 'INSERT' then o := jsonb_set(o, '{presentes}', to_jsonb((select coalesce(string_agg(x->>'nome', ', '), '') from jsonb_array_elements(old.presentes) x))); end if;
    if tg_op <> 'DELETE' then n := jsonb_set(n, '{presentes}', to_jsonb((select coalesce(string_agg(x->>'nome', ', '), '') from jsonb_array_elements(new.presentes) x))); end if;
  else rid := coalesce(n->>'reuniao_id', o->>'reuniao_id')::uuid;
    rot := 'Assunto da reunião ' || coalesce((select numero from public.comite_reunioes where id = rid), 'excluída');
  end if;
  mud := privado.diferencas(o, n, '', array['id','empresa_id','reuniao_id','ordem','criado_em','criado_por','criado_por_nome','atualizado_em','atualizado_por']);
  if tg_op <> 'UPDATE' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, rid::text, rot, case tg_op when 'INSERT' then 'criou' when 'DELETE' then 'excluiu' else 'alterou' end, mud);
  end if;
  return null;
end $f$;
create trigger log_comite_reunioes after insert or update or delete on public.comite_reunioes for each row execute function public.log_reuniao();
create trigger log_comite_assuntos after insert or update or delete on public.comite_assuntos for each row execute function public.log_reuniao();

alter table public.comite_reunioes enable row level security;
alter table public.comite_assuntos enable row level security;
do $m$
declare t text;
begin
  foreach t in array array['comite_reunioes', 'comite_assuntos'] loop
    execute format('create policy isolamento_empresa on public.%I as restrictive for all to authenticated '
      'using (empresa_id = (select privado.empresa_atual())) with check (empresa_id = (select privado.empresa_atual()))', t);
    execute format('create policy com_ver on public.%I for select to authenticated using ((select privado.eh_comite()))', t);
    execute format('create policy com_ins on public.%I for insert to authenticated with check ((select privado.eh_comite()))', t);
    execute format('create policy com_upd on public.%I for update to authenticated using ((select privado.eh_comite())) with check ((select privado.eh_comite()))', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $m$;
create policy com_del on public.comite_reunioes for delete to authenticated using ((select privado.eh_admin()));
create policy com_del on public.comite_assuntos for delete to authenticated using ((select privado.eh_comite()));

-- Ação de reunião: todo o Comitê vê e corrige. Quem saiu do Comitê deixa de ver, mesmo que a tenha criado.
drop policy acm_ver on public.acoes_comite;
create policy acm_ver on public.acoes_comite for select to authenticated
  using ((select privado.eh_admin()) or privado.eh_meu_gestor(gestor_id)
    or case when assunto_id is null then criado_por = (select auth.uid()) and (select privado.eh_ativo()) else (select privado.eh_comite()) end);
drop policy acm_upd on public.acoes_comite;
create policy acm_upd on public.acoes_comite for update to authenticated
  using ((select privado.eh_comite()) and ((select privado.eh_admin()) or assunto_id is not null or criado_por = (select auth.uid())))
  with check ((select privado.eh_comite()) and ((select privado.eh_admin()) or assunto_id is not null or criado_por = (select auth.uid())));

create or replace function public.ajustar_acao_gestao() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if tg_op = 'UPDATE' then new.empresa_id := old.empresa_id; new.criado_por := case when new.criado_por is null then null else old.criado_por end; new.criado_em := old.criado_em; end if;
  if not exists (select 1 from public.gestores where id = new.gestor_id and empresa_id = new.empresa_id) then raise exception 'Gestor não encontrado nesta empresa.'; end if;
  if tg_table_name = 'acoes_gestor' then
    if not exists (select 1 from public.relatorios where id = new.relatorio_id and empresa_id = new.empresa_id) then raise exception 'Relatório não encontrado nesta empresa.'; end if;
    return new;
  end if;
  new.unidade := nullif(trim(new.unidade), '');
  if tg_op = 'UPDATE' then new.assunto_id := old.assunto_id; end if;
  if new.assunto_id is not null then
    if not exists (select 1 from public.comite_assuntos where id = new.assunto_id and empresa_id = new.empresa_id) then raise exception 'Assunto da reunião não encontrado.'; end if;
    new.motivo := '';   -- quem executa lê a ação: o assunto e a decisão ficam só na reunião
  end if;
  if tg_op = 'INSERT' then new.criado_por := coalesce(auth.uid(), new.criado_por); new.criado_em := now();
    new.criado_por_nome := coalesce((select nome from public.perfis where id = new.criado_por), '');
  else new.criado_por_nome := old.criado_por_nome; end if;
  new.concluida_em := case when new.status = 'concluida' then coalesce(new.concluida_em, (now() at time zone 'America/Sao_Paulo')::date) end;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $f$;

create or replace function public.log_gestao() returns trigger
language plpgsql security definer set search_path = public as $f$
declare o jsonb := '{}'; n jsonb := '{}'; rid text; rot text; mud jsonb;
  ign text[] := array['id','empresa_id','relatorio_id','chave','gestor_id','assunto_id','criado_em','criado_por','criado_por_nome','atualizado_em','atualizado_por'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old) || jsonb_build_object('gestor', (select nome from public.gestores where id = old.gestor_id)); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new) || jsonb_build_object('gestor', (select nome from public.gestores where id = new.gestor_id)); end if;
  if tg_table_name = 'acoes_comite' then rid := coalesce(n->>'id', o->>'id'); rot := 'Ação do Comitê: ' || left(coalesce(n->>'oque', o->>'oque'), 80);
  else rid := coalesce(n->>'relatorio_id', o->>'relatorio_id'); rot := 'Ação da ' || coalesce((select numero from public.relatorios where id = rid::uuid), '?') || ' ligada a gestor'; end if;
  mud := case when tg_op = 'DELETE' then '[]'::jsonb else privado.diferencas(o, n, '', ign) end;
  if tg_op <> 'UPDATE' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, rid, rot, case tg_op when 'INSERT' then 'criou' when 'DELETE' then 'excluiu' else 'alterou' end, mud);
  end if;
  return null;
end $f$;

create or replace function public.acoes_gestao() returns jsonb
language sql stable security definer set search_path = public as $f$
  with eu as (select privado.empresa_atual() emp, privado.eh_admin() adm, privado.eh_comite() com, auth.uid() uid),
  g as (select ge.id, ge.nome from public.gestores ge, eu where ge.empresa_id = eu.emp and (eu.adm or ge.perfil_id = eu.uid)),
  t as (
    -- Prevenção e checklists do Comitê: item não conforme com gestor responsável
    select jsonb_build_object('tipo', 'insp', 'area', case when i.grupo = 'comite' then 'comite' else 'prevencao' end, 'rid', i.id, 'chave', x->'acao'->>'id',
      'numero', i.numero, 'grupo', i.grupo, 'norma', case when i.grupo = 'nr' then i.nr else i.titulo end, 'unidade', i.unidade,
      'oque', coalesce(nullif(x->'acao'->>'oque', ''), x->>'texto'), 'detalhe', x->>'texto', 'gestor_id', g.id, 'quem', g.nome,
      'prazo', coalesce(x->'acao'->>'prazo', ''), 'status', coalesce(nullif(x->'acao'->>'status', ''), 'pendente'), 'concluida_em', x->'acao'->>'concluida_em',
      'criada', coalesce(left(x->'acao'->>'criado_em', 10), i.data::text), 'data', i.data, 'tecnico', i.responsavel, 'tecnico_nome', privado.nome_usuario(i.responsavel),
      'abre', eu.adm or i.responsavel = eu.uid or (i.grupo = 'comite' and eu.com)) a
      from public.inspecoes i cross join eu cross join lateral jsonb_array_elements(i.itens) x join g on g.id::text = x->'acao'->>'gestor_id'
     where i.empresa_id = eu.emp and x->>'res' = 'NC'
    union all
    -- Investigação: ação da NIAT ou do 5 Porquês ligada ao gestor
    select jsonb_build_object('tipo', r.tipo, 'area', 'investigacao', 'rid', r.id, 'chave', l.chave, 'numero', r.numero, 'unidade', r.unidade,
      'oque', case when r.tipo = 'niat' then z.v->>'oque' else regexp_replace(z.v->>'acao', '^\s*\d{1,2}\s*[.)\-;]\s*(?=\D)', '') end, 'detalhe', '', 'gestor_id', g.id, 'quem', g.nome,
      'prazo', coalesce(z.v->>(case when r.tipo = 'niat' then 'quando' else 'prazo' end), ''),
      'status', coalesce(nullif(z.v->>'status', ''), 'pendente'), 'concluida_em', z.v->>'concluida_em',
      'criada', coalesce(nullif(left(z.v->>'criado_em', 10), ''), r.data_ocorrencia::text), 'data', r.data_ocorrencia,
      'tecnico', r.responsavel, 'tecnico_nome', privado.nome_usuario(r.responsavel), 'abre', eu.adm or r.responsavel = eu.uid)
      from public.acoes_gestor l join g on g.id = l.gestor_id cross join eu join public.relatorios r on r.id = l.relatorio_id and r.empresa_id = eu.emp
      cross join lateral (
        select v from jsonb_array_elements(case when r.tipo = 'niat' and jsonb_typeof(r.dados->'acoes') = 'array' then r.dados->'acoes' else '[]' end) v
        union all
        select v from jsonb_array_elements(case when r.tipo = '5pq' and jsonb_typeof(r.dados->'cadeias') = 'array' then r.dados->'cadeias' else '[]' end) c
          cross join lateral jsonb_array_elements(c) v) z
     where z.v->>'id' = l.chave
    union all
    -- Criada pelo Comitê
    select jsonb_build_object('tipo', 'comite', 'area', 'comite', 'rid', c.id, 'chave', c.id, 'numero', coalesce('Reunião ' || r.numero, 'Ação do Comitê'), 'unidade', c.unidade,
      'oque', c.oque, 'detalhe', c.motivo, 'gestor_id', g.id, 'quem', g.nome, 'prazo', c.prazo, 'status', c.status, 'concluida_em', c.concluida_em,
      'criada', (c.criado_em at time zone 'America/Sao_Paulo')::date, 'data', coalesce(r.data, (c.criado_em at time zone 'America/Sao_Paulo')::date),
      'tecnico', c.criado_por, 'tecnico_nome', c.criado_por_nome, 'abre', r.id is not null and eu.com, 'reuniao', case when eu.com then r.id end,
      'edita', r.id is null and (eu.adm or (c.criado_por = eu.uid and eu.com)))
      from public.acoes_comite c join g on g.id = c.gestor_id cross join eu
      left join public.comite_assuntos s on s.id = c.assunto_id left join public.comite_reunioes r on r.id = s.reuniao_id where c.empresa_id = eu.emp)
  select coalesce(jsonb_agg(a), '[]'::jsonb) from t;
$f$;

revoke execute on function public.ajustar_reuniao(), public.ajustar_assunto(), public.log_reuniao() from public, anon, authenticated;
alter publication supabase_realtime add table public.comite_reunioes, public.comite_assuntos;
