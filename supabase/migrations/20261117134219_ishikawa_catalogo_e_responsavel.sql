-- =====================================================================
-- 1. CATÁLOGO DO ISHIKAWA (grupos e itens) — só o Administrador altera
-- =====================================================================
create table if not exists public.ishikawa_grupos (
  id     uuid primary key default gen_random_uuid(),
  chave  text unique,                     -- usada para ler relatórios antigos
  nome   text not null,
  icone  text not null default '',
  ordem  int  not null default 0,
  ativo  boolean not null default true,
  criado_em timestamptz not null default now()
);
create table if not exists public.ishikawa_itens (
  id       uuid primary key default gen_random_uuid(),
  grupo_id uuid not null references public.ishikawa_grupos(id) on delete cascade,
  texto    text not null,
  ordem    int  not null default 0,
  ativo    boolean not null default true,
  criado_em timestamptz not null default now()
);
create index if not exists ishikawa_itens_grupo on public.ishikawa_itens (grupo_id, ordem);

alter table public.ishikawa_grupos enable row level security;
alter table public.ishikawa_itens  enable row level security;

drop policy if exists ish_g_ver on public.ishikawa_grupos;
create policy ish_g_ver on public.ishikawa_grupos for select to authenticated using (true);
drop policy if exists ish_g_ins on public.ishikawa_grupos;
create policy ish_g_ins on public.ishikawa_grupos for insert to authenticated with check (privado.eh_admin());
drop policy if exists ish_g_upd on public.ishikawa_grupos;
create policy ish_g_upd on public.ishikawa_grupos for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
drop policy if exists ish_g_del on public.ishikawa_grupos;
create policy ish_g_del on public.ishikawa_grupos for delete to authenticated using (privado.eh_admin());

drop policy if exists ish_i_ver on public.ishikawa_itens;
create policy ish_i_ver on public.ishikawa_itens for select to authenticated using (true);
drop policy if exists ish_i_ins on public.ishikawa_itens;
create policy ish_i_ins on public.ishikawa_itens for insert to authenticated with check (privado.eh_admin());
drop policy if exists ish_i_upd on public.ishikawa_itens;
create policy ish_i_upd on public.ishikawa_itens for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
drop policy if exists ish_i_del on public.ishikawa_itens;
create policy ish_i_del on public.ishikawa_itens for delete to authenticated using (privado.eh_admin());

-- Carga inicial: a lista atual do formulário
do $$
declare g uuid; i int;
  grupos jsonb := '[
    {"chave":"mao_de_obra","nome":"Mão de Obra","icone":"👷","itens":["Falta de atenção / distração","Uso de celular durante a atividade","Excesso de confiança","Falta de treinamento ou capacitação","Não seguiu o procedimento","Cansaço / fadiga","Pressa para terminar a tarefa","Falta de experiência na função","Trabalhando sozinho em tarefa de risco","Falta de percepção de risco","Não uso do EPI mesmo disponível","Estado de saúde inadequado para a atividade","Improviso por iniciativa própria, sem autorização"]},
    {"chave":"maquina","nome":"Máquina / Equipamento","icone":"🚜","itens":["Falta de manutenção preventiva","Equipamento com defeito ou desgastado","Proteção ausente ou danificada","Ferramenta inadequada para a tarefa","Pneu gasto ou calibragem errada","Cabo / correia / cinta em mau estado","Máquina / equipamento sem revisão","Disco ou lâmina em mau estado","Dispositivo de segurança inoperante","Vazamento hidráulico ou pneumático","Painel ou alarme do equipamento inoperante","Sinalização sonora ou luminosa inoperante","Modificação não autorizada no equipamento"]},
    {"chave":"metodo","nome":"Método","icone":"📋","itens":["Procedimento inexistente para a tarefa","Procedimento existe mas não é seguido","Procedimento desatualizado ou incompatível com a prática","Regra de trânsito interno não definida","Fluxo de veículos e pedestres não sinalizado","Forma de manejar os animais inadequada","Forma de manuseio de produto químico inadequada","Trabalho em altura sem planejamento","Tarefa feita de forma improvisada","Falta de permissão de trabalho para a atividade","Falha de comunicação entre os operadores"]},
    {"chave":"material","nome":"Material","icone":"🧰","itens":["EPI ausente","EPI inadequado para o risco","EPI danificado ou vencido","Produto químico sem identificação (FISPQ)","Embalagem de produto inadequada","Material ou peça com defeito","Material utilizado errado (especificação incorreta)","Armazenamento ou acondicionamento inadequado","Material contaminado","Carga acima da capacidade do equipamento","Ausência de sinalização no local"]},
    {"chave":"meio_ambiente","nome":"Meio Ambiente","icone":"🌿","itens":["Piso escorregadio (lama, areia, água, esterco)","Estrada interna em mau estado","Pista estreita sem espaço para cruzamento","Sinalização de trânsito ausente ou apagada","Visibilidade prejudicada (poeira, sol, chuva)","Visibilidade reduzida por vegetação ou capim alto","Área de trabalho desorganizada","Presença de animais no trajeto ou área de trabalho","Sem controle de pragas ou animais peçonhentos","Condições climáticas adversas (chuva, calor, vento)","Barracão com espaço reduzido para manejo","Iluminação insuficiente","Local de difícil acesso ou restrito"]},
    {"chave":"medicao","nome":"Medição","icone":"📊","itens":["Velocidade dos veículos não controlada","Sem inspeção periódica de máquinas e equipamentos","Sem controle de manutenção preventiva","Indicadores de segurança não acompanhados","Ausência de inspeção de campo","Monitoramento de área de risco inexistente"]}
  ]';
  gr jsonb;
begin
  if exists (select 1 from public.ishikawa_grupos) then return; end if;
  for i in 0 .. jsonb_array_length(grupos) - 1 loop
    gr := grupos -> i;
    insert into public.ishikawa_grupos (chave, nome, icone, ordem)
    values (gr->>'chave', gr->>'nome', gr->>'icone', (i + 1) * 10) returning id into g;
    insert into public.ishikawa_itens (grupo_id, texto, ordem)
    select g, t.v, t.n * 10 from jsonb_array_elements_text(gr->'itens') with ordinality as t(v, n);
  end loop;
end $$;

-- =====================================================================
-- 2. RESPONSÁVEL PELO RELATÓRIO
--    O responsável é quem vê e edita o relatório (usuário padrão).
--    Só o Administrador escolhe ou troca o responsável.
-- =====================================================================
alter table public.relatorios add column if not exists responsavel uuid references auth.users(id);
update public.relatorios set responsavel = criado_por where responsavel is null;
alter table public.relatorios alter column responsavel set not null;
create index if not exists relatorios_responsavel on public.relatorios (responsavel);

create or replace function privado.validar_responsavel(u uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.perfis where id = u and situacao = 'ativo') then
    raise exception 'O responsável escolhido não é um usuário ativo.';
  end if;
end $$;

-- validar_pai agora confere pelo responsável
create or replace function privado.validar_pai(pai uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare un text;
begin
  select r.unidade into un from public.relatorios r
   where r.id = pai and r.tipo = 'niat'
     and (r.responsavel = auth.uid() or privado.eh_admin());
  if un is null then raise exception 'NIAT de origem não encontrada ou sem permissão.'; end if;
  return un;
end $$;

create or replace function public.numerar_relatorio()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  seq int;
  base_ano int;
begin
  new.criado_por := coalesce(auth.uid(), new.criado_por);
  -- responsável: usuário padrão é sempre ele mesmo; admin pode escolher
  if not privado.eh_admin() or new.responsavel is null then
    new.responsavel := new.criado_por;
  end if;

  if new.tipo = 'niat' then
    new.niat_id := null;
  elsif new.niat_id is not null then
    new.unidade := privado.validar_pai(new.niat_id);
    -- filho fica com o mesmo responsável da NIAT pai
    select responsavel into new.responsavel from public.relatorios where id = new.niat_id;
  end if;
  perform privado.validar_responsavel(new.responsavel);

  base_ano := extract(year from coalesce(new.data_ocorrencia, current_date))::int;
  insert into public.contadores as c (tipo, unidade, ano, ultimo)
  values (new.tipo, new.unidade, base_ano, 1)
  on conflict (tipo, unidade, ano) do update set ultimo = c.ultimo + 1
  returning ultimo into seq;

  new.ano       := base_ano;
  new.sequencia := seq;
  new.numero    := case new.tipo when 'niat' then 'NIAT' else '5PQ' end
                   || '-' || new.unidade || '-' || lpad(seq::text, 3, '0') || '/' || base_ano;
  new.criado_em  := now();
  new.atualizado_por := new.criado_por;
  new.atualizado_em  := now();
  return new;
end $$;

create or replace function public.travar_relatorio()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.id         := old.id;
  new.tipo       := old.tipo;
  new.numero     := old.numero;
  new.sequencia  := old.sequencia;
  new.ano        := old.ano;
  new.unidade    := old.unidade;
  new.criado_por := old.criado_por;
  new.criado_em  := old.criado_em;

  if old.tipo = 'niat' then
    new.niat_id := null;
  elsif old.niat_id is not null then
    new.niat_id := old.niat_id;
  elsif new.niat_id is not null then
    if privado.validar_pai(new.niat_id) <> old.unidade then
      raise exception 'A NIAT escolhida é de outra unidade.';
    end if;
  end if;

  -- só o Administrador troca o responsável
  if new.responsavel is distinct from old.responsavel then
    if not privado.eh_admin() then
      new.responsavel := old.responsavel;
    else
      perform privado.validar_responsavel(new.responsavel);
    end if;
  end if;

  new.atualizado_por := auth.uid();
  new.atualizado_em  := now();
  return new;
end $$;

-- Ao trocar o responsável de uma NIAT, o 5 Porquês filho acompanha
create or replace function public.propagar_responsavel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'niat' and new.responsavel is distinct from old.responsavel then
    update public.relatorios set responsavel = new.responsavel
     where niat_id = new.id and tipo = '5pq';
  end if;
  return null;
end $$;
drop trigger if exists propagar_responsavel on public.relatorios;
create trigger propagar_responsavel
  after update of responsavel on public.relatorios
  for each row execute function public.propagar_responsavel();

-- Regras de acesso passam a olhar o responsável
drop policy if exists rel_ver on public.relatorios;
create policy rel_ver on public.relatorios for select to authenticated
  using (privado.eh_ativo() and (responsavel = (select auth.uid()) or privado.eh_admin()));
drop policy if exists rel_criar on public.relatorios;
create policy rel_criar on public.relatorios for insert to authenticated
  with check (privado.eh_ativo() and criado_por = (select auth.uid()));
drop policy if exists rel_editar on public.relatorios;
create policy rel_editar on public.relatorios for update to authenticated
  using (privado.eh_ativo() and (responsavel = (select auth.uid()) or privado.eh_admin()))
  with check (privado.eh_ativo() and (responsavel = (select auth.uid()) or privado.eh_admin()));

create or replace function privado.pode_mexer_relatorio(pasta text)
returns boolean language sql stable security definer set search_path = public as $$
  select privado.eh_ativo() and exists (
    select 1 from public.relatorios r
    where r.id::text = pasta and (r.responsavel = auth.uid() or privado.eh_admin()));
$$;

-- Nome dos usuários para a lista (usuário padrão só enxerga o próprio perfil)
create or replace function privado.nome_usuario(u uuid)
returns text language sql stable security definer set search_path = public as $$
  select nome from public.perfis where id = u and privado.eh_ativo();
$$;

drop view if exists public.lista_relatorios;
create view public.lista_relatorios with (security_invoker = true) as
select r.id, r.tipo, r.numero, r.sequencia, r.ano, r.unidade,
       u.nome as unidade_nome, r.classificacao, r.data_ocorrencia,
       r.envolvido, r.resumo, r.situacao, r.niat_id, n.numero as niat_numero,
       r.criado_por, privado.nome_usuario(r.criado_por) as autor,
       r.responsavel, privado.nome_usuario(r.responsavel) as responsavel_nome,
       r.criado_em, r.atualizado_em
from public.relatorios r
join public.unidades u on u.sigla = r.unidade
left join public.relatorios n on n.id = r.niat_id;
grant select on public.lista_relatorios to authenticated;
revoke all on public.lista_relatorios from anon;

revoke execute on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;
revoke execute on function public.numerar_relatorio() from public, anon, authenticated;
revoke execute on function public.travar_relatorio() from public, anon, authenticated;
revoke execute on function public.propagar_responsavel() from public, anon, authenticated;
