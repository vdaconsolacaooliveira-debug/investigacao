-- Transferência de responsável: o responsável atual ou o Administrador
create or replace function public.transferir_relatorios(p_ids uuid[], p_novo uuid, p_motivo text default '')
returns int language plpgsql security definer set search_path = public as $fn$
declare r record; n int := 0; novo_nome text;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  perform privado.validar_responsavel(p_novo);
  novo_nome := (select nome from public.perfis where id = p_novo);
  for r in select * from public.relatorios where id = any(p_ids) loop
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
end $fn$;

create or replace function public.transferir_inspecao(p_id uuid, p_novo uuid, p_motivo text default '')
returns void language plpgsql security definer set search_path = public as $fn$
declare i record;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  perform privado.validar_responsavel(p_novo);
  select * into i from public.inspecoes where id = p_id;
  if i is null then raise exception 'Inspeção não encontrada.'; end if;
  if not (privado.eh_admin() or i.responsavel = auth.uid()) then raise exception 'Você só pode transferir inspeções que estão com você.'; end if;
  perform set_config('sst.transferindo', '1', true);
  update public.inspecoes set responsavel = p_novo where id = p_id;
  perform set_config('sst.transferindo', '', true);
  perform privado.registrar('inspecoes', p_id::text, i.numero, 'alterou',
    jsonb_build_array(jsonb_build_object('campo', 'Transferida para', 'de', coalesce(privado.nome_usuario(i.responsavel), ''),
      'para', (select nome from public.perfis where id = p_novo) || case when coalesce(trim(p_motivo), '') <> '' then ' — motivo: ' || trim(p_motivo) else '' end)));
end $fn$;

-- Os gatilhos que travam o responsável aceitam a troca feita pela transferência
create or replace function public.travar_relatorio()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  excluindo boolean := coalesce(current_setting('sst.excluindo_usuario', true), '') = '1';
  transferindo boolean := coalesce(current_setting('sst.transferindo', true), '') = '1';
begin
  new.id := old.id; new.tipo := old.tipo; new.unidade := old.unidade; new.criado_em := old.criado_em;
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
$fn$;

create or replace function public.numerar_inspecao()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare seq int; m text[];
begin
  if tg_op = 'INSERT' then
    new.criado_por := coalesce(auth.uid(), new.criado_por);
    if not privado.eh_admin() or new.responsavel is null then new.responsavel := new.criado_por; end if;
    new.criado_em := now();
  else
    new.criado_por := old.criado_por; new.criado_em := old.criado_em;
    if not privado.eh_admin() and coalesce(current_setting('sst.transferindo', true), '') <> '1' then new.responsavel := old.responsavel; end if;
    if new.unidade <> old.unidade then new.unidade := old.unidade; end if;
  end if;
  new.numero := upper(regexp_replace(coalesce(trim(new.numero), ''), '\s+', '', 'g'));
  if new.numero = '' then
    if tg_op = 'UPDATE' then new.numero := old.numero; new.sequencia := old.sequencia; new.ano := old.ano;
    else
      new.ano := extract(year from coalesce(new.data, current_date))::int;
      insert into public.contadores as c (tipo, unidade, ano, ultimo) values ('insp', new.unidade, new.ano, 1)
      on conflict (tipo, unidade, ano) do update set ultimo = c.ultimo + 1 returning ultimo into seq;
      new.sequencia := seq;
      new.numero := 'INSP-' || new.unidade || '-' || lpad(seq::text, 3, '0') || '/' || new.ano;
    end if;
  elsif tg_op = 'INSERT' or new.numero <> old.numero then
    m := regexp_match(new.numero, '^INSP-([A-Z0-9]+)-0*([0-9]{1,6})/([0-9]{4})$');
    if m is not null then
      new.sequencia := m[2]::int; new.ano := m[3]::int;
      if m[1] = new.unidade then
        insert into public.contadores as c (tipo, unidade, ano, ultimo) values ('insp', new.unidade, new.ano, new.sequencia)
        on conflict (tipo, unidade, ano) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
      end if;
    else
      new.sequencia := null; new.ano := extract(year from coalesce(new.data, current_date))::int;
    end if;
  end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $fn$;

revoke execute on function public.transferir_relatorios(uuid[], uuid, text), public.transferir_inspecao(uuid, uuid, text) from public, anon;
grant execute on function public.transferir_relatorios(uuid[], uuid, text), public.transferir_inspecao(uuid, uuid, text) to authenticated;
revoke execute on function public.travar_relatorio(), public.numerar_inspecao() from public, anon, authenticated;