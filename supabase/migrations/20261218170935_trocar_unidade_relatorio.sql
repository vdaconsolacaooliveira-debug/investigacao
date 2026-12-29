create or replace function public.travar_relatorio() returns trigger
language plpgsql security definer set search_path = public as $f$
declare
  excluindo boolean := coalesce(current_setting('sst.excluindo_usuario', true), '') = '1';
  transferindo boolean := coalesce(current_setting('sst.transferindo', true), '') = '1';
  trocando boolean := coalesce(current_setting('sst.trocando_unidade', true), '') = '1';
begin
  new.id := old.id; new.tipo := old.tipo; new.criado_em := old.criado_em;
  if not trocando then new.unidade := old.unidade; end if;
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

-- Troca a unidade de uma NIAT (e do 5 Porquês ligado), renumerando com o próximo número livre da nova unidade
create or replace function public.trocar_unidade_relatorio(p_id uuid, p_unidade text) returns text
language plpgsql security definer set search_path = public as $f$
declare
  r record; f record; emp uuid := privado.empresa_atual(); ano_n int; seq int; pre text; novo text; resultado text;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  select * into r from public.relatorios where id = p_id and empresa_id = emp;
  if r is null then raise exception 'Relatório não encontrado.'; end if;
  if r.tipo <> 'niat' then raise exception 'Troque a unidade pela NIAT de origem; o 5 Porquês acompanha.'; end if;
  if not (privado.eh_admin() or r.responsavel = auth.uid()) then
    raise exception 'Você só pode alterar relatórios que estão com você.';
  end if;
  if r.unidade = p_unidade then raise exception 'O relatório já é desta unidade.'; end if;
  if not exists (select 1 from public.unidades where empresa_id = emp and sigla = p_unidade and ativa) then
    raise exception 'Unidade não encontrada.';
  end if;

  perform set_config('sst.trocando_unidade', '1', true);
  for f in select * from public.relatorios
            where empresa_id = emp and (id = p_id or (tipo = '5pq' and niat_id = p_id)) order by tipo desc loop
    pre := case when f.tipo = 'niat' then 'NIAT' else '5PQ' end;
    ano_n := coalesce(extract(year from f.data_ocorrencia)::int, f.ano, extract(year from current_date)::int);
    seq := coalesce((select ultimo from public.contadores c
                      where c.empresa_id = emp and c.tipo = f.tipo and c.unidade = p_unidade and c.ano = ano_n), 0) + 1;
    while exists (select 1 from public.relatorios x where x.empresa_id = emp
                   and x.numero = pre || '-' || p_unidade || '-' || lpad(seq::text, 3, '0') || '/' || ano_n) loop
      seq := seq + 1;
    end loop;
    update public.relatorios
       set unidade = p_unidade, numero = seq::text,
           dados = case when dados ? 'campos' then jsonb_set(dados, '{campos,unidade}', to_jsonb(p_unidade)) else dados end
     where id = f.id
     returning numero into novo;
    update public.acoes_replicadas set origem_numero = novo where relatorio_id = f.id;
    if f.id = p_id then resultado := novo; end if;
  end loop;
  perform set_config('sst.trocando_unidade', '', true);
  return resultado;
end $f$;

revoke execute on function public.trocar_unidade_relatorio(uuid, text) from public, anon;
grant execute on function public.trocar_unidade_relatorio(uuid, text) to authenticated;