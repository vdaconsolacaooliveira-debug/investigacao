-- Cadastro de funcionários alimentado pela relação que sai do sistema de folha (7682 - Funcionários ativos CBO).
-- A base é a tabela colaboradores, já usada por EPI e eSocial: a mesma pessoa tem um cadastro só.
-- O código do funcionário se repete entre empregadores, então a chave é empregador + código.

create table public.empregadores (
  empresa_id uuid not null default privado.empresa_atual() references public.empresas(id),
  codigo text not null, nome text not null, unidade text, criado_em timestamptz not null default now(),
  primary key (empresa_id, codigo),
  constraint empregadores_unidade_fkey foreign key (empresa_id, unidade) references public.unidades (empresa_id, sigla)
);
create index on public.empregadores (empresa_id, unidade);
alter table public.empregadores enable row level security;
create policy isolamento_empresa on public.empregadores as restrictive for all to authenticated
  using (empresa_id = (select privado.empresa_atual())) with check (empresa_id = (select privado.empresa_atual()));
create policy fora_da_gestao on public.empregadores as restrictive for all to authenticated
  using (not (select privado.so_gestao())) with check (not (select privado.so_gestao()));
create policy emp_ver on public.empregadores for select to authenticated using (privado.eh_ativo());

alter table public.colaboradores add column empregador text not null default '';
alter table public.colaboradores add column cbo text not null default '';
alter table public.colaboradores add column nascimento date;
alter table public.colaboradores add column saiu_em date;   -- data da relação em que a pessoa deixou de constar
create index on public.colaboradores (empresa_id, empregador, matricula);

-- Carteira de trabalho: só o Administrador consulta
create table public.colaborador_ctps (
  colaborador_id uuid primary key references public.colaboradores(id) on delete cascade,
  empresa_id uuid not null default privado.empresa_atual() references public.empresas(id),
  numero text not null default '', serie text not null default ''
);
create index on public.colaborador_ctps (empresa_id);
alter table public.colaborador_ctps enable row level security;
create policy isolamento_empresa on public.colaborador_ctps as restrictive for all to authenticated
  using (empresa_id = (select privado.empresa_atual())) with check (empresa_id = (select privado.empresa_atual()));
create policy ctps_ver on public.colaborador_ctps for select to authenticated using (privado.eh_admin());
-- Gravação das duas tabelas só pelas funções abaixo
revoke all on public.empregadores, public.colaborador_ctps from anon;
revoke insert, update, delete, truncate on public.empregadores, public.colaborador_ctps from authenticated;

create or replace function privado.chave_nome(t text) returns text language sql immutable set search_path = public as
$f$ select lower(translate(privado.nome_limpo(t), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')) $f$;

-- Compara a relação com o cadastro e, se p_gravar, grava. A conferência na tela usa a mesma função, sem gravar,
-- então o que a pessoa vê antes é exatamente o que vai acontecer.
create or replace function public.importar_funcionarios(p_empregadores jsonb, p_lista jsonb, p_emissao date, p_saidas boolean, p_gravar boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $f$
declare emp uuid := privado.empresa_atual(); res jsonb; dup text; ruim text;
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode importar funcionários.'; end if;
  if coalesce(jsonb_array_length(p_lista), 0) = 0 then raise exception 'Nenhum funcionário na planilha.'; end if;
  perform pg_advisory_xact_lock(hashtext('importar_funcionarios' || emp::text));

  drop table if exists pg_temp.t_emp, pg_temp.t_f, pg_temp.t_saiu;
  create temp table t_emp on commit drop as
    select e->>'codigo' codigo, privado.nome_limpo(e->>'nome') nome, nullif(e->>'unidade', '') unidade, a.unidade antes
      from jsonb_array_elements(p_empregadores) e left join public.empregadores a on a.empresa_id = emp and a.codigo = e->>'codigo';
  select unidade into ruim from t_emp where unidade is not null and unidade not in (select sigla from public.unidades where empresa_id = emp) limit 1;
  if ruim is not null then raise exception 'Unidade não encontrada: %.', ruim; end if;

  create temp table t_f on commit drop as
    select o::int n, x->>'empregador' empregador, x->>'codigo' codigo, privado.nome_limpo(x->>'nome') nome, privado.chave_nome(x->>'nome') chave,
           coalesce(x->>'cbo', '') cbo, coalesce(x->>'ctps', '') ctps, coalesce(x->>'serie', '') serie,
           nullif(x->>'nascimento', '')::date nasc, nullif(x->>'admissao', '')::date adm, privado.nome_limpo(x->>'cargo') cargo,
           null::uuid cid, null::text un, null::uuid fid, 'novo'::text st, '{}'::text[] mud
      from jsonb_array_elements(p_lista) with ordinality l(x, o);
  if exists (select 1 from t_f where coalesce(codigo, '') = '' or nome = '' or empregador is null or empregador not in (select codigo from t_emp)) then
    raise exception 'Há linha sem código, sem nome ou sem empregador.'; end if;
  select 'empregador ' || empregador || ', código ' || codigo into dup from t_f group by empregador, codigo having count(*) > 1 limit 1;
  if dup is not null then raise exception 'Código repetido na planilha: %.', dup; end if;

  -- 1º: mesmo empregador e código, com o nome ou o nascimento confirmando que é a mesma pessoa (o código pode ter sido reaproveitado)
  update t_f f set cid = m.id from (
    select distinct on (f2.n) f2.n, c.id from t_f f2 join public.colaboradores c on c.empresa_id = emp and c.empregador = f2.empregador and c.matricula = f2.codigo
       and (privado.chave_nome(c.nome) = f2.chave or c.nascimento = f2.nasc) order by f2.n, c.ativo desc, c.criado_em) m where m.n = f.n;
  -- 2º: mesma pessoa em outro empregador ou cadastrada à mão: mesmo nome e nascimento, ou só o nome se o cadastro não tem nascimento
  update t_f f set cid = m.id from (
    select distinct on (p.n) p.n, p.id from (
      select distinct on (c.id) f2.n, c.id, c.ativo, c.criado_em from t_f f2 join public.colaboradores c on c.empresa_id = emp and privado.chave_nome(c.nome) = f2.chave
         and (c.nascimento = f2.nasc or c.nascimento is null)
       where f2.cid is null and not exists (select 1 from t_f z where z.cid = c.id) order by c.id, f2.n) p order by p.n, p.ativo desc, p.criado_em) m where m.n = f.n;

  update t_f f set un = e.unidade from t_emp e where e.codigo = f.empregador;
  update t_f f set fid = (select id from public.funcoes where empresa_id = emp and privado.chave_nome(nome) = privado.chave_nome(f.cargo) order by ativo desc, criado_em limit 1) where true;   -- a API recusa update sem where
  -- a unidade ajustada à mão é mantida; só segue o empregador quem estava na unidade dele, estava sem unidade ou mudou de empregador
  update t_f f set un = case when f.un is null then c.unidade
                             when c.unidade is null or c.empregador <> f.empregador or c.unidade is not distinct from (select antes from t_emp where codigo = f.empregador) then f.un
                             else c.unidade end
    from public.colaboradores c where c.id = f.cid;
  update t_f f set mud = array_remove(array[
      case when c.nome <> f.nome then 'nome' end, case when c.empregador <> f.empregador then 'empregador' end, case when c.matricula <> f.codigo then 'código' end,
      case when c.cbo <> f.cbo then 'CBO' end, case when f.cargo <> '' and (f.fid is null or c.funcao_id is distinct from f.fid) then 'cargo' end,
      case when f.nasc is not null and c.nascimento is distinct from f.nasc then 'nascimento' end, case when f.adm is not null and c.admissao is distinct from f.adm then 'admissão' end,
      case when c.unidade is distinct from f.un then 'unidade' end,
      case when (f.ctps <> '' or f.serie <> '') and not exists (select 1 from public.colaborador_ctps k where k.colaborador_id = c.id and k.numero = f.ctps and k.serie = f.serie) then 'CTPS' end], null),
      st = case when not c.ativo then 'voltou' else 'igual' end
    from public.colaboradores c where c.id = f.cid;
  update t_f set st = 'alterado' where st = 'igual' and mud <> '{}';

  -- quem constava num destes empregadores e não está mais na relação
  create temp table t_saiu on commit drop as
    select c.id, c.nome, c.empregador, c.matricula from public.colaboradores c
     where c.empresa_id = emp and c.ativo and c.empregador in (select codigo from t_emp) and not exists (select 1 from t_f f where f.cid = c.id);

  res := jsonb_build_object('total', (select count(*) from t_f), 'novos', (select count(*) from t_f where st = 'novo'), 'alterados', (select count(*) from t_f where st = 'alterado'),
    'iguais', (select count(*) from t_f where st = 'igual'), 'voltaram', (select count(*) from t_f where st = 'voltou'), 'sairam', (select count(*) from t_saiu),
    'cargos_novos', (select count(distinct privado.chave_nome(cargo)) from t_f where fid is null and cargo <> ''),
    'fora', (select count(*) from public.colaboradores c where c.empresa_id = emp and c.ativo and c.empregador <> '' and c.empregador not in (select codigo from t_emp)),
    'linhas', (select coalesce(jsonb_agg(jsonb_build_object('n', n, 'st', st, 'mud', mud) order by n), '[]') from t_f where st <> 'igual'),
    'lista_saida', (select coalesce(jsonb_agg(jsonb_build_object('nome', nome, 'empregador', empregador, 'codigo', matricula) order by nome), '[]') from t_saiu));
  if not coalesce(p_gravar, false) then return res; end if;

  -- um registro só no Histórico por importação, em vez de um por pessoa
  perform set_config('sst.sem_log', '1', true);
  insert into public.empregadores (empresa_id, codigo, nome, unidade) select emp, codigo, nome, unidade from t_emp
    on conflict (empresa_id, codigo) do update set nome = excluded.nome, unidade = excluded.unidade;
  insert into public.funcoes (empresa_id, nome, cbo)
    select distinct on (privado.chave_nome(cargo)) emp, cargo, mode() within group (order by cbo) from t_f where fid is null and cargo <> '' group by cargo order by privado.chave_nome(cargo), count(*) desc;
  update t_f f set fid = (select id from public.funcoes where empresa_id = emp and privado.chave_nome(nome) = privado.chave_nome(f.cargo) order by ativo desc, criado_em limit 1) where fid is null and cargo <> '';
  update public.funcoes g set cbo = x.cbo from (select fid, mode() within group (order by cbo) cbo from t_f where cbo <> '' group by fid) x where g.id = x.fid and g.cbo = '';
  update public.colaboradores c set nome = f.nome, empregador = f.empregador, matricula = f.codigo, cbo = f.cbo, funcao_id = coalesce(f.fid, c.funcao_id),
      nascimento = coalesce(f.nasc, c.nascimento), admissao = coalesce(f.adm, c.admissao), unidade = f.un, ativo = true, desligamento = case when c.ativo then c.desligamento end, saiu_em = null
    from t_f f where c.id = f.cid and f.st <> 'igual';
  update t_f set cid = gen_random_uuid() where cid is null;
  insert into public.colaboradores (id, empresa_id, nome, empregador, matricula, cbo, funcao_id, nascimento, admissao, unidade)
    select cid, emp, nome, empregador, codigo, cbo, fid, nasc, adm, un from t_f where st = 'novo';
  insert into public.colaborador_ctps (colaborador_id, empresa_id, numero, serie) select cid, emp, ctps, serie from t_f where ctps <> '' or serie <> ''
    on conflict (colaborador_id) do update set numero = excluded.numero, serie = excluded.serie;
  if p_saidas then
    update public.colaboradores set ativo = false, saiu_em = coalesce(p_emissao, current_date) where id in (select id from t_saiu);
  end if;
  perform set_config('sst.sem_log', '', true);
  perform privado.registrar('colaboradores', emp::text, 'Importação de funcionários' || coalesce(' (relação de ' || to_char(p_emissao, 'DD/MM/YYYY') || ')', ''), 'alterou',
    jsonb_build_array(jsonb_build_object('campo', 'Resultado', 'de', '', 'para', format('%s na relação: %s novos, %s alterados, %s voltaram, %s saíram', res->>'total', res->>'novos', res->>'alterados', res->>'voltaram',
      case when p_saidas then res->>'sairam' else '0' end))));
  return res;
end $f$;

-- Unidade de um empregador: leva junto quem estava na unidade dele ou sem unidade
create or replace function public.unidade_do_empregador(p_codigo text, p_unidade text) returns integer
language plpgsql security definer set search_path = public as $f$
declare emp uuid := privado.empresa_atual(); antes text; n int;
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode mudar a unidade.'; end if;
  p_unidade := nullif(p_unidade, '');
  select unidade into antes from public.empregadores where empresa_id = emp and codigo = p_codigo;
  if not found then raise exception 'Empregador não encontrado.'; end if;
  if p_unidade is not null and not exists (select 1 from public.unidades where empresa_id = emp and sigla = p_unidade) then raise exception 'Unidade não encontrada.'; end if;
  perform set_config('sst.sem_log', '1', true);
  update public.empregadores set unidade = p_unidade where empresa_id = emp and codigo = p_codigo;
  update public.colaboradores set unidade = p_unidade where empresa_id = emp and empregador = p_codigo and (unidade is null or unidade is not distinct from antes);
  get diagnostics n = row_count;
  perform set_config('sst.sem_log', '', true);
  perform privado.registrar('colaboradores', p_codigo, 'Empregador ' || (select nome from public.empregadores where empresa_id = emp and codigo = p_codigo), 'alterou',
    jsonb_build_array(jsonb_build_object('campo', 'Unidade', 'de', coalesce(antes, ''), 'para', coalesce(p_unidade, ''))));
  return n;
end $f$;

revoke execute on function privado.chave_nome(text) from public, anon, authenticated;
revoke execute on function public.importar_funcionarios(jsonb, jsonb, date, boolean, boolean), public.unidade_do_empregador(text, text) from public, anon;
grant execute on function public.importar_funcionarios(jsonb, jsonb, date, boolean, boolean), public.unidade_do_empregador(text, text) to authenticated;
