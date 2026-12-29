-- O número é sempre TIPO-UNIDADE-NNN/AAAA. O usuário escolhe só o NNN; o ano vem da data da ocorrência.
create or replace function privado.aplicar_numero(r relatorios)
returns relatorios language plpgsql security definer set search_path = public as $fn$
declare
  m text[]; prefixo text; seq int; ano_n int; txt text;
begin
  prefixo := case when r.tipo = '5pq' then '5PQ' else 'NIAT' end;
  txt := upper(regexp_replace(coalesce(r.numero, ''), '\s+', '', 'g'));
  m := regexp_match(txt, '^0*([0-9]{1,6})$');                       -- só o número
  if m is null then
    m := regexp_match(txt, '^(?:NIAT|5PQ)-[A-Z0-9]+-0*([0-9]{1,6})(?:/[0-9]{4})?$');   -- número completo colado
  end if;
  if m is null then
    m := regexp_match(txt, '^0*([0-9]{1,6})[/-][0-9]{2,4}$');      -- "29/2026" ou "018-2026"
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
  insert into public.contadores as c (tipo, unidade, ano, ultimo) values (r.tipo, r.unidade, ano_n, seq)
  on conflict (tipo, unidade, ano) do update set ultimo = greatest(c.ultimo, excluded.ultimo);
  return r;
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
    new.numero := old.numero; new.sequencia := old.sequencia; new.ano := old.ano;
    -- data mudou de ano: o ano do número acompanha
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
    if privado.validar_pai(new.niat_id) <> old.unidade then
      raise exception 'A NIAT escolhida é de outra unidade.';
    end if;
  end if;

  if new.responsavel is distinct from old.responsavel then
    if not privado.eh_admin() then new.responsavel := old.responsavel;
    else perform privado.validar_responsavel(new.responsavel); end if;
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

-- Corrige os números que ficaram fora do padrão e padroniza com 3 dígitos
update public.relatorios set numero = sequencia::text
where sequencia is not null
  and numero <> (case tipo when 'niat' then 'NIAT' else '5PQ' end) || '-' || unidade || '-' || lpad(sequencia::text, 3, '0') || '/' || ano;
update public.relatorios set numero = numero
where numero !~ ('^' || case tipo when 'niat' then 'NIAT' else '5PQ' end || '-' || unidade || '-[0-9]{3,6}/[0-9]{4}$');

revoke execute on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;