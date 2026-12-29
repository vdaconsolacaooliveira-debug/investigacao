-- Nomes em lista suspensa: quem faz a ação ("responsavel") e o gerente local ("gerente").
-- O técnico de segurança já tem cadastro próprio (tecnicos).
alter table public.opcoes_lista drop constraint if exists opcoes_lista_lista_check;
alter table public.opcoes_lista add constraint opcoes_lista_lista_check
  check (lista in ('categoria','parte_corpo','tipo_lesao','tipo_contato','responsavel','gerente'));

-- Nome de pessoa é da empresa: não vai junto quando o padrão é copiado para uma empresa nova.
-- E o histórico passa a mostrar o nome das duas listas.
do $do$
declare a text; b text;
begin
  a := pg_get_functiondef('privado.copiar_padrao(uuid,uuid)'::regprocedure);
  if position('''gerente''' in a) = 0 then
    b := replace(a, 'from public.opcoes_lista where empresa_id = origem;', 'from public.opcoes_lista where empresa_id = origem and lista not in (''responsavel'', ''gerente'');');
    if a = b then raise exception 'copiar_padrao mudou; confira a migração'; end if;
    execute b;
  end if;
  a := pg_get_functiondef('public.log_cadastros()'::regprocedure);
  if position('"gerente"' in a) = 0 then
    b := replace(a, '"tipo_contato":"Tipo de contato"}', '"tipo_contato":"Tipo de contato","responsavel":"Responsáveis pelas ações","gerente":"Gerentes locais"}');
    if a = b then raise exception 'log_cadastros mudou; confira a migração'; end if;
    execute b;
  end if;
end $do$;

-- Troca as grafias p_de por p_para dentro de um campo que pode ter mais de um nome ("A / B")
create or replace function privado.trocar_nome(v text, de text[], para text) returns text
language plpgsql immutable set search_path = public as $f$
declare p text; saida text[] := '{}'; mudou boolean := false;
begin
  if v is null then return v; end if;
  foreach p in array regexp_split_to_array(v, '\s*[/,;+\n]\s*|\s+e\s+', 'i') loop
    p := trim(regexp_replace(regexp_replace(p, '^\s*(-|\d+\s*[.)-])\s*', ''), '\s+', ' ', 'g'));
    if p = '' then continue; end if;
    if p = any(de) then p := para; mudou := true; end if;
    if not p = any(saida) then saida := saida || p; end if;
  end loop;
  return case when mudou then array_to_string(saida, ' / ') else v end;
end $f$;

-- Unifica grafias de um nome em todos os relatórios da empresa. Só o Administrador.
create or replace function public.unificar_nomes(p_campo text, p_de text[], p_para text) returns integer
language plpgsql security definer set search_path = public as $f$
declare emp uuid := privado.empresa_atual(); r record; d jsonb; n int := 0; para text := trim(p_para);
begin
  if not privado.eh_admin() then raise exception 'Somente o Administrador pode unificar nomes.'; end if;
  if p_campo not in ('responsavel', 'gerente', 'tecnico') then raise exception 'Campo inválido.'; end if;
  if para = '' or para is null then raise exception 'Informe o nome correto.'; end if;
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
revoke execute on function privado.trocar_nome(text, text[], text), public.unificar_nomes(text, text[], text) from public, anon;
grant execute on function public.unificar_nomes(text, text[], text) to authenticated;
