/* =====================================================================
   iSafe — Gestão de SST
   Núcleo comum: conexão, login, barra superior, avisos e utilitários.
   ===================================================================== */
(function () {
  const cfg = window.SST_CONFIG || {};
  const sb = window.supabase.createClient(cfg.url, cfg.chave, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  const CLASSIF = {
    grave:     { rotulo: 'Acidente Grave', curto: 'Grave' },
    leve:      { rotulo: 'Acidente Leve', curto: 'Leve' },
    incidente_alto:  { rotulo: 'Incidente Alto Potencial', curto: 'Inc. alto potencial' },
    incidente_baixo: { rotulo: 'Incidente Baixo Potencial', curto: 'Inc. baixo potencial' },
    // registros antigos, antes da divisão por potencial
    incidente: { rotulo: 'Incidente (definir o potencial)', curto: 'Incidente' }
  };
  const TIPOS = {
    niat: { rotulo: 'NIAT — Investigação', curto: 'NIAT', pagina: 'niat.html', cod: 'FOR 005-001' },
    '5pq': { rotulo: '5 Porquês', curto: '5 Porquês', pagina: 'cincoporques.html', cod: 'FOR 005-002' }
  };

  // ── Utilitários ───────────────────────────────────────────────────
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function hojeBR() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  }
  // "10/11/2026", "10/11/26", "10-11-2026", "2026-11-10" → "2026-11-10" (ou null)
  function dataISO(txt) {
    if (!txt) return null;
    const t = String(txt).trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/(\d{1,2})\s*[\/\.\-]\s*(\d{1,2})\s*[\/\.\-]\s*(\d{2,4})/);
    if (!m) return null;
    let [, d, mo, y] = m;
    if (y.length === 2) y = '20' + y;
    const dt = new Date(+y, +mo - 1, +d);
    if (dt.getFullYear() !== +y || dt.getMonth() !== +mo - 1 || dt.getDate() !== +d) return null;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  function dataBR(iso) {
    if (!iso) return '';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }
  function dataHoraBR(iso) {
    if (!iso) return '';
    const d = new Date(iso), p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function iniciais(nome) {
    const p = String(nome || '?').trim().split(/\s+/);
    return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  }
  function primeiroNome(nome) { return String(nome || '').trim().split(/\s+/)[0] || ''; }
  function param(nome) { return new URLSearchParams(location.search).get(nome); }
  // Guarda um valor no endereço da página, sem recarregar. Com null, tira do endereço.
  function naURL(pares) {
    const q = new URLSearchParams(location.search);
    Object.entries(pares).forEach(([k, v]) => v === null ? q.delete(k) : q.set(k, v));
    const novo = location.pathname + (q.toString() ? '?' + q : '') + location.hash;
    if (novo !== location.pathname + location.search + location.hash) try { history.replaceState(null, '', novo); } catch (e) { /* o navegador limita trocas seguidas */ }
  }
  // Filtros no endereço: quem abre um documento e volta encontra a lista do jeito que deixou.
  // mapa: { nomeNoEndereco: idDoCampo }; padrao: valor inicial do campo, quando não é vazio.
  function filtrosNaURL(mapa, padrao = {}) {
    const campos = Object.entries(mapa).map(([k, id]) => [k, document.getElementById(id), padrao[k] || '']).filter(x => x[1]);
    campos.forEach(([k, el, ini]) => {
      const v = param(k); if (v === null) return;
      el.value = v; if (el.tagName === 'SELECT' && el.selectedIndex < 0) el.value = ini;
    });
    return () => naURL(Object.fromEntries(campos.map(([k, el, ini]) => [k, el.value === ini ? null : el.value])));
  }

  function traduzErro(e) {
    const msg = [(e && (e.message || e.error_description || e.msg)) || String(e || 'Erro desconhecido'), e && e.code].filter(Boolean).join(' ');
    const mapa = [
      [/Invalid login credentials/i, 'E-mail ou senha incorretos.'],
      [/Email not confirmed/i, 'Seu e-mail ainda não foi confirmado. Abra o link enviado para o seu e-mail.'],
      [/User already registered/i, 'Este e-mail já tem cadastro. Use "Entrar" ou "Esqueci a senha".'],
      [/Password should be at least/i, 'A senha precisa ter pelo menos 6 caracteres.'],
      [/email rate limit|over_email_send_rate_limit/i, 'O sistema atingiu o limite de e-mails por hora. Tente de novo mais tarde ou avise o Administrador.'],
      [/rate limit|too many/i, 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.'],
      [/relatorios_numero_key|duplicate key.*numero/i, 'Já existe um relatório com esse número. Use outro número.'],
      [/row-level security|permission denied/i, 'Você não tem permissão para esta ação.'],
      [/Failed to fetch|NetworkError/i, 'Sem conexão com o servidor. Verifique a internet.'],
      [/invalid.*email|Unable to validate email/i, 'E-mail inválido.']
    ];
    for (const [re, t] of mapa) if (re.test(msg)) return t;
    return msg;
  }

  // ── Avisos ────────────────────────────────────────────────────────
  function toast(msg, tipo = '', ms = 3500) {
    let box = document.getElementById('sst-toasts');
    if (!box) { box = document.createElement('div'); box.id = 'sst-toasts'; document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'toast ' + tipo;
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  // ── Sessão e perfil ───────────────────────────────────────────────
  async function sessao() {
    const { data } = await sb.auth.getSession();
    return data.session;
  }
  // Perfil + empresa em que o usuário está trabalhando agora.
  // perfil.papel e perfil.situacao valem para a empresa atual.
  async function perfilAtual() {
    const s = await sessao();
    if (!s) return null;
    const { data, error } = await sb.rpc('meu_acesso');
    if (error) throw error;
    if (!data) return null;
    const empresa = (data.empresas || []).find(e => e.id === data.empresa_atual) || null;
    return { ...data, empresa, papel: empresa ? empresa.papel : null, comite: !!empresa && (empresa.papel === 'admin' || empresa.comite), gestor: !!empresa && empresa.gestor, situacao: empresa ? 'ativo' : 'sem_empresa' };
  }

  const PAGINAS_GESTOR = ['comite', 'acoes-gestao', 'relatorio-gestao', 'inspecao', 'reuniao'];
  // Usa nas páginas internas: sem login, sem empresa escolhida ou com senha provisória volta para o início
  async function exigirLogin(opcoes = {}) {
    let perfil = null;
    try { perfil = await perfilAtual(); } catch (e) { /* trata abaixo */ }
    if (!perfil || perfil.trocar_senha || !perfil.empresa) { location.replace('index.html'); throw new Error('sem login'); }
    // o papel gestor só abre a Gestão de Segurança (o banco também bloqueia o resto)
    if (perfil.papel === 'gestor' && !PAGINAS_GESTOR.includes(location.pathname.split('/').pop().replace(/\.html$/, ''))) { location.replace('acoes-gestao.html'); throw new Error('sem permissão'); }
    if (opcoes.admin && perfil.papel !== 'admin') { location.replace('index.html'); throw new Error('sem permissão'); }
    if (opcoes.gestora && !perfil.super) { location.replace('index.html'); throw new Error('sem permissão'); }
    return perfil;
  }

  async function escolherEmpresa(id) {
    const { error } = await sb.rpc('escolher_empresa', { p_id: id });
    if (error) throw error;
    _unidades = null;
  }

  // Chama a função do servidor que cria usuários e redefine senhas
  async function gerenciarUsuarios(corpo) {
    const s = await sessao();
    const r = await fetch(`${cfg.url}/functions/v1/gerenciar-usuarios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.chave, Authorization: `Bearer ${s ? s.access_token : ''}` },
      body: JSON.stringify(corpo)
    });
    let dados = {};
    try { dados = await r.json(); } catch (e) { /* sem corpo */ }
    if (!r.ok || dados.erro) throw new Error(dados.erro || `Erro ${r.status} no servidor.`);
    return dados;
  }

  async function sair() {
    await sb.auth.signOut();
    location.href = 'index.html';
  }

  // ── Barra superior ────────────────────────────────────────────────
  async function barra(perfil, ativo) {
    const el = document.getElementById('sst-appbar') || (() => {
      const d = document.createElement('header'); d.id = 'sst-appbar'; document.body.prepend(d); return d;
    })();
    el.className = 'sst-lateral';
    document.body.classList.add('com-lateral');
    const admin = perfil.papel === 'admin';
    // módulos ainda em construção ficam fora do menu
    const EM_BREVE = window.SST_EM_BREVE || [];
    const secoes = [
      { t: '', itens: [...(admin ? [] : [['inicio', 'index.html', 'house', 'Início']]),
                       ['painel', 'painel.html', 'layout-dashboard', 'Dashboard'], ['painelacoes', 'acoes-painel.html', 'chart-column', 'Painel de Ações'],
                       ['treinamentos', 'treinamentos.html', 'graduation-cap', 'Treinamentos']] },
      { t: 'Investigações', itens: [['lista', 'relatorios.html', 'folder-open', 'Relatórios'], ['niat', 'niat.html', 'file-plus-2', 'Nova NIAT'],
                                    ['5pq', 'cincoporques.html', 'list-tree', 'Novo 5 Porquês'], ['acoesinv', 'acoes-investigacoes.html', 'list-checks', 'Ações'], ['geral', 'relatorio-geral.html', 'file-text', 'Relatório geral']] },
      { t: 'Prevenção', mod: 1, itens: [['inspecoes', 'inspecoes.html', 'clipboard-check', 'Inspeções de NR'],
                                ['extintores', 'extintores.html', 'fire-extinguisher', 'Instrumentos de combate a incêndio'], ['epi', 'epi.html', 'hard-hat', 'EPI'],
                                ['acoesprev', 'acoes-prevencao.html', 'list-checks', 'Ações'], ['geralprev', 'relatorio-prevencao.html', 'file-text', 'Relatório geral']] },
      ...(admin || perfil.comite || perfil.gestor ? [{ t: 'Gestão de Segurança', itens: [...(perfil.comite ? [['comite', 'comite.html', 'users', 'Comitê de Segurança']] : []),
                                ['acoesgestao', 'acoes-gestao.html', 'list-checks', 'Ações'], ['geralgestao', 'relatorio-gestao.html', 'file-text', 'Relatório geral']] }] : []),
      { t: 'Higiene Ocupacional', mod: 1, itens: [['esocial', 'esocial.html', 'file-spreadsheet', 'eSocial S-2240']] },
      ...(admin ? [{ t: 'Administração', itens: [['usuarios', 'usuarios.html', 'users', 'Usuários'], ['funcionarios', 'funcionarios.html', 'user-check', 'Funcionários'], ['tecnicos', 'tecnicos.html', 'shield-check', 'Técnicos, gestores e unidades'],
                       ['config', 'configuracoes.html', 'settings', 'Configurações'], ['historico', 'historico.html', 'history', 'Histórico']] }] : [])
    ];
    const ocultos = { inspecoes: ['inspecoes', 'acoesprev', 'geralprev'], extintores: ['extintores'], epi: ['epi', 'esocial'] };
    const esconder = EM_BREVE.flatMap(k => ocultos[k] || [k]);
    secoes.forEach(sc => sc.itens = sc.itens.filter(l => !esconder.includes(l[0])));
    if (perfil.papel === 'gestor') secoes.splice(0, secoes.length, ...secoes.filter(sc => sc.t === 'Gestão de Segurança'));
    if (perfil.super) secoes.push({ t: 'Gestão iSafe', itens: [['empresas', 'empresas.html', 'building-2', 'Empresas']] });
    const link = ([k, href, ic, t]) => `<a href="${href}" class="${k === ativo ? 'ativo' : ''}" data-k="${k}">${window.ic(ic)}<span>${t}</span></a>`;
    const varias = perfil.super || (perfil.empresas || []).length > 1;
    el.innerHTML = `
      <div class="lat-topo">
        <button class="lat-abrir" type="button" aria-label="Abrir menu">${window.ic('menu')}</button>
        <a class="marca" href="${admin ? 'painel.html' : perfil.papel === 'gestor' ? 'acoes-gestao.html' : 'index.html'}">
          <img src="img/logo-isafe.png" alt="iSafe">
          <span><b>iSafe</b><small>Gestão de SST</small></span>
        </a>
      </div>
      <div class="lat-empresa" title="Empresa em que você está trabalhando">
        ${window.ic('building-2')}<span>${esc(perfil.empresa ? perfil.empresa.nome : '')}</span>
        ${varias ? `<a href="index.html?empresa=1" title="Trocar de empresa">${window.ic('repeat-2')}<span>Trocar</span></a>` : ''}
      </div>
      <nav>${secoes.filter(sc => sc.itens.length).map(sc => `${sc.t ? `<div class="lat-secao">${sc.t}</div>` : ''}${sc.itens.map(link).join('')}`).join('')}</nav>
      <div class="usuario">
        <div class="avatar" title="${esc(perfil.email)}">${esc(iniciais(perfil.nome || perfil.email))}</div>
        <div class="nome-bloco">
          <div>${esc(perfil.nome || perfil.email)}</div>
          <div class="papel">${perfil.super ? 'Gestora iSafe' : admin ? 'Administrador' : perfil.papel === 'gestor' ? 'Gestor' : 'Usuário padrão'}</div>
        </div>
        <button class="sair" type="button" title="Sair do sistema">${window.ic('log-out')}</button>
      </div>`;
    if (!document.querySelector('.lat-fundo')) {
      const f = document.createElement('div'); f.className = 'lat-fundo'; document.body.appendChild(f);
      f.onclick = () => document.body.classList.remove('lat-aberta');
    }
    el.querySelector('.lat-abrir').onclick = () => document.body.classList.toggle('lat-aberta');
    el.querySelector('button.sair').onclick = sair;
    // nome da empresa nos cabeçalhos de documentos
    document.querySelectorAll('[data-empresa]').forEach(x => x.textContent = perfil.empresa ? perfil.empresa.nome : '');
  }

  // O banco devolve no máximo 1.000 linhas por consulta: busca em partes até acabar
  async function todasLinhas(consulta) {
    for (let l = [], i = 0; ; i += 1000) {
      const { data, error } = await consulta().order('id').range(i, i + 999);
      if (error) return { error };
      l = l.concat(data);
      if (data.length < 1000) return { data: l };
    }
  }

  // ── Unidades ──────────────────────────────────────────────────────
  let _unidades = null;
  async function unidades() {
    if (_unidades) return _unidades;
    const { data, error } = await sb.from('unidades').select('*').eq('ativa', true).order('ordem');
    if (error) throw error;
    _unidades = data;
    return data;
  }
  async function preencherUnidades(select, valor) {
    const lista = await unidades();
    select.innerHTML = '<option value="">— selecione —</option>' +
      lista.map(u => `<option value="${esc(u.sigla)}">${esc(u.nome)}</option>`).join('');
    if (valor) select.value = valor;
  }
  // Relatórios antigos guardavam o nome; converte para a sigla
  async function siglaDe(nomeOuSigla) {
    if (!nomeOuSigla) return '';
    const l = await unidades();
    const u = l.find(x => x.sigla === nomeOuSigla || x.nome.toLowerCase() === String(nomeOuSigla).toLowerCase());
    return u ? u.sigla : '';
  }

  // ── Etapa do relatório (escolhida pelo técnico) ─────────────────
  const ETAPAS = {
    investigacao: { rotulo: 'Em investigação',            curto: 'Em investigação' },
    aguardando:   { rotulo: 'Aguardando / pausada',       curto: 'Aguardando' },
    acoes:        { rotulo: 'Plano de ação em execução',  curto: 'Ações em execução' },
    concluido:    { rotulo: 'Concluída',                  curto: 'Concluída' },
    cancelado:    { rotulo: 'Cancelada',                  curto: 'Cancelada' }
  };
  function opcoesEtapa(tipo, valor) {
    return Object.keys(ETAPAS).filter(k => !(tipo === '5pq' && k === 'acoes'))
      .map(k => `<option value="${k}" ${k === (valor || 'investigacao') ? 'selected' : ''}>${ETAPAS[k].rotulo}</option>`).join('');
  }
  function etiquetaEtapa(sit) {
    const e = ETAPAS[sit] || ETAPAS.investigacao;
    return `<span class="etapa ${ETAPAS[sit] ? sit : 'investigacao'}">${e.curto}</span>`;
  }
  function diasDesde(iso) {
    if (!iso) return null;
    return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 864e5));
  }

  // ── Ações (plano de ação da NIAT e ações das cadeias do 5 Porquês) ─
  const STATUS_ACAO = {
    pendente:  { rotulo: 'Pendente',     ic: 'hourglass',      cor: '#eda100' },
    andamento: { rotulo: 'Em andamento', ic: 'refresh-cw',     cor: '#2a78d6' },
    concluida: { rotulo: 'Concluída',    ic: 'circle-check',   cor: '#0ca30c' },
    cancelada: { rotulo: 'Cancelada',    ic: 'ban',            cor: '#9aa5b1' },
    atrasada:  { rotulo: 'Atrasada',     ic: 'triangle-alert', cor: '#d03b3b' }   // calculado, não se escolhe
  };
  function hojeISO() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  // Situação real da ação: atrasada quando o prazo passou e ela não foi concluída/cancelada
  function situacaoAcao(a) {
    const st = a.status || 'pendente';
    if (st === 'concluida' || st === 'cancelada') return st;
    const prazo = dataISO(a.quando || a.prazo);
    if (prazo && prazo < hojeISO()) return 'atrasada';
    return st;
  }
  function novoId() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); }
  function opcoesStatus(valor) {
    return ['pendente', 'andamento', 'concluida', 'cancelada'].map(k =>
      `<option value="${k}" ${k === (valor || 'pendente') ? 'selected' : ''}>${STATUS_ACAO[k].rotulo}</option>`).join('');
  }
  // Mantém a data de conclusão coerente com o status
  function ajustarConclusao(a) {
    if (a.status === 'concluida') { if (!a.concluida_em) a.concluida_em = hojeISO(); }
    else delete a.concluida_em;
    return a;
  }

  // ── Catálogo do Ishikawa (grupos e itens ativos, em ordem) ────────
  async function catalogoIshikawa() {
    const [g, i] = await Promise.all([
      sb.from('ishikawa_grupos').select('*').eq('ativo', true).order('ordem'),
      sb.from('ishikawa_itens').select('*').eq('ativo', true).order('ordem')
    ]);
    if (g.error) throw g.error;
    if (i.error) throw i.error;
    return g.data.map(gr => ({ ...gr, itens: i.data.filter(it => it.grupo_id === gr.id) }));
  }

  const ICONES_GRUPO = ['hard-hat', 'tractor', 'clipboard-list', 'package', 'leaf', 'gauge', 'wrench', 'users', 'shield-check', 'ruler', 'flag', 'cog', 'circle-alert', 'tag'];
  const GRUPO_PADRAO = { mao_de_obra: 'hard-hat', maquina: 'tractor', metodo: 'clipboard-list', material: 'package', meio_ambiente: 'leaf', medicao: 'gauge' };
  function iconeGrupo(g) {
    if (g && window.ICONES && window.ICONES.nomes.includes(g.icone)) return g.icone;
    return (g && GRUPO_PADRAO[g.chave]) || 'tag';
  }

  // ── Listas de opções da NIAT (editáveis pelo Administrador) ──────
  const LISTAS = {
    categoria:    'Categoria',
    parte_corpo:  'Parte do corpo atingida',
    tipo_lesao:   'Tipo de lesão',
    tipo_contato: 'Tipo de contato'
  };
  // Listas de nomes: também em opcoes_lista; os campos usam js/nomes.js
  const LISTAS_NOMES = { responsavel: 'Responsáveis pelas ações', gerente: 'Gerentes locais' };
  async function opcoesListas() {
    const { data, error } = await sb.from('opcoes_lista').select('*').eq('ativo', true).order('ordem');
    if (error) throw error;
    const m = Object.fromEntries(Object.keys({ ...LISTAS, ...LISTAS_NOMES }).map(k => [k, []]));
    data.forEach(o => (m[o.lista] = m[o.lista] || []).push(o));
    return m;
  }
  // Garante que um valor já gravado continue aparecendo, mesmo que tenha saído da lista
  function garantirOpcao(select, valor) {
    if (!valor || [...select.options].some(o => o.value === valor)) return;
    const o = document.createElement('option');
    o.value = valor; o.textContent = valor; o.title = 'Opção que não está mais na lista atual (mantida neste relatório)';
    select.appendChild(o);
  }

  // ── Número do relatório: o usuário digita só a sequência ──────────
  // Tipo, unidade e ano ficam fixos ao redor do campo (ex.: NIAT-FSJ-[ 28 ]/2026)
  function seqDe(numero) { const m = /-0*(\d+)\/\d{4}$/.exec(numero || ''); return m ? m[1] : ''; }
  function campoNumero(input, tipo) {
    const wrap = document.createElement('span');
    wrap.className = 'num-wrap';
    const pre = document.createElement('span'), suf = document.createElement('span');
    pre.className = 'num-pre'; suf.className = 'num-suf';
    input.parentNode.insertBefore(wrap, input);
    wrap.append(pre, input, suf);
    input.maxLength = 6; input.inputMode = 'numeric'; input.style.textTransform = 'none';
    input.title = 'Digite só o número sequencial. Tipo, unidade e ano são preenchidos automaticamente. Em branco, o sistema numera sozinho.';
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, ''); });
    return {
      atualizar(unidade, ano) {
        pre.textContent = (tipo === 'niat' ? 'NIAT' : '5PQ') + '-' + (unidade || '___') + '-';
        suf.textContent = '/' + (ano || new Date().getFullYear());
      }
    };
  }

  // ── Técnicos de segurança (com as unidades de cada um) ────────────
  async function tecnicos(incluirInativos) {
    let q = sb.from('tecnicos').select('id,nome,perfil_id,ativo,tecnico_unidades(unidade)').order('nome');
    if (!incluirInativos) q = q.eq('ativo', true);
    const { data, error } = await q;
    if (error) throw error;
    return data.map(t => ({ ...t, unidades: (t.tecnico_unidades || []).map(u => u.unidade) }));
  }

  // ── Usuários ativos (para o Administrador escolher o responsável) ─
  async function usuariosAtivos() {
    const { data, error } = await sb.from('equipe').select('id,nome,email,papel,comite').eq('situacao', 'ativo').order('nome');
    if (error) throw error;
    return data;
  }
  // Monta o seletor "Responsável" na barra do formulário (só Administrador)
  async function seletorResponsavel(perfil, select, valor) {
    if (perfil.papel !== 'admin') { select.hidden = true; return false; }
    const lista = (await usuariosAtivos()).filter(u => u.papel !== 'gestor');
    select.innerHTML = lista.map(u =>
      `<option value="${u.id}">${esc(u.nome || u.email)}${u.id === perfil.id ? ' (eu)' : ''}</option>`).join('');
    select.value = valor || perfil.id;
    select.hidden = false;
    return true;
  }

  // ── Fotos ─────────────────────────────────────────────────────────
  // Reduz a foto (máx. 1600 px, JPEG) antes de enviar — economiza espaço gratuito
  function comprimirImagem(arquivo, max = 1600, qualidade = 0.78) {
    return new Promise((ok, erro) => {
      const img = new Image();
      const url = URL.createObjectURL(arquivo);
      img.onload = () => {
        let { width: w, height: h } = img;
        if (w > max || h > max) { const f = max / Math.max(w, h); w = Math.round(w * f); h = Math.round(h * f); }
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(b => b ? ok(b) : erro(new Error('Falha ao processar a foto')), 'image/jpeg', qualidade);
      };
      img.onerror = () => { URL.revokeObjectURL(url); erro(new Error('Arquivo de imagem inválido')); };
      img.src = url;
    });
  }
  async function urlsFotos(caminhos) {
    if (!caminhos.length) return {};
    const { data, error } = await sb.storage.from('fotos').createSignedUrls(caminhos, 60 * 60);
    if (error) throw error;
    const m = {};
    data.forEach(d => { if (d.signedUrl) m[d.path] = d.signedUrl; });
    return m;
  }

  // ── Campos genéricos dos formulários (data-f) ─────────────────────
  function lerCampos(raiz) {
    const o = {};
    raiz.querySelectorAll('[data-f]').forEach(el => {
      const k = el.dataset.f;
      if (el.type === 'checkbox') o[k] = el.checked;
      else if (el.type === 'radio') { if (el.checked) o[k] = el.value; else if (!(k in o)) o[k] = ''; }
      else if ('value' in el && el.tagName !== 'DIV' && el.tagName !== 'SPAN') o[k] = el.value;
      else o[k] = el.innerText.replace(/ /g, ' ').replace(/\n$/, '');
    });
    return o;
  }
  function escreverCampos(raiz, dados) {
    raiz.querySelectorAll('[data-f]').forEach(el => {
      const k = el.dataset.f;
      if (!(k in dados)) return;
      const v = dados[k];
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.type === 'radio') el.checked = (el.value === v);
      else if ('value' in el && el.tagName !== 'DIV' && el.tagName !== 'SPAN') el.value = v ?? '';
      else el.textContent = v ?? '';
    });
  }

  // ── Controle de alterações não salvas ─────────────────────────────
  const alteracoes = {
    sujo: false,
    vigiar(raiz, aoMudar) {
      const marcar = () => { if (!this.sujo) { this.sujo = true; aoMudar && aoMudar(true); } };
      raiz.addEventListener('input', marcar);
      raiz.addEventListener('change', marcar);
      window.addEventListener('beforeunload', e => { if (this.sujo) { e.preventDefault(); e.returnValue = ''; } });
    },
    limpar(aoMudar) { this.sujo = false; aoMudar && aoMudar(false); }
  };

  // ── Gravação com aviso: não passa por cima do que outra pessoa salvou ──
  // Só grava se o registro ainda estiver na versão que foi aberta (atualizado_em).
  // Se mudou nesse meio-tempo, pergunta o que fazer. Devolve a linha gravada ou null se nada foi salvo.
  async function gravarVersao(tabela, id, linha, versao, campos, aoRecarregar) {
    for (;;) {
      let q = sb.from(tabela).update(linha).eq('id', id);
      if (versao) q = q.eq('atualizado_em', versao);
      const { data, error } = await q.select(campos + ',atualizado_em').maybeSingle();
      if (error) throw error;
      if (data) return data;
      const { data: atual, error: e2 } = await sb.from(tabela).select('atualizado_em,atualizado_por').eq('id', id).maybeSingle();
      if (e2) throw e2;
      if (!atual) throw new Error('Este registro foi excluído ou não está mais com você.');
      if (atual.atualizado_em === versao) throw new Error('Você não tem permissão para alterar este registro.');
      const escolha = await avisoConflito(atual);
      if (escolha === 'recarregar') { aoRecarregar(); location.reload(); return null; }
      if (escolha !== 'sobrepor') { toast('Nada foi salvo. Suas alterações continuam na tela.', '', 5000); return null; }
      versao = atual.atualizado_em;
    }
  }
  async function avisoConflito(atual) {
    const s = await sessao();
    let quem = 'outra pessoa';
    if (s && atual.atualizado_por === s.user.id) quem = 'você, em outra aba ou aparelho';
    else if (atual.atualizado_por) {
      const { data } = await sb.from('equipe').select('nome').eq('id', atual.atualizado_por).limit(1);
      if (data && data[0] && data[0].nome) quem = data[0].nome;
    }
    return new Promise(res => {
      const d = document.createElement('dialog');
      d.className = 'dlg';
      d.innerHTML = `<div class="dlg-cab"><h3>Este registro mudou enquanto você editava</h3></div>
        <div class="dlg-corpo"><p style="margin:0 0 10px">Última gravação: <b>${esc(quem)}</b>, em ${dataHoraBR(atual.atualizado_em)}.</p>
        <p style="margin:0 0 10px">Se você salvar por cima, o que foi gravado nesse meio-tempo será substituído pelo que está na sua tela.</p>
        <p style="margin:0">Se abrir a versão atual, o que você digitou e não salvou será perdido.</p></div>
        <div class="dlg-rod" style="flex-wrap:wrap"><button type="button" class="btn" data-v="sobrepor">Salvar por cima</button>
        <button type="button" class="btn" data-v="recarregar">Abrir a versão atual</button>
        <button type="button" class="btn primario" data-v="">Voltar sem salvar</button></div>`;
      document.body.appendChild(d);
      const fechar = v => { d.close(); d.remove(); res(v); };
      d.querySelectorAll('button').forEach(b => b.onclick = () => fechar(b.dataset.v));
      d.addEventListener('cancel', e => { e.preventDefault(); fechar(''); });
      d.showModal();
      d.querySelector('.primario').focus();
    });
  }

  // ── Tabelas sem rolagem lateral: compacta e, se ainda não couber, uma linha por cartão (css/app.css) ──
  function rotular(tab) {
    const ths = tab.tHead ? [...tab.tHead.rows[0]?.cells || []].map(th => th.textContent.trim()) : [];
    for (const corpo of tab.tBodies) for (const tr of corpo.rows) {
      if ([...tr.cells].some(td => td.colSpan > 1)) continue;
      [...tr.cells].forEach((td, i) => {
        if (ths[i]) td.dataset.rot = ths[i];
        td.classList.toggle('vazia', !td.childElementCount && !td.textContent.trim());
      });
    }
  }
  function ajustarTabela(wrap) {
    const tab = wrap.querySelector(':scope > table.tabela');
    if (!tab || !wrap.clientWidth) return;
    wrap.classList.remove('tb-compacta', 'tb-cartoes');
    const sobra = () => wrap.scrollWidth - wrap.clientWidth > 1;
    let cartoes = wrap.clientWidth < 620 && tab.tHead && tab.tHead.rows[0] && tab.tHead.rows[0].cells.length > 2;
    if (!cartoes && sobra()) { wrap.classList.add('tb-compacta'); cartoes = sobra(); }
    if (cartoes) {
      wrap.classList.remove('tb-compacta');
      tab.classList.toggle('ordenavel', !!tab.querySelector(':scope > thead th[data-ord]'));
      rotular(tab); tab.querySelectorAll('.det-in table').forEach(rotular);
      wrap.classList.add('tb-cartoes');
    }
  }
  function ajustarTabelas() {
    const vistas = new Map();
    const ro = new ResizeObserver(es => es.forEach(({ target: w }) => {
      if (vistas.get(w) !== w.clientWidth) { vistas.set(w, w.clientWidth); ajustarTabela(w); }
    }));
    const achar = raiz => raiz.querySelectorAll('.tabela-wrap').forEach(w => { if (!vistas.has(w)) { vistas.set(w, -1); ro.observe(w); } });
    new MutationObserver(ms => {
      const mudaram = new Set();
      ms.forEach(m => { const w = m.target.closest && m.target.closest('.tabela-wrap'); if (w) mudaram.add(w); });
      achar(document);
      mudaram.forEach(ajustarTabela);
    }).observe(document.body, { childList: true, subtree: true });
    achar(document);
    if (document.fonts) document.fonts.ready.then(() => vistas.forEach((_, w) => ajustarTabela(w)));
  }
  if (document.body) ajustarTabelas(); else document.addEventListener('DOMContentLoaded', ajustarTabelas);

  window.SST = {
    gravarVersao, todasLinhas, sb, CLASSIF, TIPOS, esc, hojeBR, dataISO, dataBR, dataHoraBR, iniciais, primeiroNome, param, naURL, filtrosNaURL,
    traduzErro, toast, ic: (n, t) => window.ic(n, t), sessao, perfilAtual, exigirLogin, escolherEmpresa, gerenciarUsuarios, sair, barra, unidades, preencherUnidades,
    siglaDe, tecnicos, seqDe, campoNumero, LISTAS, LISTAS_NOMES, opcoesListas, garantirOpcao, ETAPAS, opcoesEtapa, etiquetaEtapa, diasDesde, ICONES_GRUPO, iconeGrupo, STATUS_ACAO, hojeISO, situacaoAcao, novoId, opcoesStatus, ajustarConclusao, catalogoIshikawa, usuariosAtivos, seletorResponsavel, comprimirImagem, urlsFotos, lerCampos, escreverCampos, alteracoes
  };
})();
