create or replace function privado.aplicar_numero(r public.relatorios)
returns public.relatorios language plpgsql security definer set search_path = public as $fn$
declare
  m text[];
  prefixo text;
begin
  prefixo := 'NIAT';
  if r.tipo = '5pq' then prefixo := '5PQ'; end if;
  r.numero := upper(regexp_replace(trim(r.numero), '\s+', '', 'g'));
  if r.numero = '' then
    raise exception 'O número do relatório não pode ficar vazio.';
  end if;
  if length(r.numero) > 40 then
    raise exception 'O número do relatório pode ter no máximo 40 caracteres.';
  end if;
  m := regexp_match(r.numero, '^(NIAT|5PQ)-([A-Z0-9]+)-0*([0-9]{1,6})/([0-9]{4})$');
  if m is not null then
    r.sequencia := m[3]::int;
    r.ano := m[4]::int;
    if m[2] = r.unidade and m[1] = prefixo then
      insert into public.contadores as c (tipo, unidade, ano, ultimo)
      values (r.tipo, r.unidade, r.ano, r.sequencia)
      on conflict (tipo, unidade, ano) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
    end if;
  else
    r.sequencia := null;
    r.ano := coalesce(r.ano, extract(year from coalesce(r.data_ocorrencia, current_date))::int);
  end if;
  return r;
end;
$fn$;

create or replace function public.numerar_relatorio()
returns trigger language plpgsql security definer set search_path = public as $fn$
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
    insert into public.contadores as c (tipo, unidade, ano, ultimo)
    values (new.tipo, new.unidade, base_ano, 1)
    on conflict (tipo, unidade, ano) do update set ultimo = c.ultimo + 1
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
$fn$;

create or replace function public.travar_relatorio()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  excluindo boolean := coalesce(current_setting('sst.excluindo_usuario', true), '') = '1';
begin
  new.id         := old.id;
  new.tipo       := old.tipo;
  new.unidade    := old.unidade;
  new.criado_em  := old.criado_em;
  if not excluindo then new.criado_por := old.criado_por; end if;

  if coalesce(trim(new.numero), '') = '' or new.numero = old.numero then
    new.numero := old.numero;
    new.sequencia := old.sequencia;
    new.ano := old.ano;
  else
    new.ano := old.ano;
    new := privado.aplicar_numero(new);
  end if;

  if old.tipo = 'niat' then
    new.niat_id := null;
  elsif old.niat_id is not null then
    new.niat_id := old.niat_id;
  elsif new.niat_id is not null then
    if privado.validar_pai(new.niat_id) <> old.unidade then
      raise exception 'A NIAT escolhida é de outra unidade.';
    end if;
  end if;

  if new.responsavel is distinct from old.responsavel then
    if not privado.eh_admin() then
      new.responsavel := old.responsavel;
    else
      perform privado.validar_responsavel(new.responsavel);
    end if;
  end if;

  if excluindo then
    new.atualizado_em := old.atualizado_em;
  else
    new.atualizado_por := auth.uid();
    new.atualizado_em  := now();
  end if;
  return new;
end;
$fn$;

create or replace function public.proximo_numero(p_tipo text, p_unidade text, p_ano int)
returns text language sql stable security definer set search_path = public as $fn$
  select (case when p_tipo = 'niat' then 'NIAT' else '5PQ' end) || '-' || p_unidade || '-' ||
         lpad((coalesce((select ultimo from public.contadores c where c.tipo = p_tipo and c.unidade = p_unidade and c.ano = p_ano), 0) + 1)::text, 3, '0')
         || '/' || p_ano::text
  where privado.eh_ativo();
$fn$;

revoke execute on function privado.aplicar_numero(public.relatorios) from public, anon, authenticated;
revoke execute on function public.numerar_relatorio() from public, anon, authenticated;
revoke execute on function public.travar_relatorio() from public, anon, authenticated;
revoke execute on function public.proximo_numero(text, text, int) from public, anon;
grant execute on function public.proximo_numero(text, text, int) to authenticated;
