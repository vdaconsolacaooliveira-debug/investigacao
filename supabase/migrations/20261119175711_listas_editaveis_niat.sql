create table if not exists public.opcoes_lista (
  id        uuid primary key default gen_random_uuid(),
  lista     text not null check (lista in ('categoria','parte_corpo','tipo_lesao','tipo_contato')),
  texto     text not null,
  ordem     int  not null default 0,
  ativo     boolean not null default true,
  criado_em timestamptz not null default now()
);
create index if not exists opcoes_lista_ordem on public.opcoes_lista (lista, ordem);

alter table public.opcoes_lista enable row level security;
drop policy if exists op_ver on public.opcoes_lista;
create policy op_ver on public.opcoes_lista for select to authenticated using (true);
drop policy if exists op_ins on public.opcoes_lista;
create policy op_ins on public.opcoes_lista for insert to authenticated with check (privado.eh_admin());
drop policy if exists op_upd on public.opcoes_lista;
create policy op_upd on public.opcoes_lista for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
drop policy if exists op_del on public.opcoes_lista;
create policy op_del on public.opcoes_lista for delete to authenticated using (privado.eh_admin());

do $$
declare
  l record;
begin
  if exists (select 1 from public.opcoes_lista) then return; end if;
  for l in select * from (values
    ('categoria',    array['Típico','Trajeto','Trajeto interno','Trajeto entre fazendas','Serviço externo']),
    ('parte_corpo',  array['Cabeça / Crânio','Rosto / Olhos','Pescoço','Ombro','Braço / Antebraço','Mão / Dedos','Tórax / Costelas','Coluna','Abdome','Quadril / Pelve','Coxa / Perna','Joelho','Pé / Tornozelo','Múltiplas regiões']),
    ('tipo_lesao',   array['Fratura','Corte / Laceração','Escoriação','Contusão / Hematoma','Luxação / Entorse','Queimadura','Alergia','Esmagamento','Amputação','Intoxicação','Irritação','Óbito','Sem lesão','Outro']),
    ('tipo_contato', array['Impacto de objeto','Queda de mesmo nível','Queda de níveis diferentes','Pisada em falso','Tropeçar / Escorregar','Batida contra','Contato com animal','Colisão de veículo','Esforço excessivo','Contato com produto químico','Contato com energia elétrica','Outro'])
  ) as t(lista, itens) loop
    insert into public.opcoes_lista (lista, texto, ordem)
    select l.lista, x.v, x.n * 10 from unnest(l.itens) with ordinality as x(v, n);
  end loop;
end $$;

-- Histórico das alterações dessas listas
create or replace function public.log_cadastros()
returns trigger language plpgsql security definer set search_path = public as $fn$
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
  else
    rot := coalesce(n->>'nome', o->>'nome');
  end if;
  if tg_op = 'INSERT' then
    ac := 'criou'; mud := privado.diferencas('{}'::jsonb, n, '', array['id','criado_em','grupo_id','ordem','lista']);
  elsif tg_op = 'DELETE' then
    ac := 'excluiu'; mud := '[]'::jsonb;
  else
    mud := privado.diferencas(o, n, '', array['id','criado_em']);
    if (o->>'ativo')::boolean and not coalesce((n->>'ativo')::boolean, true) then
      ac := 'excluiu'; mud := '[]'::jsonb;
    else
      ac := 'alterou';
    end if;
  end if;
  if ac <> 'alterou' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, coalesce(n->>'id', o->>'id', n->>'sigla', o->>'sigla'), rot, ac, mud);
  end if;
  return null;
end;
$fn$;
revoke execute on function public.log_cadastros() from public, anon, authenticated;

drop trigger if exists log_opcoes_lista on public.opcoes_lista;
create trigger log_opcoes_lista after insert or update or delete on public.opcoes_lista
  for each row execute function public.log_cadastros();
