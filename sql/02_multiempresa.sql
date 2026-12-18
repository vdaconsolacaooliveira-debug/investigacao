-- =====================================================================
--  iSafe — Multiempresa
--  Cada registro pertence a uma empresa. O banco só mostra e aceita
--  dados da "empresa atual" do usuário (perfis.empresa_atual), e só
--  se ele for membro ativo dela (ou for a conta gestora iSafe).
--  Os dados que já existiam passam para a empresa DB Agronegócios.
-- =====================================================================

-- ── 1. Empresas, membros e campos novos do perfil ─────────────────────
create table public.empresas (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null,
  cnpj       text not null default '',
  ativa      boolean not null default true,
  modelo     boolean not null default false,   -- empresa-modelo: guarda o padrão iSafe copiado para as novas
  obs        text not null default '',
  criado_em  timestamptz not null default now(),
  criado_por uuid references auth.users(id) on delete set null
);
create unique index empresas_nome_key on public.empresas (lower(nome));
alter table public.empresas enable row level security;

alter table public.perfis
  add column super_admin   boolean not null default false,
  add column empresa_atual uuid references public.empresas(id) on delete set null,
  add column trocar_senha  boolean not null default false;

create table public.membros (
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  perfil_id  uuid not null references public.perfis(id) on delete cascade,
  papel      text not null default 'padrao' check (papel in ('admin', 'padrao')),
  situacao   text not null default 'ativo' check (situacao in ('ativo', 'bloqueado')),
  criado_em  timestamptz not null default now(),
  criado_por uuid references auth.users(id) on delete set null,
  primary key (empresa_id, perfil_id)
);
create index membros_perfil_idx on public.membros (perfil_id);
alter table public.membros enable row level security;

-- ── 2. Funções de acesso ──────────────────────────────────────────────
create or replace function privado.eh_super() returns boolean
language sql stable security definer set search_path = public as $f$
  select coalesce((select super_admin from public.perfis where id = auth.uid()), false);
$f$;

-- Empresa em que o usuário está trabalhando agora (null = nenhuma/sem acesso)
create or replace function privado.empresa_atual() returns uuid
language sql stable security definer set search_path = public as $f$
  select p.empresa_atual
    from public.perfis p
    join public.empresas e on e.id = p.empresa_atual
   where p.id = auth.uid()
     and (p.super_admin
          or (e.ativa and exists (select 1 from public.membros m
                                   where m.empresa_id = p.empresa_atual and m.perfil_id = p.id and m.situacao = 'ativo')));
$f$;

create or replace function privado.eh_ativo() returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.empresa_atual() is not null;
$f$;

create or replace function privado.eh_admin() returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (
    select 1 from public.perfis p
     where p.id = auth.uid() and p.empresa_atual = privado.empresa_atual()
       and (p.super_admin or exists (select 1 from public.membros m
             where m.empresa_id = p.empresa_atual and m.perfil_id = p.id and m.papel = 'admin' and m.situacao = 'ativo')));
$f$;

-- ── 3. Empresas iniciais e membros a partir dos perfis atuais ────────
insert into public.empresas (nome) values ('DB Agronegócios');
insert into public.empresas (nome, modelo, obs)
values ('Modelo iSafe (padrão)', true, 'Checklists, Ishikawa e listas copiados para cada empresa nova.');

insert into public.membros (empresa_id, perfil_id, papel, situacao, criado_em, criado_por)
select (select id from public.empresas where nome = 'DB Agronegócios'), p.id,
       case when p.papel = 'admin' then 'admin' else 'padrao' end,
       case when p.situacao = 'ativo' then 'ativo' else 'bloqueado' end,
       p.criado_em, p.aprovado_por
  from public.perfis p;

alter table public.perfis disable trigger user;
update public.perfis set empresa_atual = (select id from public.empresas where nome = 'DB Agronegócios');
update public.perfis set super_admin = true where id = 'e446af38-109f-4e26-82bd-7a82d3a95a17';   -- Valéria: conta gestora iSafe
alter table public.perfis enable trigger user;

-- ── 4. empresa_id em todas as tabelas de dados ───────────────────────
do $m$
declare t text;
  tabelas text[] := array['acoes_replicadas','auditoria','checklist_itens','checklist_modelos','colaborador_senha',
    'colaboradores','configuracao','contadores','devolucoes_epi','entregas_epi','epi_movimentos','epis',
    'extintor_eventos','extintores','funcao_epis','funcao_riscos','funcoes','gestores','inspecoes',
    'ishikawa_grupos','ishikawa_itens','opcoes_lista','relatorios','tecnico_unidades','tecnicos','unidades'];
  db uuid := (select id from public.empresas where nome = 'DB Agronegócios');
begin
  foreach t in array tabelas loop
    execute format('alter table public.%I add column empresa_id uuid references public.empresas(id)', t);
    -- rotinas automáticas desligadas só durante a marcação: nenhum registro antigo muda
    execute format('alter table public.%I disable trigger user', t);
    execute format('update public.%I set empresa_id = %L', t, db);
    execute format('alter table public.%I enable trigger user', t);
    if t <> 'auditoria' then
      execute format('alter table public.%I alter column empresa_id set not null', t);
    end if;
    execute format('alter table public.%I alter column empresa_id set default privado.empresa_atual()', t);
    execute format('create index %I on public.%I (empresa_id)', t || '_empresa_idx', t);
  end loop;
  -- Isolamento: regra RESTRITIVA, somada às regras que já existem em cada tabela
  foreach t in array tabelas || array['membros'] loop
    execute format('create policy isolamento_empresa on public.%I as restrictive for all to authenticated '
                   'using (empresa_id = (select privado.empresa_atual())) '
                   'with check (empresa_id = (select privado.empresa_atual()))', t);
  end loop;
end $m$;

-- ── 5. Chaves únicas passam a valer por empresa ──────────────────────
alter table public.relatorios       drop constraint relatorios_unidade_fkey;
alter table public.inspecoes        drop constraint inspecoes_unidade_fkey;
alter table public.extintores       drop constraint extintores_unidade_fkey;
alter table public.colaboradores    drop constraint colaboradores_unidade_fkey;
alter table public.entregas_epi     drop constraint entregas_epi_unidade_fkey;
alter table public.epi_movimentos   drop constraint epi_movimentos_unidade_fkey;
alter table public.tecnico_unidades drop constraint tecnico_unidades_unidade_fkey;

alter table public.unidades drop constraint unidades_pkey, drop constraint unidades_nome_key;
alter table public.unidades add constraint unidades_pkey primary key (empresa_id, sigla),
                            add constraint unidades_nome_key unique (empresa_id, nome);

alter table public.relatorios       add constraint relatorios_unidade_fkey       foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);
alter table public.inspecoes        add constraint inspecoes_unidade_fkey        foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);
alter table public.extintores       add constraint extintores_unidade_fkey       foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);
alter table public.colaboradores    add constraint colaboradores_unidade_fkey    foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);
alter table public.entregas_epi     add constraint entregas_epi_unidade_fkey     foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);
alter table public.epi_movimentos   add constraint epi_movimentos_unidade_fkey   foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);
alter table public.tecnico_unidades add constraint tecnico_unidades_unidade_fkey foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla);

alter table public.contadores      drop constraint contadores_pkey,          add constraint contadores_pkey primary key (empresa_id, tipo, unidade, ano);
alter table public.relatorios      drop constraint relatorios_numero_key,    add constraint relatorios_numero_key unique (empresa_id, numero);
alter table public.inspecoes       drop constraint inspecoes_numero_key,     add constraint inspecoes_numero_key unique (empresa_id, numero);
alter table public.extintores      drop constraint extintores_codigo_key,    add constraint extintores_codigo_key unique (empresa_id, codigo);
alter table public.ishikawa_grupos drop constraint ishikawa_grupos_chave_key, add constraint ishikawa_grupos_chave_key unique (empresa_id, chave);
alter table public.configuracao    drop constraint configuracao_pkey,        add constraint configuracao_pkey primary key (empresa_id, chave);

-- ── 6. Regras de acesso de empresas, membros e perfis ────────────────
create or replace function privado.minhas_empresas() returns setof uuid
language sql stable security definer set search_path = public as $f$
  select empresa_id from public.membros where perfil_id = auth.uid() and situacao = 'ativo';
$f$;

create policy emp_ver on public.empresas for select to authenticated
  using (privado.eh_super() or id in (select privado.minhas_empresas()));
create policy emp_ins on public.empresas for insert to authenticated with check (privado.eh_super());
create policy emp_upd on public.empresas for update to authenticated using (privado.eh_super()) with check (privado.eh_super());

create policy mem_ver on public.membros for select to authenticated using (privado.eh_ativo());
create policy mem_ins on public.membros for insert to authenticated with check (privado.eh_admin());
create policy mem_upd on public.membros for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
create policy mem_del on public.membros for delete to authenticated using (privado.eh_admin());

drop policy perfis_ver on public.perfis;
drop policy perfis_editar on public.perfis;
create policy perfis_ver on public.perfis for select to authenticated
  using (id = (select auth.uid()) or privado.eh_super()
         or exists (select 1 from public.membros m where m.perfil_id = perfis.id and m.empresa_id = (select privado.empresa_atual())));
create policy perfis_editar on public.perfis for update to authenticated
  using (id = (select auth.uid()) or privado.eh_super())
  with check (id = (select auth.uid()) or privado.eh_super());

-- Quem é membro de qual empresa: o admin não muda o próprio acesso
create or replace function public.proteger_membro() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if not privado.eh_super() and coalesce(old.perfil_id, new.perfil_id) = auth.uid() then
    raise exception 'Você não pode alterar o seu próprio acesso. Peça a outro Administrador.';
  end if;
  if tg_op = 'UPDATE' then new.empresa_id := old.empresa_id; new.perfil_id := old.perfil_id; new.criado_em := old.criado_em; end if;
  if tg_op = 'INSERT' then new.criado_por := auth.uid(); end if;
  return coalesce(new, old);
end $f$;
create trigger proteger_membro before insert or update or delete on public.membros
  for each row execute function public.proteger_membro();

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
      privado.diferencas(jsonb_build_object('papel', old.papel, 'situacao', old.situacao),
                         jsonb_build_object('papel', new.papel, 'situacao', new.situacao), '', array[]::text[]));
  end if;
  return null;
end $f$;
create trigger log_membros after insert or update or delete on public.membros
  for each row execute function public.log_membros();

-- Perfil: só a conta gestora muda e-mail e marcação de gestora; empresa atual e troca de senha só pelas funções próprias
create or replace function public.proteger_perfil() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  -- Rotinas do servidor (criação de usuário, senha provisória) não passam por esta trava
  if auth.uid() is null or coalesce(auth.role(), '') = 'service_role' then return new; end if;
  if not privado.eh_super() then
    if new.email is distinct from old.email or new.super_admin is distinct from old.super_admin
       or new.papel is distinct from old.papel or new.situacao is distinct from old.situacao then
      raise exception 'Somente a conta gestora iSafe pode alterar estes dados.';
    end if;
  elsif old.id = auth.uid() and not new.super_admin then
    raise exception 'Você não pode remover o seu próprio acesso de gestora.';
  end if;
  if coalesce(current_setting('sst.sistema', true), '') <> '1' then
    new.empresa_atual := old.empresa_atual;
    new.trocar_senha := old.trocar_senha;
  end if;
  return new;
end $f$;

create or replace function public.log_perfis() returns trigger
language plpgsql security definer set search_path = public as $f$
declare mud jsonb;
begin
  if tg_op = 'INSERT' then
    perform privado.registrar('perfis', new.id::text, new.nome, 'criou',
      jsonb_build_array(jsonb_build_object('campo','email','de',null,'para',new.email)));
    return null;
  end if;
  mud := privado.diferencas(to_jsonb(old), to_jsonb(new), '',
           array['aprovado_em','aprovado_por','criado_em','id','empresa_atual','trocar_senha','papel','situacao']);
  if jsonb_array_length(mud) > 0 then
    perform privado.registrar('perfis', new.id::text, new.nome, 'alterou', mud);
  end if;
  return null;
end $f$;

-- Novo login: só cria o perfil. O acesso a empresas é dado pelo Administrador.
create or replace function public.novo_usuario() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  insert into public.perfis (id, nome, email, papel, situacao, aprovado_em)
  values (new.id, coalesce(new.raw_user_meta_data->>'nome', ''), coalesce(new.email, ''), 'padrao', 'ativo', now())
  on conflict (id) do nothing;
  return new;
end $f$;

-- ── 7. Auditoria e funções que já existiam, agora por empresa ────────
create or replace function privado.registrar(tab text, rid text, rotulo text, acao text, mud jsonb) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if coalesce(current_setting('sst.sem_log', true), '') = '1' then return; end if;
  insert into public.auditoria (usuario, usuario_nome, tabela, registro_id, registro, acao, mudancas, empresa_id)
  values (auth.uid(),
          coalesce((select nome from public.perfis where id = auth.uid()), case when auth.uid() is null then 'Sistema' else '' end),
          tab, rid, coalesce(rotulo, ''), acao, coalesce(mud, '[]'::jsonb),
          coalesce(nullif(current_setting('sst.empresa_log', true), '')::uuid, privado.empresa_atual()));
end $f$;

create or replace function privado.nome_usuario(u uuid) returns text
language sql stable security definer set search_path = public as $f$
  select p.nome from public.perfis p
   where p.id = u and privado.eh_ativo()
     and (p.super_admin or exists (select 1 from public.membros m where m.perfil_id = u and m.empresa_id = privado.empresa_atual()));
$f$;

create or replace function privado.validar_responsavel(u uuid) returns void
language plpgsql stable security definer set search_path = public as $f$
begin
  if not exists (select 1 from public.perfis p where p.id = u
                  and (p.super_admin or exists (select 1 from public.membros m where m.perfil_id = u
                       and m.empresa_id = privado.empresa_atual() and m.situacao = 'ativo'))) then
    raise exception 'O responsável escolhido não é um usuário ativo desta empresa.';
  end if;
end $f$;

create or replace function privado.dono_relatorio(rid uuid) returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.relatorios r where r.id = rid and r.empresa_id = privado.empresa_atual()
                 and (r.responsavel = auth.uid() or privado.eh_admin()));
$f$;

create or replace function privado.pode_mexer_relatorio(pasta text) returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.eh_ativo() and exists (select 1 from public.relatorios r
    where r.id::text = pasta and r.empresa_id = privado.empresa_atual() and (r.responsavel = auth.uid() or privado.eh_admin()));
$f$;

create or replace function privado.pode_mexer_inspecao(pasta text) returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.eh_ativo() and exists (select 1 from public.inspecoes i
    where i.id::text = pasta and i.empresa_id = privado.empresa_atual() and (i.responsavel = auth.uid() or privado.eh_admin()));
$f$;

create or replace function privado.tem_replica(rid uuid) returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.acoes_replicadas a join public.tecnicos t on t.id = a.tecnico_id
                 where a.relatorio_id = rid and t.perfil_id = auth.uid() and a.empresa_id = privado.empresa_atual());
$f$;

create or replace function privado.sou_tecnico(tid uuid) returns boolean
language sql stable security definer set search_path = public as $f$
  select exists (select 1 from public.tecnicos t where t.id = tid and t.perfil_id = auth.uid() and t.empresa_id = privado.empresa_atual());
$f$;

create or replace function privado.validar_pai(pai uuid) returns text
language plpgsql stable security definer set search_path = public as $f$
declare un text;
begin
  select r.unidade into un from public.relatorios r
   where r.id = pai and r.tipo = 'niat' and r.empresa_id = privado.empresa_atual()
     and (r.responsavel = auth.uid() or privado.eh_admin());
  if un is null then raise exception 'NIAT de origem não encontrada ou sem permissão.'; end if;
  return un;
end $f$;

create or replace function privado.aplicar_numero(r relatorios) returns relatorios
language plpgsql security definer set search_path = public as $f$
declare
  m text[]; prefixo text; seq int; ano_n int; txt text;
begin
  prefixo := case when r.tipo = '5pq' then '5PQ' else 'NIAT' end;
  txt := upper(regexp_replace(coalesce(r.numero, ''), '\s+', '', 'g'));
  m := regexp_match(txt, '^0*([0-9]{1,6})$');
  if m is null then
    m := regexp_match(txt, '^(?:NIAT|5PQ)-[A-Z0-9]+-0*([0-9]{1,6})(?:/[0-9]{4})?$');
  end if;
  if m is null then
    m := regexp_match(txt, '^0*([0-9]{1,6})[/-][0-9]{2,4}$');
  end if;
  if m is null then
    raise exception 'Informe só o número sequencial (ex.: 28). Tipo, unidade e ano são preenchidos automaticamente.';
  end if;
  seq := m[1]::int;
  if seq < 1 then raise exception 'O número precisa ser maior que zero.'; end if;
  ano_n := coalesce(extract(year from r.data_ocorrencia)::int, r.ano, extract(year from current_date)::int);
  r.numero := prefixo || '-' || r.unidade || '-' || lpad(seq::text, 3, '0') || '/' || ano_n;
  r.sequencia := seq;
  r.ano := ano_n;
  insert into public.contadores as c (empresa_id, tipo, unidade, ano, ultimo) values (r.empresa_id, r.tipo, r.unidade, ano_n, seq)
  on conflict (empresa_id, tipo, unidade, ano) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
  return r;
end;
$f$;

create or replace function public.numerar_relatorio() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  seq int;
  base_ano int;
begin
  new.criado_por := coalesce(auth.uid(), new.criado_por);
  if not privado.eh_admin() or new.responsavel is null then
    new.responsavel := new.criado_por;
  end if;
  if new.tipo = 'niat' then
    new.niat_id := null;
  elsif new.niat_id is not null then
    new.unidade := privado.validar_pai(new.niat_id);
    select responsavel into new.responsavel from public.relatorios where id = new.niat_id;
  end if;
  perform privado.validar_responsavel(new.responsavel);

  if coalesce(trim(new.numero), '') <> '' then
    new.ano := null;
    new := privado.aplicar_numero(new);
  else
    base_ano := extract(year from coalesce(new.data_ocorrencia, current_date))::int;
    insert into public.contadores as c (empresa_id, tipo, unidade, ano, ultimo)
    values (new.empresa_id, new.tipo, new.unidade, base_ano, 1)
    on conflict (empresa_id, tipo, unidade, ano) do update set ultimo = c.ultimo + 1
    returning ultimo into seq;
    new.ano       := base_ano;
    new.sequencia := seq;
    if new.tipo = 'niat' then new.numero := 'NIAT'; else new.numero := '5PQ'; end if;
    new.numero := new.numero || '-' || new.unidade || '-' || lpad(seq::text, 3, '0') || '/' || base_ano;
  end if;
  new.criado_em  := now();
  new.atualizado_por := new.criado_por;
  new.atualizado_em  := now();
  return new;
end;
$f$;

create or replace function public.numerar_inspecao() returns trigger
language plpgsql security definer set search_path = public as $f$
declare seq int; m text[];
begin
  if tg_op = 'INSERT' then
    new.criado_por := coalesce(auth.uid(), new.criado_por);
    if not privado.eh_admin() or new.responsavel is null then new.responsavel := new.criado_por; end if;
    new.criado_em := now();
  else
    new.criado_por := old.criado_por; new.criado_em := old.criado_em; new.empresa_id := old.empresa_id;
    if not privado.eh_admin() and coalesce(current_setting('sst.transferindo', true), '') <> '1' then new.responsavel := old.responsavel; end if;
    if new.unidade <> old.unidade then new.unidade := old.unidade; end if;
  end if;
  new.numero := upper(regexp_replace(coalesce(trim(new.numero), ''), '\s+', '', 'g'));
  if new.numero = '' then
    if tg_op = 'UPDATE' then new.numero := old.numero; new.sequencia := old.sequencia; new.ano := old.ano;
    else
      new.ano := extract(year from coalesce(new.data, current_date))::int;
      insert into public.contadores as c (empresa_id, tipo, unidade, ano, ultimo) values (new.empresa_id, 'insp', new.unidade, new.ano, 1)
      on conflict (empresa_id, tipo, unidade, ano) do update set ultimo = c.ultimo + 1 returning ultimo into seq;
      new.sequencia := seq;
      new.numero := 'INSP-' || new.unidade || '-' || lpad(seq::text, 3, '0') || '/' || new.ano;
    end if;
  elsif tg_op = 'INSERT' or new.numero <> old.numero then
    m := regexp_match(new.numero, '^INSP-([A-Z0-9]+)-0*([0-9]{1,6})/([0-9]{4})$');
    if m is not null then
      new.sequencia := m[2]::int; new.ano := m[3]::int;
      if m[1] = new.unidade then
        insert into public.contadores as c (empresa_id, tipo, unidade, ano, ultimo) values (new.empresa_id, 'insp', new.unidade, new.ano, new.sequencia)
        on conflict (empresa_id, tipo, unidade, ano) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
      end if;
    else
      new.sequencia := null; new.ano := extract(year from coalesce(new.data, current_date))::int;
    end if;
  end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $f$;

create or replace function public.proximo_numero(p_tipo text, p_unidade text, p_ano integer) returns text
language sql stable security definer set search_path = public as $f$
  select (case when p_tipo = 'niat' then 'NIAT' else '5PQ' end) || '-' || p_unidade || '-' ||
         lpad((coalesce((select ultimo from public.contadores c where c.empresa_id = privado.empresa_atual()
                and c.tipo = p_tipo and c.unidade = p_unidade and c.ano = p_ano), 0) + 1)::text, 3, '0')
         || '/' || p_ano::text
  where privado.eh_ativo();
$f$;

create or replace function public.transferir_inspecao(p_id uuid, p_novo uuid, p_motivo text default '') returns void
language plpgsql security definer set search_path = public as $f$
declare i record;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  perform privado.validar_responsavel(p_novo);
  select * into i from public.inspecoes where id = p_id and empresa_id = privado.empresa_atual();
  if i is null then raise exception 'Inspeção não encontrada.'; end if;
  if not (privado.eh_admin() or i.responsavel = auth.uid()) then raise exception 'Você só pode transferir inspeções que estão com você.'; end if;
  perform set_config('sst.transferindo', '1', true);
  update public.inspecoes set responsavel = p_novo where id = p_id;
  perform set_config('sst.transferindo', '', true);
  perform privado.registrar('inspecoes', p_id::text, i.numero, 'alterou',
    jsonb_build_array(jsonb_build_object('campo', 'Transferida para', 'de', coalesce(privado.nome_usuario(i.responsavel), ''),
      'para', (select nome from public.perfis where id = p_novo) || case when coalesce(trim(p_motivo), '') <> '' then ' — motivo: ' || trim(p_motivo) else '' end)));
end $f$;

create or replace function public.transferir_relatorios(p_ids uuid[], p_novo uuid, p_motivo text default '') returns integer
language plpgsql security definer set search_path = public as $f$
declare r record; n int := 0; novo_nome text;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  perform privado.validar_responsavel(p_novo);
  novo_nome := (select nome from public.perfis where id = p_novo);
  for r in select * from public.relatorios where id = any(p_ids) and empresa_id = privado.empresa_atual() loop
    if r.tipo = '5pq' and r.niat_id is not null then
      raise exception 'O % segue a NIAT de origem. Transfira a NIAT, e ele vai junto.', r.numero;
    end if;
    if not (privado.eh_admin() or r.responsavel = auth.uid()) then
      raise exception 'Você só pode transferir relatórios que estão com você (%).', r.numero;
    end if;
    if r.responsavel is distinct from p_novo then
      perform set_config('sst.transferindo', '1', true);
      update public.relatorios set responsavel = p_novo where id = r.id;
      perform set_config('sst.transferindo', '', true);
      perform privado.registrar('relatorios', r.id::text, r.numero, 'alterou',
        jsonb_build_array(jsonb_build_object('campo', 'Transferido para', 'de', coalesce(privado.nome_usuario(r.responsavel), ''), 'para', novo_nome || case when coalesce(trim(p_motivo), '') <> '' then ' — motivo: ' || trim(p_motivo) else '' end)));
      n := n + 1;
    end if;
  end loop;
  return n;
end $f$;

create or replace function public.travar_relatorio() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  excluindo boolean := coalesce(current_setting('sst.excluindo_usuario', true), '') = '1';
  transferindo boolean := coalesce(current_setting('sst.transferindo', true), '') = '1';
begin
  new.id := old.id; new.tipo := old.tipo; new.unidade := old.unidade; new.criado_em := old.criado_em;
  new.empresa_id := old.empresa_id;
  if not excluindo then new.criado_por := old.criado_por; end if;

  if coalesce(trim(new.numero), '') = '' or new.numero = old.numero then
    new.numero := old.numero; new.sequencia := old.sequencia; new.ano := old.ano;
    if new.data_ocorrencia is not null and extract(year from new.data_ocorrencia)::int is distinct from old.ano and old.sequencia is not null then
      new.numero := old.sequencia::text;
      new := privado.aplicar_numero(new);
    end if;
  else
    new.ano := old.ano;
    new := privado.aplicar_numero(new);
  end if;

  if old.tipo = 'niat' then
    new.niat_id := null;
  elsif old.niat_id is not null then
    new.niat_id := old.niat_id;
  elsif new.niat_id is not null then
    if privado.validar_pai(new.niat_id) <> old.unidade then raise exception 'A NIAT escolhida é de outra unidade.'; end if;
  end if;

  if new.responsavel is distinct from old.responsavel then
    if not (privado.eh_admin() or transferindo) then new.responsavel := old.responsavel;
    else perform privado.validar_responsavel(new.responsavel); end if;
  end if;

  if excluindo then new.atualizado_em := old.atualizado_em;
  else new.atualizado_por := auth.uid(); new.atualizado_em := now(); end if;
  return new;
end;
$f$;

create or replace function public.tem_senha_epi(p_colab uuid) returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.eh_ativo() and exists (select 1 from public.colaborador_senha s join public.colaboradores c on c.id = s.colaborador_id
                                         where s.colaborador_id = p_colab and c.empresa_id = privado.empresa_atual());
$f$;

create or replace function public.definir_senha_epi(p_colab uuid, p_nova text, p_atual text default null) returns void
language plpgsql security definer set search_path = public, extensions as $f$
declare h text;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  if not exists (select 1 from public.colaboradores where id = p_colab and empresa_id = privado.empresa_atual()) then
    raise exception 'Colaborador não encontrado.';
  end if;
  if p_nova !~ '^[0-9]{4,6}$' then raise exception 'A senha precisa ter de 4 a 6 números.'; end if;
  select hash into h from public.colaborador_senha where colaborador_id = p_colab;
  if h is not null and not privado.eh_admin() and (p_atual is null or crypt(p_atual, h) <> h) then
    raise exception 'Senha atual incorreta. Só o Administrador pode redefinir sem a senha atual.';
  end if;
  insert into public.colaborador_senha (colaborador_id, hash, empresa_id) values (p_colab, crypt(p_nova, gen_salt('bf')), privado.empresa_atual())
  on conflict (colaborador_id) do update set hash = excluded.hash, definida_em = now();
  perform privado.registrar('colaboradores', p_colab::text, (select nome from public.colaboradores where id = p_colab),
    'alterou', '[{"campo":"Senha da assinatura de EPI","de":"","para":"definida"}]'::jsonb);
end $f$;

create or replace function public.validar_entrega_epi() returns trigger
language plpgsql security definer set search_path = public, extensions as $f$
declare h text;
begin
  if tg_op = 'INSERT' then
    if jsonb_array_length(new.itens) = 0 then raise exception 'Inclua pelo menos um EPI na entrega.'; end if;
    if not exists (select 1 from public.colaboradores where id = new.colaborador_id and empresa_id = new.empresa_id) then
      raise exception 'Colaborador não encontrado.';
    end if;
    new.entregue_por := auth.uid();
    new.entregue_por_nome := coalesce((select nome from public.perfis where id = auth.uid()), '');
    new.criado_em := now();
    if new.assinatura = 'senha' then
      select hash into h from public.colaborador_senha where colaborador_id = new.colaborador_id;
      if h is null then raise exception 'Este colaborador ainda não tem senha cadastrada.'; end if;
      if new.senha is null or crypt(new.senha, h) <> h then raise exception 'Senha do colaborador incorreta.'; end if;
      new.validado_em := now();
    else
      new.validado_em := null;
    end if;
  else
    new.colaborador_id := old.colaborador_id; new.data := old.data; new.itens := old.itens;
    new.assinatura := old.assinatura; new.validado_em := old.validado_em; new.termo := old.termo;
    new.entregue_por := old.entregue_por; new.entregue_por_nome := old.entregue_por_nome; new.criado_em := old.criado_em;
    new.empresa_id := old.empresa_id;
    if old.arquivo <> '' and new.arquivo <> old.arquivo and not privado.eh_admin() then new.arquivo := old.arquivo; end if;
  end if;
  new.senha := null;
  return new;
end $f$;

create or replace function public.baixar_estoque_entrega() returns trigger
language plpgsql security definer set search_path = public as $f$
declare it jsonb;
begin
  for it in select * from jsonb_array_elements(new.itens) loop
    if (it->>'epi_id') is not null then
      insert into public.epi_movimentos (empresa_id, epi_id, unidade, tipo, quantidade, data, entrega_id, criado_por)
      values (new.empresa_id, (it->>'epi_id')::uuid, new.unidade, 'saida', coalesce((it->>'qtd')::int, 1), new.data, new.id, new.entregue_por);
    end if;
  end loop;
  return null;
end $f$;

create or replace function public.devolver_ao_estoque() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  new.criado_por := coalesce(auth.uid(), new.criado_por);
  if new.destino = 'estoque' and new.epi_id is not null then
    insert into public.epi_movimentos (empresa_id, epi_id, unidade, tipo, quantidade, data, obs, criado_por)
    values (new.empresa_id, new.epi_id, (select unidade from public.colaboradores where id = new.colaborador_id and empresa_id = new.empresa_id),
            'devolucao', new.quantidade, new.data,
            'Devolução de ' || coalesce((select nome from public.colaboradores where id = new.colaborador_id and empresa_id = new.empresa_id), ''), new.criado_por);
  end if;
  return new;
end $f$;

create or replace function public.aplicar_evento_extintor() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  new.criado_por := coalesce(auth.uid(), new.criado_por);
  new.criado_por_nome := coalesce((select nome from public.perfis where id = new.criado_por), '');
  if not exists (select 1 from public.extintores where id = new.extintor_id and empresa_id = new.empresa_id) then
    raise exception 'Extintor não encontrado.';
  end if;
  if new.tipo = 'recarga' then
    update public.extintores set recarga = new.data,
      validade = coalesce(new.validade, (date_trunc('month', new.data) + interval '1 year')::date) where id = new.extintor_id;
    new.validade := coalesce(new.validade, (date_trunc('month', new.data) + interval '1 year')::date);
  elsif new.tipo = 'teste_hidrostatico' then
    update public.extintores set teste_hidro = coalesce(new.validade, (new.data + interval '5 years')::date) where id = new.extintor_id;
    new.validade := coalesce(new.validade, (new.data + interval '5 years')::date);
  elsif new.tipo = 'baixa' then
    update public.extintores set ativo = false where id = new.extintor_id;
  elsif new.tipo = 'reativacao' then
    update public.extintores set ativo = true where id = new.extintor_id;
  end if;
  return new;
end $f$;

create or replace function public.ajustar_extintor() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  new.codigo := upper(trim(new.codigo));
  if new.codigo = '' then raise exception 'Informe o código do extintor.'; end if;
  if tg_op = 'UPDATE' then new.criado_por := old.criado_por; new.criado_em := old.criado_em; new.empresa_id := old.empresa_id; end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $f$;

create or replace function public.ajustar_replica() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if tg_op = 'INSERT' then
    select nome into new.tecnico_nome from public.tecnicos where id = new.tecnico_id and empresa_id = new.empresa_id;
    select numero into new.origem_numero from public.relatorios where id = new.relatorio_id and empresa_id = new.empresa_id;
    new.criado_por := coalesce(auth.uid(), new.criado_por);
  else
    if not privado.dono_relatorio(old.relatorio_id) then
      new.relatorio_id := old.relatorio_id; new.acao_id := old.acao_id; new.acao := old.acao;
      new.prazo := old.prazo; new.tecnico_id := old.tecnico_id; new.tecnico_nome := old.tecnico_nome;
    end if;
    new.criado_por := old.criado_por; new.criado_em := old.criado_em; new.empresa_id := old.empresa_id;
    select numero into new.origem_numero from public.relatorios where id = new.relatorio_id and empresa_id = new.empresa_id;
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
$f$;

create or replace function public.extintor_publico(p_id uuid) returns json
language sql stable security definer set search_path = public as $f$
  select json_build_object('codigo', e.codigo, 'unidade', u.nome, 'local', e.local, 'tipo', e.tipo,
    'capacidade', e.capacidade, 'recarga', e.recarga, 'validade', e.validade, 'teste_hidro', e.teste_hidro, 'ativo', e.ativo,
    'empresa', em.nome,
    'ultima_inspecao', (select max(data) from public.extintor_eventos v where v.extintor_id = e.id and v.tipo = 'inspecao'))
  from public.extintores e
  join public.unidades u on u.sigla = e.unidade and u.empresa_id = e.empresa_id
  join public.empresas em on em.id = e.empresa_id
  where e.id = p_id;
$f$;

-- Logs genéricos: ignoram empresa_id e acham a unidade dentro da empresa
create or replace function public.log_cadastros() returns trigger
language plpgsql security definer set search_path = public as $f$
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
           coalesce((select nome from unidades where sigla = coalesce(n->>'unidade', o->>'unidade')
                       and empresa_id = coalesce(n->>'empresa_id', o->>'empresa_id')::uuid), coalesce(n->>'unidade', o->>'unidade'));
  elsif tg_table_name = 'acoes_replicadas' then
    rot := coalesce(n->>'origem_numero', o->>'origem_numero') || ' → ' || coalesce(n->>'tecnico_nome', o->>'tecnico_nome') || ': ' ||
           left(coalesce(n->>'acao', o->>'acao'), 80);
  else
    rot := coalesce(n->>'nome', o->>'nome');
  end if;
  if tg_op = 'INSERT' then
    ac := 'criou';
    mud := privado.diferencas('{}'::jsonb, n, '', array['id','criado_em','grupo_id','ordem','lista','tecnico_id','relatorio_id','acao_id','criado_por','atualizado_por','atualizado_em','origem_numero','tecnico_nome','perfil_id','empresa_id']);
  elsif tg_op = 'DELETE' then
    ac := 'excluiu'; mud := '[]'::jsonb;
  else
    mud := privado.diferencas(o, n, '', array['id','criado_em','atualizado_em','atualizado_por','origem_numero','empresa_id']);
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
$f$;

create or replace function public.log_modulos() returns trigger
language plpgsql security definer set search_path = public as $f$
declare o jsonb; n jsonb; r jsonb; rot text; ac text; mud jsonb;
  ign text[] := array['id','criado_em','atualizado_em','atualizado_por','criado_por','criado_por_nome','sequencia','ano','senha','entregue_por','entregue_por_nome','validado_em','termo','modelo_id','extintor_id','colaborador_id','ordem','funcao_id','epi_id','entrega_id','epis','empresa_id'];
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
end $f$;

create or replace function public.log_relatorios() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  mud jsonb;
  ign text[] := array['atualizado_em','atualizado_por','dados','resumo','sequencia','ano','criado_em','criado_por','id','situacao_desde','empresa_id'];
begin
  if tg_op = 'INSERT' then
    perform privado.registrar('relatorios', new.id::text, new.numero, 'criou',
      jsonb_build_array(jsonb_build_object('campo','responsavel','de',null,'para',(select to_jsonb(nome) from perfis where id = new.responsavel))));
    return null;
  elsif tg_op = 'DELETE' then
    perform privado.registrar('relatorios', old.id::text, old.numero, 'excluiu', '[]'::jsonb);
    return null;
  end if;
  mud := privado.diferencas(to_jsonb(old) - 'responsavel', to_jsonb(new) - 'responsavel', '', ign)
      || privado.diferencas(old.dados -> 'campos', new.dados -> 'campos', 'campos.', array[]::text[])
      || privado.diferencas(old.dados - 'campos', new.dados - 'campos', '', array[]::text[]);
  if new.responsavel is distinct from old.responsavel then
    mud := mud || jsonb_build_array(jsonb_build_object('campo','responsavel',
      'de', (select to_jsonb(nome) from perfis where id = old.responsavel),
      'para', (select to_jsonb(nome) from perfis where id = new.responsavel)));
  end if;
  if jsonb_array_length(mud) > 0 then
    perform privado.registrar('relatorios', new.id::text, new.numero, 'alterou', mud);
  end if;
  return null;
end;
$f$;

-- Excluir usuário = tirar da empresa atual (passa os relatórios dela para outro).
-- A conta de login só é apagada quando não sobra acesso a nenhuma empresa.
create or replace function public.excluir_usuario(alvo uuid, novo_responsavel uuid default null) returns text
language plpgsql security definer set search_path = public as $f$
declare
  p public.perfis%rowtype;
  emp uuid := privado.empresa_atual();
  qtd int;
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode excluir usuários.'; end if;
  if alvo = auth.uid() then raise exception 'Você não pode excluir o seu próprio usuário.'; end if;
  select * into p from public.perfis where id = alvo;
  if not found or not exists (select 1 from public.membros where perfil_id = alvo and empresa_id = emp) then
    raise exception 'Usuário não encontrado nesta empresa.';
  end if;
  if p.super_admin then raise exception 'A conta gestora iSafe não pode ser excluída.'; end if;

  select count(*) into qtd from public.relatorios where responsavel = alvo and empresa_id = emp;
  if qtd > 0 then
    if novo_responsavel is null then
      raise exception 'Este usuário é responsável por % relatório(s). Escolha quem vai assumir.', qtd;
    end if;
    if novo_responsavel = alvo then raise exception 'Escolha outro usuário para assumir os relatórios.'; end if;
    perform privado.validar_responsavel(novo_responsavel);
  end if;

  perform set_config('sst.excluindo_usuario', '1', true);
  update public.relatorios set responsavel = novo_responsavel where responsavel = alvo and empresa_id = emp;
  update public.inspecoes set responsavel = coalesce(novo_responsavel, auth.uid()) where responsavel = alvo and empresa_id = emp;
  perform set_config('sst.excluindo_usuario', '', true);
  update public.tecnicos set perfil_id = null where perfil_id = alvo and empresa_id = emp;

  delete from public.membros where perfil_id = alvo and empresa_id = emp;
  if qtd > 0 then
    perform privado.registrar('relatorios', alvo::text, p.nome, 'alterou', jsonb_build_array(jsonb_build_object(
      'campo','relatorios_transferidos','de', qtd, 'para', (select nome from public.perfis where id = novo_responsavel))));
  end if;

  if not exists (select 1 from public.membros where perfil_id = alvo) then
    perform set_config('sst.excluindo_usuario', '1', true);
    update public.relatorios set criado_por = null where criado_por = alvo;
    update public.relatorios set atualizado_por = null where atualizado_por = alvo;
    update public.relatorios set responsavel = null where responsavel = alvo;
    perform set_config('sst.excluindo_usuario', '', true);
    update public.perfis set aprovado_por = null where aprovado_por = alvo;
    delete from auth.users where id = alvo;
  end if;
  return p.nome;
end $f$;

-- ── 8. Funções novas: acesso, troca de empresa, gestão de empresas ───
create or replace function public.meu_acesso() returns json
language sql stable security definer set search_path = public as $f$
  select json_build_object(
    'id', p.id, 'nome', p.nome, 'email', p.email, 'super', p.super_admin, 'trocar_senha', p.trocar_senha,
    'empresa_atual', privado.empresa_atual(),
    'empresas', coalesce((
      select json_agg(json_build_object('id', e.id, 'nome', e.nome, 'cnpj', e.cnpj, 'ativa', e.ativa, 'modelo', e.modelo,
                                        'papel', case when p.super_admin then 'admin' else m.papel end) order by e.modelo, e.nome)
        from public.empresas e
        left join public.membros m on m.empresa_id = e.id and m.perfil_id = p.id
       where (p.super_admin) or (m.situacao = 'ativo' and e.ativa)), '[]'::json))
  from public.perfis p where p.id = auth.uid();
$f$;

create or replace function public.escolher_empresa(p_id uuid) returns void
language plpgsql security definer set search_path = public as $f$
begin
  if auth.uid() is null then raise exception 'Faça login.'; end if;
  if not (privado.eh_super() and exists (select 1 from public.empresas where id = p_id))
     and not exists (select 1 from public.membros m join public.empresas e on e.id = m.empresa_id
                      where m.perfil_id = auth.uid() and m.empresa_id = p_id and m.situacao = 'ativo' and e.ativa) then
    raise exception 'Você não tem acesso a esta empresa.';
  end if;
  perform set_config('sst.sistema', '1', true);
  update public.perfis set empresa_atual = p_id where id = auth.uid();
  perform set_config('sst.sistema', '', true);
end $f$;

create or replace function public.senha_trocada() returns void
language plpgsql security definer set search_path = public as $f$
begin
  perform set_config('sst.sistema', '1', true);
  update public.perfis set trocar_senha = false where id = auth.uid();
  perform set_config('sst.sistema', '', true);
end $f$;

-- Quem pode gerenciar usuários de uma empresa: gestora iSafe ou admin ativo dela
create or replace function public.pode_gerenciar(p_empresa uuid) returns boolean
language sql stable security definer set search_path = public as $f$
  select privado.eh_super()
      or exists (select 1 from public.membros m join public.empresas e on e.id = m.empresa_id
                  where m.empresa_id = p_empresa and m.perfil_id = auth.uid()
                    and m.papel = 'admin' and m.situacao = 'ativo' and e.ativa);
$f$;

-- Dá acesso a uma empresa para um usuário que já tem login
create or replace function public.adicionar_membro(p_empresa uuid, p_perfil uuid, p_papel text default 'padrao') returns void
language plpgsql security definer set search_path = public as $f$
begin
  if not public.pode_gerenciar(p_empresa) then raise exception 'Você não pode gerenciar usuários desta empresa.'; end if;
  if p_papel not in ('admin', 'padrao') then raise exception 'Papel inválido.'; end if;
  if exists (select 1 from public.membros where empresa_id = p_empresa and perfil_id = p_perfil) then
    raise exception 'Este usuário já tem acesso a esta empresa.';
  end if;
  perform set_config('sst.empresa_log', p_empresa::text, true);
  insert into public.membros (empresa_id, perfil_id, papel, situacao, criado_por) values (p_empresa, p_perfil, p_papel, 'ativo', auth.uid());
  perform set_config('sst.empresa_log', '', true);
  -- quem ainda não tem empresa escolhida já entra nesta
  perform set_config('sst.sistema', '1', true);
  update public.perfis set empresa_atual = p_empresa where id = p_perfil and empresa_atual is null;
  perform set_config('sst.sistema', '', true);
end $f$;

-- Copia checklists, Ishikawa e listas de uma empresa para outra
create or replace function privado.copiar_padrao(origem uuid, destino uuid) returns void
language plpgsql security definer set search_path = public as $f$
declare r record; novo uuid;
begin
  perform set_config('sst.sem_log', '1', true);
  for r in select * from public.checklist_modelos where empresa_id = origem loop
    insert into public.checklist_modelos (empresa_id, nr, titulo, descricao, ordem, ativo)
    values (destino, r.nr, r.titulo, r.descricao, r.ordem, r.ativo) returning id into novo;
    insert into public.checklist_itens (empresa_id, modelo_id, texto, ordem, ativo)
    select destino, novo, texto, ordem, ativo from public.checklist_itens where modelo_id = r.id;
  end loop;
  for r in select * from public.ishikawa_grupos where empresa_id = origem loop
    insert into public.ishikawa_grupos (empresa_id, chave, nome, icone, ordem, ativo)
    values (destino, r.chave, r.nome, r.icone, r.ordem, r.ativo) returning id into novo;
    insert into public.ishikawa_itens (empresa_id, grupo_id, texto, ordem, ativo)
    select destino, novo, texto, ordem, ativo from public.ishikawa_itens where grupo_id = r.id;
  end loop;
  insert into public.opcoes_lista (empresa_id, lista, texto, ordem, ativo)
  select destino, lista, texto, ordem, ativo from public.opcoes_lista where empresa_id = origem;
  perform set_config('sst.sem_log', '', true);
end $f$;

create or replace function public.criar_empresa(p_nome text, p_cnpj text default '') returns uuid
language plpgsql security definer set search_path = public as $f$
declare novo uuid; v_modelo uuid;
begin
  if not privado.eh_super() then raise exception 'Somente a conta gestora iSafe cria empresas.'; end if;
  if coalesce(trim(p_nome), '') = '' then raise exception 'Informe o nome da empresa.'; end if;
  if exists (select 1 from public.empresas where lower(nome) = lower(trim(p_nome))) then
    raise exception 'Já existe uma empresa com este nome.';
  end if;
  insert into public.empresas (nome, cnpj, criado_por) values (trim(p_nome), coalesce(trim(p_cnpj), ''), auth.uid()) returning id into novo;
  select e.id into v_modelo from public.empresas e where e.modelo order by e.criado_em limit 1;
  if v_modelo is not null then perform privado.copiar_padrao(v_modelo, novo); end if;
  return novo;
end $f$;

create or replace function public.lista_empresas() returns table (
  id uuid, nome text, cnpj text, ativa boolean, modelo boolean, obs text, criado_em timestamptz,
  usuarios int, administradores text)
language sql stable security definer set search_path = public as $f$
  select e.id, e.nome, e.cnpj, e.ativa, e.modelo, e.obs, e.criado_em,
         (select count(*)::int from public.membros m where m.empresa_id = e.id and m.situacao = 'ativo'),
         (select string_agg(p.nome, ', ' order by p.nome) from public.membros m join public.perfis p on p.id = m.perfil_id
           where m.empresa_id = e.id and m.papel = 'admin' and m.situacao = 'ativo')
    from public.empresas e
   where privado.eh_super()
   order by e.modelo, e.nome;
$f$;

-- Copia o padrão atual da DB para a empresa-modelo iSafe
select privado.copiar_padrao((select id from public.empresas where nome = 'DB Agronegócios'),
                             (select id from public.empresas where modelo));

-- ── 9. Telas (views) ─────────────────────────────────────────────────
create or replace view public.lista_relatorios with (security_invoker = true) as
 select r.id, r.tipo, r.numero, r.sequencia, r.ano, r.unidade, u.nome as unidade_nome,
    r.classificacao, r.data_ocorrencia, r.envolvido, r.resumo, r.situacao, r.situacao_desde, r.situacao_obs,
    r.niat_id, n.numero as niat_numero, r.criado_por, privado.nome_usuario(r.criado_por) as autor,
    r.responsavel, privado.nome_usuario(r.responsavel) as responsavel_nome, r.criado_em, r.atualizado_em
   from relatorios r
   join unidades u on u.sigla = r.unidade and u.empresa_id = r.empresa_id
   left join relatorios n on n.id = r.niat_id;

create view public.equipe with (security_invoker = true) as
 select p.id, p.nome, p.email, m.papel, m.situacao, m.criado_em, p.super_admin
   from public.membros m join public.perfis p on p.id = m.perfil_id
  where m.empresa_id = (select privado.empresa_atual());

-- ── 10. Arquivos de EPI: só da empresa atual ─────────────────────────
drop policy epi_arq_env on storage.objects;
drop policy epi_arq_ver on storage.objects;
create policy epi_arq_env on storage.objects for insert to authenticated
  with check (bucket_id = 'epi' and privado.eh_ativo()
              and exists (select 1 from public.colaboradores c where c.id::text = (storage.foldername(name))[1]));
create policy epi_arq_ver on storage.objects for select to authenticated
  using (bucket_id = 'epi' and privado.eh_ativo()
         and exists (select 1 from public.colaboradores c where c.id::text = (storage.foldername(name))[1]));

revoke execute on function public.criar_empresa(text, text), public.lista_empresas(), public.meu_acesso(),
  public.escolher_empresa(uuid), public.senha_trocada(), public.pode_gerenciar(uuid),
  public.adicionar_membro(uuid, uuid, text) from anon;

-- ── 11. Permissões (aplicado em seguida: só usuários logados chamam as funções novas) ──
revoke execute on function public.criar_empresa(text, text), public.lista_empresas(), public.meu_acesso(),
  public.escolher_empresa(uuid), public.senha_trocada(), public.pode_gerenciar(uuid),
  public.adicionar_membro(uuid, uuid, text) from public, anon;
grant execute on function public.criar_empresa(text, text), public.lista_empresas(), public.meu_acesso(),
  public.escolher_empresa(uuid), public.senha_trocada(), public.pode_gerenciar(uuid),
  public.adicionar_membro(uuid, uuid, text) to authenticated;
revoke execute on function public.log_membros(), public.proteger_membro() from public, anon, authenticated;

-- ── 12. Trocar unidade de uma NIAT já salva (18/12/2026) ──
-- Ver migração "trocar_unidade_relatorio" no Supabase: travar_relatorio passa a aceitar a troca
-- quando sst.trocando_unidade = '1'; public.trocar_unidade_relatorio(p_id, p_unidade) renumera
-- com o próximo número livre da nova unidade e leva junto o 5 Porquês ligado.
