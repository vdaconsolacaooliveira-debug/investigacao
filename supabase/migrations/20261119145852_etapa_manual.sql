-- Etapa escolhida pelo técnico (substitui rascunho/concluído)
alter table public.relatorios drop constraint if exists relatorios_situacao_check;
update public.relatorios set situacao = 'investigacao' where situacao = 'rascunho';
alter table public.relatorios alter column situacao set default 'investigacao';
alter table public.relatorios add constraint relatorios_situacao_check
  check (situacao in ('investigacao','aguardando','acoes','concluido','cancelado'));
alter table public.relatorios add column if not exists situacao_desde timestamptz;
alter table public.relatorios add column if not exists situacao_obs text not null default '';
update public.relatorios set situacao_desde = coalesce(situacao_desde, atualizado_em, criado_em);
alter table public.relatorios alter column situacao_desde set default now();

-- Marca a data sempre que a etapa muda
create or replace function public.marcar_etapa()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then
    new.situacao_desde := now();
  elsif new.situacao is distinct from old.situacao then
    new.situacao_desde := now();
  else
    new.situacao_desde := old.situacao_desde;
  end if;
  return new;
end;
$fn$;
drop trigger if exists marcar_etapa on public.relatorios;
create trigger marcar_etapa before insert or update on public.relatorios
  for each row execute function public.marcar_etapa();
revoke execute on function public.marcar_etapa() from public, anon, authenticated;

-- Histórico: a data da etapa não precisa aparecer como alteração
create or replace function public.log_relatorios()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  mud jsonb;
  ign text[] := array['atualizado_em','atualizado_por','dados','resumo','sequencia','ano','criado_em','criado_por','id','situacao_desde'];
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
$fn$;
revoke execute on function public.log_relatorios() from public, anon, authenticated;

-- Lista passa a trazer a etapa e desde quando
drop view if exists public.lista_relatorios;
create view public.lista_relatorios with (security_invoker = true) as
select r.id, r.tipo, r.numero, r.sequencia, r.ano, r.unidade,
       u.nome as unidade_nome, r.classificacao, r.data_ocorrencia,
       r.envolvido, r.resumo, r.situacao, r.situacao_desde, r.situacao_obs,
       r.niat_id, n.numero as niat_numero,
       r.criado_por, privado.nome_usuario(r.criado_por) as autor,
       r.responsavel, privado.nome_usuario(r.responsavel) as responsavel_nome,
       r.criado_em, r.atualizado_em
from public.relatorios r
join public.unidades u on u.sigla = r.unidade
left join public.relatorios n on n.id = r.niat_id;
grant select on public.lista_relatorios to authenticated;
revoke all on public.lista_relatorios from anon;
