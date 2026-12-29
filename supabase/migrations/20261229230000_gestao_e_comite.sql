-- Gestão de Segurança: Comitê, papel "gestor" (login que só vê a Gestão) e plano de ação dos gestores.

-- ═══ Quem é do Comitê e papel gestor ═══
alter table public.membros add column comite boolean not null default false;
alter table public.membros drop constraint membros_papel_check;
alter table public.membros add constraint membros_papel_check check (papel in ('admin', 'padrao', 'gestor'));
-- O gestor da lista passa a poder ter login
alter table public.gestores add column perfil_id uuid references public.perfis(id) on delete set null;
create unique index gestores_perfil on public.gestores (empresa_id, perfil_id) where perfil_id is not null;
create index gestores_perfil_id on public.gestores (perfil_id);

create or replace function privado.so_gestao() returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.membros m join public.perfis p on p.id = m.perfil_id
    where m.perfil_id = auth.uid() and m.empresa_id = privado.empresa_atual() and m.papel = 'gestor' and not p.super_admin);
$f$;
create or replace function privado.eh_comite() returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.eh_admin() or exists (select 1 from public.membros m
    where m.perfil_id = auth.uid() and m.empresa_id = privado.empresa_atual() and m.comite and m.situacao = 'ativo');
$f$;

-- O próprio acesso (papel e situação) continua protegido; participar do Comitê não é acesso.
create or replace function public.proteger_membro() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if not privado.eh_super() and coalesce(old.perfil_id, new.perfil_id) = auth.uid()
     and not (tg_op = 'UPDATE' and new.papel = old.papel and new.situacao = old.situacao) then
    raise exception 'Você não pode alterar o seu próprio acesso. Peça a outro Administrador.';
  end if;
  if tg_op = 'UPDATE' then new.empresa_id := old.empresa_id; new.perfil_id := old.perfil_id; new.criado_em := old.criado_em; end if;
  if tg_op = 'INSERT' then new.criado_por := auth.uid(); end if;
  return coalesce(new, old);
end $f$;

create or replace function public.log_membros() returns trigger
language plpgsql security definer set search_path = public as $f$
declare nm text := (select nome from public.perfis where id = coalesce(new.perfil_id, old.perfil_id));
begin
  if tg_op = 'INSERT' then
    perform privado.registrar('perfis', new.perfil_id::text, nm, 'criou', jsonb_build_array(
      jsonb_build_object('campo','papel','de',null,'para',new.papel), jsonb_build_object('campo','situacao','de',null,'para',new.situacao)));
  elsif tg_op = 'DELETE' then
    perform privado.registrar('perfis', old.perfil_id::text, nm, 'excluiu', '[]'::jsonb);
  else
    perform privado.registrar('perfis', new.perfil_id::text, nm, 'alterou',
      privado.diferencas(jsonb_build_object('papel', old.papel, 'situacao', old.situacao, 'Comitê de Segurança', case when old.comite then 'sim' else 'não' end),
                         jsonb_build_object('papel', new.papel, 'situacao', new.situacao, 'Comitê de Segurança', case when new.comite then 'sim' else 'não' end), '', array[]::text[]));
  end if;
  return null;
end $f$;

-- Quem é do Comitê, ou tem o papel gestor, entra na lista de gestores (aproveita o nome já cadastrado)
create or replace function public.ligar_gestor() returns trigger
language plpgsql security definer set search_path = public as $f$
declare nm text; g uuid;
begin
  if not (new.comite or new.papel = 'gestor') then return null; end if;
  if exists (select 1 from public.gestores where empresa_id = new.empresa_id and perfil_id = new.perfil_id) then
    update public.gestores set ativo = true where empresa_id = new.empresa_id and perfil_id = new.perfil_id and not ativo;
    return null;
  end if;
  select coalesce(nullif(trim(nome), ''), email) into nm from public.perfis where id = new.perfil_id;
  select id into g from public.gestores where empresa_id = new.empresa_id and perfil_id is null and lower(trim(nome)) = lower(trim(nm)) order by ativo desc limit 1;
  if g is not null then update public.gestores set perfil_id = new.perfil_id, ativo = true where id = g;
  else insert into public.gestores (empresa_id, nome, perfil_id) values (new.empresa_id, nm, new.perfil_id); end if;
  return null;
end $f$;
create trigger ligar_gestor after insert or update of comite, papel on public.membros
  for each row execute function public.ligar_gestor();

create or replace view public.equipe with (security_invoker = true) as
 select p.id, p.nome, p.email, m.papel, m.situacao, m.criado_em, p.super_admin, m.comite
   from public.membros m join public.perfis p on p.id = m.perfil_id
  where m.empresa_id = (select privado.empresa_atual());

create or replace function public.meu_acesso() returns json
language sql stable security definer set search_path = public as $f$
  select json_build_object(
    'id', p.id, 'nome', p.nome, 'email', p.email, 'super', p.super_admin, 'trocar_senha', p.trocar_senha,
    'empresa_atual', privado.empresa_atual(),
    'empresas', coalesce((
      select json_agg(json_build_object('id', e.id, 'nome', e.nome, 'cnpj', e.cnpj, 'ativa', e.ativa, 'modelo', e.modelo,
                                        'papel', case when p.super_admin then 'admin' else m.papel end,
                                        'comite', coalesce(m.comite, false),
                                        'gestor', exists (select 1 from public.gestores g where g.empresa_id = e.id and g.perfil_id = p.id)) order by e.modelo, e.nome)
        from public.empresas e
        left join public.membros m on m.empresa_id = e.id and m.perfil_id = p.id
       where (p.super_admin) or (m.situacao = 'ativo' and e.ativa)), '[]'::json))
  from public.perfis p where p.id = auth.uid();
$f$;

create or replace function public.adicionar_membro(p_empresa uuid, p_perfil uuid, p_papel text default 'padrao') returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.pode_gerenciar(p_empresa) then raise exception 'Você não pode gerenciar usuários desta empresa.'; end if;
  if p_papel not in ('admin', 'padrao', 'gestor') then raise exception 'Papel inválido.'; end if;
  if exists (select 1 from public.membros where empresa_id = p_empresa and perfil_id = p_perfil) then
    raise exception 'Este usuário já tem acesso a esta empresa.';
  end if;
  perform set_config('sst.empresa_log', p_empresa::text, true);
  insert into public.membros (empresa_id, perfil_id, papel, situacao, criado_por) values (p_empresa, p_perfil, p_papel, 'ativo', auth.uid());
  perform set_config('sst.empresa_log', '', true);
  perform set_config('sst.sistema', '1', true);
  update public.perfis set empresa_atual = p_empresa where id = p_perfil and empresa_atual is null;
  perform set_config('sst.sistema', '', true);
end $f$;

-- O papel gestor não alcança investigações, extintores, EPI, colaboradores nem eSocial
do $m$
declare t text;
begin
  foreach t in array array['relatorios','acoes_replicadas','auditoria','extintores','extintor_eventos','colaboradores','epis','epi_movimentos',
                           'entregas_epi','devolucoes_epi','funcoes','funcao_epis','funcao_riscos'] loop
    execute format('create policy fora_da_gestao on public.%I as restrictive for all to authenticated '
                   'using (not (select privado.so_gestao())) with check (not (select privado.so_gestao()))', t);
  end loop;
end $m$;

-- ═══ Checklists e verificações do Comitê ═══
alter table public.checklist_modelos drop constraint checklist_modelos_grupo;
alter table public.checklist_modelos add constraint checklist_modelos_grupo check (grupo in ('nr', 'incendio', 'comite'));
alter table public.inspecoes drop constraint inspecoes_grupo;
alter table public.inspecoes add constraint inspecoes_grupo check (grupo in ('nr', 'incendio', 'comite'));
create policy fora_da_gestao on public.inspecoes as restrictive for all to authenticated
  using (grupo = 'comite' or not (select privado.so_gestao()))
  with check (case when grupo = 'comite' then (select privado.eh_comite()) else not (select privado.so_gestao()) end);
-- todo o Comitê consulta as verificações; quem altera continua sendo o responsável ou o Administrador
create policy insp_ver_comite on public.inspecoes for select to authenticated using (grupo = 'comite' and (select privado.eh_comite()));
create or replace function privado.foto_do_comite(pasta text) returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.eh_comite() and exists (select 1 from public.inspecoes i
    where i.id::text = pasta and i.empresa_id = privado.empresa_atual() and i.grupo = 'comite');
$f$;
create policy insp_arq_ver_comite on storage.objects for select to authenticated
  using (bucket_id = 'inspecoes' and privado.foto_do_comite((storage.foldername(name))[1]));

-- ═══ Ações criadas pelo próprio Comitê ═══
create table public.acoes_comite (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null default privado.empresa_atual() references public.empresas(id),
  gestor_id uuid not null references public.gestores(id),
  unidade text,
  oque text not null check (trim(oque) <> ''),
  motivo text not null default '',
  prazo date not null,
  status text not null default 'pendente' check (status in ('pendente', 'andamento', 'concluida', 'cancelada')),
  concluida_em date,
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_por_nome text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em timestamptz not null default now(),
  constraint acoes_comite_unidade_fkey foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla)
);
create index on public.acoes_comite (empresa_id, unidade);
create index on public.acoes_comite (gestor_id);
create index on public.acoes_comite (criado_por);
create index on public.acoes_comite (atualizado_por);

-- ═══ Ação de investigação ligada a um gestor. A ação continua morando no relatório; aqui fica só a ligação. ═══
create table public.acoes_gestor (
  empresa_id uuid not null default privado.empresa_atual() references public.empresas(id),
  relatorio_id uuid not null references public.relatorios(id) on delete cascade,
  chave text not null,
  gestor_id uuid not null references public.gestores(id),
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  primary key (relatorio_id, chave)
);
create index on public.acoes_gestor (empresa_id);
create index on public.acoes_gestor (gestor_id);
create index on public.acoes_gestor (criado_por);

create or replace function public.ajustar_acao_gestao() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if tg_op = 'UPDATE' then new.empresa_id := old.empresa_id; new.criado_por := old.criado_por; new.criado_em := old.criado_em; end if;
  if not exists (select 1 from public.gestores where id = new.gestor_id and empresa_id = new.empresa_id) then raise exception 'Gestor não encontrado nesta empresa.'; end if;
  if tg_table_name = 'acoes_gestor' then
    if not exists (select 1 from public.relatorios where id = new.relatorio_id and empresa_id = new.empresa_id) then raise exception 'Relatório não encontrado nesta empresa.'; end if;
    return new;
  end if;
  new.unidade := nullif(trim(new.unidade), '');
  if tg_op = 'INSERT' then new.criado_por := coalesce(auth.uid(), new.criado_por); new.criado_em := now();
    new.criado_por_nome := coalesce((select nome from public.perfis where id = new.criado_por), '');
  else new.criado_por_nome := old.criado_por_nome; end if;
  new.concluida_em := case when new.status = 'concluida' then coalesce(new.concluida_em, (now() at time zone 'America/Sao_Paulo')::date) end;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $f$;
create trigger ajustar_acao_comite before insert or update on public.acoes_comite for each row execute function public.ajustar_acao_gestao();
create trigger ajustar_acao_gestor before insert or update on public.acoes_gestor for each row execute function public.ajustar_acao_gestao();

create or replace function public.log_gestao() returns trigger
language plpgsql security definer set search_path = public as $f$
declare o jsonb := '{}'; n jsonb := '{}'; rid text; rot text; mud jsonb;
  ign text[] := array['id','empresa_id','relatorio_id','chave','gestor_id','criado_em','criado_por','criado_por_nome','atualizado_em','atualizado_por'];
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
create trigger log_acoes_comite after insert or update or delete on public.acoes_comite for each row execute function public.log_gestao();
create trigger log_acoes_gestor after insert or update or delete on public.acoes_gestor for each row execute function public.log_gestao();

create or replace function privado.eh_meu_gestor(g uuid) returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.gestores where id = g and perfil_id = auth.uid() and empresa_id = privado.empresa_atual());
$f$;

alter table public.acoes_comite enable row level security;
alter table public.acoes_gestor enable row level security;
create policy isolamento_empresa on public.acoes_comite as restrictive for all to authenticated
  using (empresa_id = (select privado.empresa_atual())) with check (empresa_id = (select privado.empresa_atual()));
create policy isolamento_empresa on public.acoes_gestor as restrictive for all to authenticated
  using (empresa_id = (select privado.empresa_atual())) with check (empresa_id = (select privado.empresa_atual()));
create policy acm_ver on public.acoes_comite for select to authenticated
  using ((select privado.eh_admin()) or (criado_por = (select auth.uid()) and (select privado.eh_ativo())) or privado.eh_meu_gestor(gestor_id));
create policy acm_ins on public.acoes_comite for insert to authenticated with check ((select privado.eh_comite()));
create policy acm_upd on public.acoes_comite for update to authenticated
  using ((select privado.eh_admin()) or (criado_por = (select auth.uid()) and (select privado.eh_comite())))
  with check ((select privado.eh_admin()) or (criado_por = (select auth.uid()) and (select privado.eh_comite())));
create policy acm_del on public.acoes_comite for delete to authenticated using ((select privado.eh_admin()));
create policy acg_tudo on public.acoes_gestor for all to authenticated using ((select privado.eh_admin())) with check ((select privado.eh_admin()));

-- ═══ Plano de ação dos gestores: lê cada ação de onde ela mora ═══
-- Administrador recebe as de todos os gestores; os demais, só as atribuídas a eles.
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
    select jsonb_build_object('tipo', 'comite', 'area', 'comite', 'rid', c.id, 'chave', c.id, 'numero', 'Ação do Comitê', 'unidade', c.unidade,
      'oque', c.oque, 'detalhe', c.motivo, 'gestor_id', g.id, 'quem', g.nome, 'prazo', c.prazo, 'status', c.status, 'concluida_em', c.concluida_em,
      'criada', (c.criado_em at time zone 'America/Sao_Paulo')::date, 'data', (c.criado_em at time zone 'America/Sao_Paulo')::date,
      'tecnico', c.criado_por, 'tecnico_nome', c.criado_por_nome, 'abre', false, 'edita', eu.adm or (c.criado_por = eu.uid and eu.com))
      from public.acoes_comite c join g on g.id = c.gestor_id cross join eu where c.empresa_id = eu.emp)
  select coalesce(jsonb_agg(a), '[]'::jsonb) from t;
$f$;

-- Muda a situação no lugar onde a ação mora
create or replace function public.mudar_acao_gestao(p_tipo text, p_rid uuid, p_chave text, p_status text) returns void
language plpgsql security definer set search_path = public as $f$
declare emp uuid := privado.empresa_atual(); g uuid; novo jsonb; n int := 0;
begin
  if emp is null then raise exception 'Sem permissão.'; end if;
  if p_status not in ('pendente', 'andamento', 'concluida', 'cancelada') then raise exception 'Situação inválida.'; end if;
  novo := jsonb_build_object('status', p_status, 'concluida_em', case when p_status = 'concluida' then ((now() at time zone 'America/Sao_Paulo')::date)::text end);
  if p_tipo = 'insp' then
    perform 1 from public.inspecoes where id = p_rid and empresa_id = emp for update;
    select nullif(x->'acao'->>'gestor_id', '')::uuid into g from public.inspecoes i, jsonb_array_elements(i.itens) x
     where i.id = p_rid and i.empresa_id = emp and x->'acao'->>'id' = p_chave;
  elsif p_tipo in ('niat', '5pq') then
    perform 1 from public.relatorios where id = p_rid and empresa_id = emp and tipo = p_tipo for update;
    select gestor_id into g from public.acoes_gestor where relatorio_id = p_rid and chave = p_chave and empresa_id = emp;
  elsif p_tipo = 'comite' then
    select gestor_id into g from public.acoes_comite where id = p_rid and empresa_id = emp;
  end if;
  if g is null then raise exception 'Ação não encontrada. Recarregue a página.'; end if;
  if not (privado.eh_admin() or privado.eh_meu_gestor(g)) then raise exception 'Você só pode mudar as ações atribuídas a você.'; end if;
  if p_tipo = 'insp' then
    update public.inspecoes i set itens = (select jsonb_agg(case when x->'acao'->>'id' = p_chave then jsonb_set(x, '{acao}', (x->'acao') || novo) else x end order by o)
      from jsonb_array_elements(i.itens) with ordinality e(x, o)) where i.id = p_rid and i.empresa_id = emp;
  elsif p_tipo = 'niat' then
    update public.relatorios r set dados = jsonb_set(r.dados, '{acoes}', (select jsonb_agg(case when x->>'id' = p_chave then x || novo else x end order by o)
      from jsonb_array_elements(r.dados->'acoes') with ordinality e(x, o))) where r.id = p_rid and r.empresa_id = emp and r.dados->'acoes' @> jsonb_build_array(jsonb_build_object('id', p_chave));
  elsif p_tipo = '5pq' then
    update public.relatorios r set dados = jsonb_set(r.dados, '{cadeias}', (select jsonb_agg((select jsonb_agg(case when x->>'id' = p_chave then x || novo else x end order by o)
        from jsonb_array_elements(c) with ordinality e(x, o)) order by oc)
      from jsonb_array_elements(r.dados->'cadeias') with ordinality k(c, oc))) where r.id = p_rid and r.empresa_id = emp and r.dados->'cadeias' @> jsonb_build_array(jsonb_build_array(jsonb_build_object('id', p_chave)));
  else
    update public.acoes_comite set status = p_status where id = p_rid and empresa_id = emp;
  end if;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Ação não encontrada. Recarregue a página.'; end if;
end $f$;

revoke execute on function public.log_gestao(), public.ajustar_acao_gestao(), public.ligar_gestor(), public.log_membros(), public.proteger_membro() from public, anon, authenticated;
revoke execute on function public.acoes_gestao(), public.mudar_acao_gestao(text, uuid, text, text) from public, anon;
grant execute on function public.acoes_gestao(), public.mudar_acao_gestao(text, uuid, text, text) to authenticated;
revoke execute on function privado.so_gestao(), privado.eh_comite(), privado.eh_meu_gestor(uuid), privado.foto_do_comite(text) from public, anon;
grant execute on function privado.so_gestao(), privado.eh_comite(), privado.eh_meu_gestor(uuid), privado.foto_do_comite(text) to authenticated;
alter publication supabase_realtime add table public.acoes_comite;
