-- Nome de quem tem usuário = nome do cadastro de Usuários, em técnicos, gestores, cópias de ações e relatórios.
-- Quem não tem usuário entra pela própria tela: qualquer usuário ativo inclui o nome, que fica gravado na lista.

-- Troca nomes nos relatórios de uma empresa (usada por unificar_nomes e pelos gatilhos abaixo)
create or replace function privado.trocar_nos_relatorios(emp uuid, p_campo text, p_de text[], para text) returns integer
language plpgsql security definer set search_path = public as $f$
declare r record; d jsonb; n int := 0;
begin
  for r in select id, tipo, dados from public.relatorios where empresa_id = emp for update loop
    d := r.dados;
    if p_campo <> 'responsavel' then
      if trim(regexp_replace(d->'campos'->>p_campo, '\s+', ' ', 'g')) = any(p_de) then d := jsonb_set(d, array['campos', p_campo], to_jsonb(para)); end if;
    elsif r.tipo = 'niat' and jsonb_typeof(d->'acoes') = 'array' then
      d := jsonb_set(d, '{acoes}', coalesce((select jsonb_agg(case when a ? 'quem' then jsonb_set(a, '{quem}', to_jsonb(privado.trocar_nome(coalesce(a->>'quem', ''), p_de, para))) else a end order by o)
        from jsonb_array_elements(d->'acoes') with ordinality x(a, o)), '[]'));
    elsif r.tipo = '5pq' and jsonb_typeof(d->'cadeias') = 'array' then
      d := jsonb_set(d, '{cadeias}', coalesce((select jsonb_agg((select coalesce(jsonb_agg(case when l ? 'resp' then jsonb_set(l, '{resp}', to_jsonb(privado.trocar_nome(coalesce(l->>'resp', ''), p_de, para))) else l end order by o2), '[]')
        from jsonb_array_elements(c) with ordinality y(l, o2)) order by o) from jsonb_array_elements(d->'cadeias') with ordinality x(c, o)), '[]'));
    end if;
    if d is distinct from r.dados then update public.relatorios set dados = d where id = r.id; n := n + 1; end if;
  end loop;
  return n;
end $f$;

create or replace function public.unificar_nomes(p_campo text, p_de text[], p_para text) returns integer
language plpgsql security definer set search_path = public as $f$
declare para text := trim(p_para);
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode unificar nomes.'; end if;
  if p_campo not in ('responsavel', 'gerente', 'tecnico') then raise exception 'Campo inválido.'; end if;
  if para = '' or para is null then raise exception 'Informe o nome correto.'; end if;
  return privado.trocar_nos_relatorios(privado.empresa_atual(), p_campo, p_de, para);
end $f$;

create or replace function privado.nome_limpo(t text) returns text language sql immutable set search_path = public as
$f$ select trim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')) $f$;

-- Leva a correção do nome de uma pessoa aos relatórios. Se outra pessoa usa o mesmo nome antigo, não mexe: não dá para saber de quem é.
create or replace function privado.renomear_pessoa(emp uuid, pid uuid, de text, para text) returns void
language plpgsql security definer set search_path = public as $f$
declare antes text := current_setting('sst.empresa_log', true);
begin
  de := privado.nome_limpo(de); para := privado.nome_limpo(para);
  if de = '' or para = '' or de = para then return; end if;
  if exists (select 1 from public.membros m join public.perfis p on p.id = m.perfil_id where m.empresa_id = emp and p.id <> pid and privado.nome_limpo(p.nome) = de)
     or exists (select 1 from public.tecnicos where empresa_id = emp and perfil_id is distinct from pid and privado.nome_limpo(nome) = de)
     or exists (select 1 from public.gestores where empresa_id = emp and perfil_id is distinct from pid and privado.nome_limpo(nome) = de)
     or exists (select 1 from public.opcoes_lista where empresa_id = emp and lista = 'responsavel' and ativo and privado.nome_limpo(texto) = de) then return; end if;
  perform set_config('sst.empresa_log', emp::text, true);
  perform privado.trocar_nos_relatorios(emp, 'responsavel', array[de], para);
  perform privado.trocar_nos_relatorios(emp, 'tecnico', array[de], para);
  perform set_config('sst.empresa_log', coalesce(antes, ''), true);
end $f$;

-- Técnico ou gestor ligado a um usuário usa sempre o nome do usuário
create or replace function public.nome_do_usuario() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if new.perfil_id is not null then
    new.nome := coalesce(nullif((select privado.nome_limpo(nome) from public.perfis where id = new.perfil_id), ''), new.nome);
  end if;
  return new;
end $f$;
drop trigger if exists nome_do_usuario on public.tecnicos;
create trigger nome_do_usuario before insert or update on public.tecnicos for each row execute function public.nome_do_usuario();
drop trigger if exists nome_do_usuario on public.gestores;
create trigger nome_do_usuario before insert or update on public.gestores for each row execute function public.nome_do_usuario();

-- Nome mudou para a mesma pessoa: corrige também as cópias de ações e os relatórios.
-- Se o cadastro passou de um usuário para outro, é outra pessoa e o que já está escrito fica como está.
create or replace function public.propagar_nome() returns trigger
language plpgsql security definer set search_path = public as $f$
begin
  if new.nome = old.nome or new.perfil_id is null or (old.perfil_id is not null and old.perfil_id <> new.perfil_id) then return null; end if;
  if tg_table_name = 'tecnicos' then
    update public.acoes_replicadas set tecnico_nome = new.nome where tecnico_id = new.id and tecnico_nome <> new.nome;
  end if;
  perform privado.renomear_pessoa(new.empresa_id, new.perfil_id, old.nome, new.nome);
  return null;
end $f$;
drop trigger if exists propagar_nome on public.tecnicos;
create trigger propagar_nome after update on public.tecnicos for each row execute function public.propagar_nome();
drop trigger if exists propagar_nome on public.gestores;
create trigger propagar_nome after update on public.gestores for each row execute function public.propagar_nome();

create or replace function public.propagar_nome_usuario() returns trigger
language plpgsql security definer set search_path = public as $f$
declare e uuid; antes text := current_setting('sst.empresa_log', true);
begin
  if privado.nome_limpo(new.nome) = '' then return null; end if;
  for e in select id from public.empresas where new.super_admin or id in (select empresa_id from public.membros where perfil_id = new.id) loop
    perform set_config('sst.empresa_log', e::text, true);   -- cada empresa com o seu Histórico
    perform privado.renomear_pessoa(e, new.id, old.nome, new.nome);
    update public.tecnicos set nome = new.nome where perfil_id = new.id and empresa_id = e;
    update public.gestores set nome = new.nome where perfil_id = new.id and empresa_id = e;
  end loop;
  perform set_config('sst.empresa_log', coalesce(antes, ''), true);
  return null;
end $f$;
drop trigger if exists propagar_nome_usuario on public.perfis;
create trigger propagar_nome_usuario after update of nome on public.perfis for each row when (old.nome is distinct from new.nome) execute function public.propagar_nome_usuario();

-- A cópia da ação mostra sempre o nome atual do técnico, mesmo quando quem grava não é o dono do relatório
do $do$
declare a text := pg_get_functiondef('public.ajustar_replica()'::regprocedure); b text;
begin
  if position('from public.tecnicos where id = old.tecnico_id' in a) = 0 then
    b := replace(a, 'new.tecnico_nome := old.tecnico_nome;', 'new.tecnico_nome := coalesce((select nome from public.tecnicos where id = old.tecnico_id), old.tecnico_nome);');
    if a = b then raise exception 'ajustar_replica mudou; confira a migração'; end if;
    execute b;
  end if;
end $do$;

-- O número só é refeito quando a data da ocorrência muda de fato. Antes, qualquer gravação de um relatório cujo ano
-- não batia com a data tentava trocar o número e falhava se ele já existisse.
do $do$
declare a text := pg_get_functiondef('public.travar_relatorio()'::regprocedure); b text;
begin
  if position('new.data_ocorrencia is distinct from old.data_ocorrencia' in a) = 0 then
    b := replace(a, 'if new.data_ocorrencia is not null and extract', 'if new.data_ocorrencia is not null and new.data_ocorrencia is distinct from old.data_ocorrencia and extract');
    if a = b then raise exception 'travar_relatorio mudou; confira a migração'; end if;
    execute b;
  end if;
end $do$;

-- Correção do nome em Usuários
create or replace function public.corrigir_nome_usuario(p_perfil uuid, p_nome text) returns text
language plpgsql security definer set search_path = public as $f$
declare nm text := privado.nome_limpo(p_nome);
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode corrigir nomes.'; end if;
  if nm = '' then raise exception 'Informe o nome.'; end if;
  if length(nm) > 80 or nm ~ '[/,;+]' then raise exception 'Escreva só o nome da pessoa, sem barra, vírgula ou ponto e vírgula.'; end if;
  if not exists (select 1 from public.membros where perfil_id = p_perfil and empresa_id = privado.empresa_atual()) then raise exception 'Usuário não encontrado nesta empresa.'; end if;
  if p_perfil <> auth.uid() and not privado.eh_super() and exists (select 1 from public.perfis where id = p_perfil and super_admin) then
    raise exception 'O nome da conta gestora só pode ser corrigido por ela.'; end if;
  update public.perfis set nome = nm where id = p_perfil;
  return nm;
end $f$;

-- Nome novo pela própria tela: qualquer usuário ativo inclui (menos o perfil Gestor). Corrigir, tirar e unificar continuam com o Administrador.
drop policy if exists op_ins on public.opcoes_lista;
create policy op_ins on public.opcoes_lista for insert to authenticated
  with check (privado.eh_admin() or (lista in ('responsavel', 'gerente') and privado.eh_ativo() and not privado.so_gestao()));
drop policy if exists ges_ins on public.gestores;
create policy ges_ins on public.gestores for insert to authenticated
  with check (privado.eh_admin() or (perfil_id is null and privado.eh_ativo() and not privado.so_gestao()));

revoke execute on function privado.trocar_nos_relatorios(uuid, text, text[], text), privado.renomear_pessoa(uuid, uuid, text, text), privado.nome_limpo(text),
  public.nome_do_usuario(), public.propagar_nome(), public.propagar_nome_usuario() from public, anon, authenticated;
revoke execute on function public.corrigir_nome_usuario(uuid, text) from public, anon;
grant execute on function public.corrigir_nome_usuario(uuid, text) to authenticated;

-- Acerta o que já existe
do $do$
declare e uuid;
begin
  for e in select id from public.empresas loop
    perform set_config('sst.empresa_log', e::text, true);
    update public.tecnicos set nome = nome where perfil_id is not null and empresa_id = e;
    update public.gestores set nome = nome where perfil_id is not null and empresa_id = e;
  end loop;
  perform set_config('sst.empresa_log', '', true);
end $do$;
