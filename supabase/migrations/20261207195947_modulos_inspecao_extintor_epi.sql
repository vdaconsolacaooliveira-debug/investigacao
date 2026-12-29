-- ═══ Técnico designado pode consultar a NIAT de origem da ação replicada ═══
create or replace function privado.tem_replica(rid uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from public.acoes_replicadas a join public.tecnicos t on t.id = a.tecnico_id
                 where a.relatorio_id = rid and t.perfil_id = auth.uid());
$fn$;
drop policy if exists rel_ver_replica on public.relatorios;
create policy rel_ver_replica on public.relatorios for select to authenticated
  using (privado.eh_ativo() and privado.tem_replica(id));

-- ═══ Gestores (responsáveis pelas ações de inspeção) ═══
create table public.gestores (
  id uuid primary key default gen_random_uuid(),
  nome text not null, cargo text not null default '', unidades text[] not null default '{}',
  ativo boolean not null default true, criado_em timestamptz not null default now()
);

-- ═══ Inspeções ═══
create table public.checklist_modelos (
  id uuid primary key default gen_random_uuid(),
  nr text not null, titulo text not null, descricao text not null default '',
  ordem int not null default 0, ativo boolean not null default true, criado_em timestamptz not null default now()
);
create table public.checklist_itens (
  id uuid primary key default gen_random_uuid(),
  modelo_id uuid not null references public.checklist_modelos(id) on delete cascade,
  texto text not null, ordem int not null default 0, ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create index on public.checklist_itens (modelo_id);

create table public.inspecoes (
  id uuid primary key default gen_random_uuid(),
  numero text unique, sequencia int, ano int,
  unidade text not null references public.unidades(sigla),
  modelo_id uuid references public.checklist_modelos(id) on delete set null,
  nr text not null default '', titulo text not null default '',
  data date not null default current_date, local text not null default '',
  responsavel uuid references auth.users(id) on delete set null,
  criado_por uuid references auth.users(id) on delete set null,
  situacao text not null default 'aberta' check (situacao in ('aberta','finalizada')),
  itens jsonb not null default '[]', observacoes text not null default '',
  criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em timestamptz not null default now()
);
create index on public.inspecoes (responsavel);
create index on public.inspecoes (criado_por);
create index on public.inspecoes (atualizado_por);
create index on public.inspecoes (modelo_id);
create index on public.inspecoes (unidade);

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
    if not privado.eh_admin() then new.responsavel := old.responsavel; end if;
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
create trigger numerar_inspecao before insert or update on public.inspecoes
  for each row execute function public.numerar_inspecao();

create or replace function privado.pode_mexer_inspecao(pasta text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select privado.eh_ativo() and exists (select 1 from public.inspecoes i
    where i.id::text = pasta and (i.responsavel = auth.uid() or privado.eh_admin()));
$fn$;

-- ═══ Extintores ═══
create table public.extintores (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  unidade text not null references public.unidades(sigla),
  local text not null default '', tipo text not null default '', capacidade text not null default '',
  fabricante text not null default '', numero_serie text not null default '',
  recarga date, validade date, teste_hidro date,
  ativo boolean not null default true, obs text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_por uuid references auth.users(id) on delete set null,
  atualizado_em timestamptz not null default now()
);
create index on public.extintores (unidade);
create index on public.extintores (criado_por);
create index on public.extintores (atualizado_por);
create table public.extintor_eventos (
  id uuid primary key default gen_random_uuid(),
  extintor_id uuid not null references public.extintores(id) on delete cascade,
  tipo text not null check (tipo in ('recarga','inspecao','manutencao','teste_hidrostatico','baixa','reativacao')),
  data date not null default current_date, validade date, obs text not null default '',
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_por_nome text not null default '',
  criado_em timestamptz not null default now()
);
create index on public.extintor_eventos (extintor_id);
create index on public.extintor_eventos (criado_por);

create or replace function public.ajustar_extintor()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  new.codigo := upper(trim(new.codigo));
  if new.codigo = '' then raise exception 'Informe o código do extintor.'; end if;
  if tg_op = 'UPDATE' then new.criado_por := old.criado_por; new.criado_em := old.criado_em; end if;
  new.atualizado_por := auth.uid(); new.atualizado_em := now();
  return new;
end $fn$;
create trigger ajustar_extintor before insert or update on public.extintores
  for each row execute function public.ajustar_extintor();

create or replace function public.aplicar_evento_extintor()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  new.criado_por := coalesce(auth.uid(), new.criado_por);
  new.criado_por_nome := coalesce((select nome from public.perfis where id = new.criado_por), '');
  if new.tipo = 'recarga' then
    update public.extintores set recarga = new.data,
      validade = coalesce(new.validade, (date_trunc('month', new.data) + interval '1 year')::date) where id = new.extintor_id;
    new.validade := coalesce(new.validade, (date_trunc('month', new.data) + interval '1 year')::date);
  elsif new.tipo = 'teste_hidrostatico' then
    update public.extintores set teste_hidro = coalesce(new.validade, (new.data + interval '5 years')::date) where id = new.extintor_id;
    new.validade := coalesce(new.validade, (new.data + interval '5 years')::date);
  elsif new.tipo = 'baixa' then
    update public.extintores set ativo = false where id = new.extintor_id;
  elsif new.tipo = 'reativacao' then
    update public.extintores set ativo = true where id = new.extintor_id;
  end if;
  return new;
end $fn$;
create trigger aplicar_evento_extintor before insert on public.extintor_eventos
  for each row execute function public.aplicar_evento_extintor();

-- Consulta pelo QR code: só a situação do extintor, sem login
create or replace function public.extintor_publico(p_id uuid)
returns json language sql stable security definer set search_path = public as $fn$
  select json_build_object('codigo', e.codigo, 'unidade', u.nome, 'local', e.local, 'tipo', e.tipo,
    'capacidade', e.capacidade, 'recarga', e.recarga, 'validade', e.validade, 'teste_hidro', e.teste_hidro, 'ativo', e.ativo,
    'ultima_inspecao', (select max(data) from public.extintor_eventos v where v.extintor_id = e.id and v.tipo = 'inspecao'))
  from public.extintores e join public.unidades u on u.sigla = e.unidade where e.id = p_id;
$fn$;

-- ═══ EPI ═══
create table public.colaboradores (
  id uuid primary key default gen_random_uuid(),
  nome text not null, matricula text not null default '', funcao text not null default '', setor text not null default '',
  unidade text references public.unidades(sigla), admissao date,
  ativo boolean not null default true, criado_em timestamptz not null default now()
);
create index on public.colaboradores (unidade);
create table public.colaborador_senha (   -- sem política: só as funções abaixo leem
  colaborador_id uuid primary key references public.colaboradores(id) on delete cascade,
  hash text not null, definida_em timestamptz not null default now()
);
create table public.epis (
  id uuid primary key default gen_random_uuid(),
  nome text not null, ca text not null default '', validade_ca date, fabricante text not null default '',
  troca_dias int, ativo boolean not null default true, criado_em timestamptz not null default now()
);
create table public.entregas_epi (
  id uuid primary key default gen_random_uuid(),
  colaborador_id uuid not null references public.colaboradores(id),
  data date not null default current_date,
  itens jsonb not null default '[]',
  assinatura text not null check (assinatura in ('tela','senha','ficha')),
  arquivo text not null default '',
  senha text,
  validado_em timestamptz,
  termo text not null default '',
  obs text not null default '',
  entregue_por uuid default auth.uid() references auth.users(id) on delete set null,
  entregue_por_nome text not null default '',
  criado_em timestamptz not null default now()
);
create index on public.entregas_epi (colaborador_id);
create index on public.entregas_epi (entregue_por);

create or replace function public.validar_entrega_epi()
returns trigger language plpgsql security definer set search_path = public, extensions as $fn$
declare h text;
begin
  if tg_op = 'INSERT' then
    if jsonb_array_length(new.itens) = 0 then raise exception 'Inclua pelo menos um EPI na entrega.'; end if;
    new.entregue_por := auth.uid();
    new.entregue_por_nome := coalesce((select nome from public.perfis where id = auth.uid()), '');
    new.criado_em := now();
    if new.assinatura = 'senha' then
      select hash into h from public.colaborador_senha where colaborador_id = new.colaborador_id;
      if h is null then raise exception 'Este colaborador ainda não tem senha cadastrada.'; end if;
      if new.senha is null or crypt(new.senha, h) <> h then raise exception 'Senha do colaborador incorreta.'; end if;
      new.validado_em := now();
    else
      new.validado_em := null;
    end if;
  else
    -- Registro de entrega é prova: depois de gravado só se anexa o arquivo e a observação
    new.colaborador_id := old.colaborador_id; new.data := old.data; new.itens := old.itens;
    new.assinatura := old.assinatura; new.validado_em := old.validado_em; new.termo := old.termo;
    new.entregue_por := old.entregue_por; new.entregue_por_nome := old.entregue_por_nome; new.criado_em := old.criado_em;
    if old.arquivo <> '' and new.arquivo <> old.arquivo and not privado.eh_admin() then new.arquivo := old.arquivo; end if;
  end if;
  new.senha := null;
  return new;
end $fn$;
create trigger validar_entrega_epi before insert or update on public.entregas_epi
  for each row execute function public.validar_entrega_epi();

create or replace function public.tem_senha_epi(p_colab uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select privado.eh_ativo() and exists (select 1 from public.colaborador_senha where colaborador_id = p_colab);
$fn$;
create or replace function public.definir_senha_epi(p_colab uuid, p_nova text, p_atual text default null)
returns void language plpgsql security definer set search_path = public, extensions as $fn$
declare h text;
begin
  if not privado.eh_ativo() then raise exception 'Sem permissão.'; end if;
  if p_nova !~ '^[0-9]{4,6}$' then raise exception 'A senha precisa ter de 4 a 6 números.'; end if;
  select hash into h from public.colaborador_senha where colaborador_id = p_colab;
  if h is not null and not privado.eh_admin() and (p_atual is null or crypt(p_atual, h) <> h) then
    raise exception 'Senha atual incorreta. Só o Administrador pode redefinir sem a senha atual.';
  end if;
  insert into public.colaborador_senha (colaborador_id, hash) values (p_colab, crypt(p_nova, gen_salt('bf')))
  on conflict (colaborador_id) do update set hash = excluded.hash, definida_em = now();
  perform privado.registrar('colaboradores', p_colab::text, (select nome from public.colaboradores where id = p_colab),
    'alterou', '[{"campo":"Senha da assinatura de EPI","de":"","para":"definida"}]'::jsonb);
end $fn$;

-- ═══ RLS ═══
alter table public.gestores enable row level security;
alter table public.checklist_modelos enable row level security;
alter table public.checklist_itens enable row level security;
alter table public.inspecoes enable row level security;
alter table public.extintores enable row level security;
alter table public.extintor_eventos enable row level security;
alter table public.colaboradores enable row level security;
alter table public.colaborador_senha enable row level security;
alter table public.epis enable row level security;
alter table public.entregas_epi enable row level security;

-- cadastros que só o Administrador edita
create policy ges_ver on public.gestores for select to authenticated using (privado.eh_ativo());
create policy ges_ins on public.gestores for insert to authenticated with check (privado.eh_admin());
create policy ges_upd on public.gestores for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
create policy chm_ver on public.checklist_modelos for select to authenticated using (privado.eh_ativo());
create policy chm_ins on public.checklist_modelos for insert to authenticated with check (privado.eh_admin());
create policy chm_upd on public.checklist_modelos for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
create policy chi_ver on public.checklist_itens for select to authenticated using (privado.eh_ativo());
create policy chi_ins on public.checklist_itens for insert to authenticated with check (privado.eh_admin());
create policy chi_upd on public.checklist_itens for update to authenticated using (privado.eh_admin()) with check (privado.eh_admin());
create policy chi_del on public.checklist_itens for delete to authenticated using (privado.eh_admin());
-- inspeções: como os relatórios
create policy insp_ver on public.inspecoes for select to authenticated using (privado.eh_ativo() and (responsavel = (select auth.uid()) or privado.eh_admin()));
create policy insp_ins on public.inspecoes for insert to authenticated with check (privado.eh_ativo());
create policy insp_upd on public.inspecoes for update to authenticated using (privado.eh_ativo() and (responsavel = (select auth.uid()) or privado.eh_admin())) with check (privado.eh_ativo() and (responsavel = (select auth.uid()) or privado.eh_admin()));
create policy insp_del on public.inspecoes for delete to authenticated using (privado.eh_admin());
-- extintores e EPI: equipe toda trabalha; excluir só o Administrador
create policy ext_ver on public.extintores for select to authenticated using (privado.eh_ativo());
create policy ext_ins on public.extintores for insert to authenticated with check (privado.eh_ativo());
create policy ext_upd on public.extintores for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy ext_del on public.extintores for delete to authenticated using (privado.eh_admin());
create policy exe_ver on public.extintor_eventos for select to authenticated using (privado.eh_ativo());
create policy exe_ins on public.extintor_eventos for insert to authenticated with check (privado.eh_ativo());
create policy exe_del on public.extintor_eventos for delete to authenticated using (privado.eh_admin());
create policy col_ver on public.colaboradores for select to authenticated using (privado.eh_ativo());
create policy col_ins on public.colaboradores for insert to authenticated with check (privado.eh_ativo());
create policy col_upd on public.colaboradores for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy epi_ver on public.epis for select to authenticated using (privado.eh_ativo());
create policy epi_ins on public.epis for insert to authenticated with check (privado.eh_ativo());
create policy epi_upd on public.epis for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy ent_ver on public.entregas_epi for select to authenticated using (privado.eh_ativo());
create policy ent_ins on public.entregas_epi for insert to authenticated with check (privado.eh_ativo());
create policy ent_upd on public.entregas_epi for update to authenticated using (privado.eh_ativo()) with check (privado.eh_ativo());
create policy ent_del on public.entregas_epi for delete to authenticated using (privado.eh_admin());

-- ═══ Arquivos: fotos de inspeção e assinaturas / fichas de EPI ═══
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('inspecoes', 'inspecoes', false, 5242880, array['image/jpeg','image/png','image/webp']),
  ('epi', 'epi', false, 8388608, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
create policy insp_arq_ver on storage.objects for select to authenticated using (bucket_id = 'inspecoes' and privado.pode_mexer_inspecao((storage.foldername(name))[1]));
create policy insp_arq_env on storage.objects for insert to authenticated with check (bucket_id = 'inspecoes' and privado.pode_mexer_inspecao((storage.foldername(name))[1]));
create policy insp_arq_del on storage.objects for delete to authenticated using (bucket_id = 'inspecoes' and privado.pode_mexer_inspecao((storage.foldername(name))[1]));
create policy epi_arq_ver on storage.objects for select to authenticated using (bucket_id = 'epi' and privado.eh_ativo());
create policy epi_arq_env on storage.objects for insert to authenticated with check (bucket_id = 'epi' and privado.eh_ativo());

-- ═══ Histórico ═══
create or replace function public.log_modulos()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare o jsonb; n jsonb; r jsonb; rot text; ac text; mud jsonb;
  ign text[] := array['id','criado_em','atualizado_em','atualizado_por','criado_por','criado_por_nome','sequencia','ano','senha','entregue_por','entregue_por_nome','validado_em','termo','modelo_id','extintor_id','colaborador_id','ordem'];
begin
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  r := coalesce(n, o);
  rot := case tg_table_name
    when 'checklist_modelos' then (r->>'nr') || ' — ' || (r->>'titulo')
    when 'checklist_itens' then left(r->>'texto', 80) || ' (' || coalesce((select nr from checklist_modelos where id = (r->>'modelo_id')::uuid), '?') || ')'
    when 'inspecoes' then r->>'numero'
    when 'extintores' then 'Extintor ' || (r->>'codigo')
    when 'extintor_eventos' then 'Extintor ' || coalesce((select codigo from extintores where id = (r->>'extintor_id')::uuid), '?') || ' — ' || (r->>'tipo')
    when 'entregas_epi' then 'Entrega de EPI — ' || coalesce((select nome from colaboradores where id = (r->>'colaborador_id')::uuid), '?')
    else r->>'nome' end;
  if tg_op = 'INSERT' then ac := 'criou'; mud := privado.diferencas('{}'::jsonb, n - 'itens', '', ign);
  elsif tg_op = 'DELETE' then ac := 'excluiu'; mud := '[]'::jsonb;
  else
    mud := privado.diferencas(o - 'itens', n - 'itens', '', ign);
    if (o->'itens') is distinct from (n->'itens') then
      mud := mud || jsonb_build_array(jsonb_build_object('campo', 'Itens', 'de', '', 'para', 'alterados'));
    end if;
    ac := case when (o ? 'ativo') and (o->>'ativo')::boolean and not (n->>'ativo')::boolean then 'excluiu' else 'alterou' end;
  end if;
  if ac <> 'alterou' or jsonb_array_length(mud) > 0 then
    perform privado.registrar(tg_table_name, r->>'id', rot, ac, mud);
  end if;
  return null;
end $fn$;
do $$ declare t text; begin
  foreach t in array array['gestores','checklist_modelos','checklist_itens','inspecoes','extintores','extintor_eventos','colaboradores','epis','entregas_epi'] loop
    execute format('create trigger log_%1$s after insert or update or delete on public.%1$s for each row execute function public.log_modulos()', t);
  end loop;
end $$;

-- ═══ Modelos iniciais de checklist (editáveis em Configurações) ═══
do $$
declare m uuid; i int;
  modelos jsonb := '[
   {"nr":"NR-12","t":"Máquinas e equipamentos","i":["Proteções fixas e móveis instaladas nas zonas de perigo (transmissões, correias, polias, engrenagens)","Dispositivos de parada de emergência presentes, sinalizados e funcionando","Dispositivos de intertravamento das proteções móveis funcionando","Comandos de partida e parada identificados e protegidos contra acionamento acidental","Máquina com placa de identificação (fabricante, modelo, ano, número de série)","Sinalização de segurança e advertência na máquina","Instalações elétricas da máquina protegidas (sem fios expostos, quadro fechado)","Bloqueio e etiquetagem (LOTO) disponíveis e usados na manutenção","Área de circulação demarcada e desobstruída ao redor da máquina","Operador capacitado e autorizado para a máquina","Manual e procedimento de trabalho seguro disponíveis no posto","Registro de manutenção preventiva em dia"]},
   {"nr":"NR-10","t":"Instalações e serviços em eletricidade","i":["Quadros elétricos fechados, identificados e com sinalização de risco elétrico","Circuitos identificados nos quadros","Ausência de fios expostos, emendas improvisadas ou extensões precárias","Aterramento das instalações e equipamentos","Dispositivos DR e disjuntores adequados","Área em frente aos quadros desobstruída","Tomadas e plugues em bom estado e no padrão","Profissionais autorizados e com treinamento NR-10 em dia","EPI e EPC para eletricidade disponíveis e em bom estado","Procedimento de desenergização e bloqueio aplicado"]},
   {"nr":"NR-11","t":"Transporte e movimentação de materiais","i":["Empilhadeira / trator com checklist diário preenchido","Operador habilitado e identificado (crachá de operador)","Sinal sonoro de ré e luz de advertência funcionando","Cinto de segurança no equipamento e em uso","Garfos, correntes e mastro sem trincas ou deformações","Carga dentro da capacidade nominal indicada","Rotas de circulação demarcadas e separadas de pedestres","Armazenamento de materiais estável, empilhamento dentro do limite","Acessórios de içamento (cintas, ganchos, cabos) inspecionados"]},
   {"nr":"NR-23","t":"Proteção contra incêndio","i":["Extintores no local indicado, sinalizados e desobstruídos","Extintores com carga e validade em dia (lacre e manômetro)","Hidrantes e mangueiras completos e desobstruídos","Saídas de emergência sinalizadas e desobstruídas","Iluminação de emergência funcionando","Rotas de fuga sinalizadas","Armazenamento de inflamáveis em local adequado","Brigada de incêndio definida e treinada"]},
   {"nr":"NR-31","t":"Trabalho rural (máquinas agrícolas, agrotóxicos, instalações)","i":["Tratores e máquinas agrícolas com proteção da tomada de força (TDP) e cardã","Tratores com estrutura de proteção na capotagem (EPCC) e cinto de segurança","Proibido transporte de pessoas em máquinas sem assento próprio","Depósito de agrotóxicos sinalizado, ventilado, trancado e afastado de moradias","Embalagens vazias de agrotóxicos com tríplice lavagem e armazenadas para devolução","EPI para aplicação de agrotóxicos disponível, completo e higienizado","Local para higienização e troca de roupa após aplicação","Instalações sanitárias, refeitório e água potável disponíveis","Ferramentas manuais em bom estado e guardadas","Trabalhadores capacitados para as atividades (NR-31)"]},
   {"nr":"NR-06","t":"Uso de EPI","i":["Trabalhadores usando os EPIs previstos para a atividade","EPIs em bom estado de conservação","EPIs com CA válido","Ficha de entrega de EPI atualizada","Local adequado para guarda dos EPIs","Orientação sobre uso, guarda e conservação realizada"]}
  ]';
  e jsonb;
begin
  if exists (select 1 from public.checklist_modelos) then return; end if;
  for e in select * from jsonb_array_elements(modelos) loop
    insert into public.checklist_modelos (nr, titulo, ordem) values (e->>'nr', e->>'t', (select count(*) from public.checklist_modelos))
    returning id into m;
    for i in 0 .. jsonb_array_length(e->'i') - 1 loop
      insert into public.checklist_itens (modelo_id, texto, ordem) values (m, e->'i'->>i, i);
    end loop;
  end loop;
end $$;

revoke execute on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;
revoke execute on function public.numerar_inspecao(), public.ajustar_extintor(), public.aplicar_evento_extintor(),
  public.validar_entrega_epi(), public.log_modulos() from public, anon, authenticated;
revoke execute on function public.tem_senha_epi(uuid), public.definir_senha_epi(uuid, text, text) from public, anon;
grant execute on function public.tem_senha_epi(uuid), public.definir_senha_epi(uuid, text, text) to authenticated;
revoke execute on function public.extintor_publico(uuid) from public;
grant execute on function public.extintor_publico(uuid) to anon, authenticated;