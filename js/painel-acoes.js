/* =====================================================================
   Indicadores, gráficos, cobrança, lista, planilha e PDF das ações.
   Usado por: Ações e Relatório geral das
   investigações (area 'inv'), da prevenção (area 'insp') e da gestão (area 'gestao'). Cada página monta só
   os blocos que quer mostrar e chama iniciarPainel({ menu, area, ... }). Bloco que não existe na página é ignorado.
   ===================================================================== */
const { sb, esc, toast, traduzErro, STATUS_ACAO } = SST;
const $ = id => document.getElementById(id);
const val = id => $(id) ? $(id).value : '';
let CFG = {};
const FILTROS = ['f-quem', 'f-unidade', 'f-tecnico', 'f-tipo', 'f-sit', 'f-ano', 'f-classif', 'f-grupo', 'f-norma', 'f-origem'];
const css = n => getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(n).trim();
const ORDEM_ST = ['concluida', 'andamento', 'pendente', 'atrasada', 'cancelada'];
const ABERTAS = ['pendente', 'andamento', 'atrasada'];
const TIPOS = { niat: 'Definida na NIAT', '5pq': 'Definida no 5 Porquês', rep: 'Replicada', insp: 'Inspeção ou checklist', comite: 'Criada pelo Comitê' };
const GRUPOS = { nr: 'Inspeção de NR', incendio: 'Combate a incêndio', comite: 'Comitê de Segurança' };
const ORIGENS = { investigacao: 'Investigação', prevencao: 'Prevenção', comite: 'Comitê de Segurança' };
const rotuloTipo = a => CFG.area === 'gestao' ? ORIGENS[a.area] : a.tipo === 'insp' ? GRUPOS[a.grupo] || TIPOS.insp : TIPOS[a.tipo];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// única na tela: relatórios diferentes podem ter ações com a mesma chave
const chaveDe = a => [a.tipo, a.rid, a.chave].join(':');
let RELS = {};
let perfil, admin, acoes = [], unidades = [], graficos = {}, mudadas = new Set();

// ── Carga dos dados ───────────────────────────────────────────────
// Gestão: o banco já devolve as ações atribuídas aos gestores, lidas de onde cada uma mora
async function carregarGestao() {
  const { data, error } = await sb.rpc('acoes_gestao');
  if (error) throw error;
  const link = { niat: 'niat.html?id=', '5pq': 'cincoporques.html?id=', insp: 'inspecao.html?id=' };
  return data.map(a => ({ ...a, link: a.reuniao ? 'reuniao.html?id=' + a.reuniao : a.abre && link[a.tipo] ? link[a.tipo] + a.rid : '', uns: a.unidade ? [a.unidade] : [], ocorrISO: a.data, criadaISO: a.criada, tecnico_nome: a.tecnico_nome || '—',
    nc: a.tipo === 'insp' ? a.detalhe : '', origem: [ORIGENS[a.area], a.tipo === 'comite' && a.numero === 'Ação do Comitê' ? '' : a.numero, a.norma || ''].filter(Boolean).join(' — '), busca: a.detalhe }));
}
async function carregar() {
  if (CFG.area === 'gestao') return prepararAcoes(await carregarGestao());
  const vazio = Promise.resolve({ data: [] }), soInsp = CFG.area === 'insp';
  const [r1, r2, r3, r4, r5, tecs, pfs] = await Promise.all([
    soInsp ? vazio : sb.from('relatorios').select('id,tipo,numero,unidade,responsavel,classificacao,situacao,situacao_desde,situacao_obs,data_ocorrencia,niat_id,ano,dados'),
    soInsp ? vazio : sb.from('lista_relatorios').select('id,unidade_nome,responsavel_nome,autor,niat_numero'),
    soInsp ? vazio : sb.from('acoes_replicadas').select('*'),
    CFG.area === 'inv' ? vazio : SST.todasLinhas(() => sb.from('inspecoes').select('id,numero,unidade,nr,titulo,grupo,data,local,situacao,responsavel,itens')),
    CFG.area ? vazio : sb.from('acoes_comite').select('*,gestores(nome,perfil_id),comite_assuntos(comite_reunioes(id,numero,data))'),
    SST.tecnicos(true).catch(() => []),
    admin ? SST.usuariosAtivos().catch(() => []) : Promise.resolve([])
  ]);
  const err = [r1, r2, r3, r4, r5].find(x => x.error); if (err) throw err.error;
  const nomeRel = Object.fromEntries((r2.data || []).map(l => [l.id, l.responsavel_nome]));
  const nomePerfil = Object.fromEntries(pfs.map(p => [p.id, p.nome]));
  nomePerfil[perfil.id] = perfil.nome;
  const tecPorId = Object.fromEntries(tecs.map(t => [t.id, t]));
  tecs.forEach(t => { if (t.perfil_id && !nomePerfil[t.perfil_id]) nomePerfil[t.perfil_id] = t.nome; });

  const lista = [];
  // 1) Plano de ação das NIATs + ações definidas nas análises 5 Porquês
  const rels = r1.data || [];
  const extra = Object.fromEntries((r2.data || []).map(l => [l.id, l]));
  RELS = Object.fromEntries(rels.map(r => [r.id, Object.assign(r, extra[r.id])]));
  const cincos = rels.filter(r => r.tipo === '5pq');
  rels.filter(r => r.tipo === 'niat').forEach(r => {
    if (!admin && r.responsavel !== perfil.id) return;
    const filhos = cincos.filter(c => c.niat_id === r.id);
    const base = { niat: r, filhos, tecnico: r.responsavel, tecnico_nome: nomeRel[r.id] || nomePerfil[r.responsavel] || '—', uns: [r.unidade], ocorrISO: r.data_ocorrencia };
    ACOES.doRelatorio(r).forEach(a => lista.push({ ...base, ...a, link: 'niat.html?id=' + r.id, criadaISO: (a.criado_em || '').slice(0, 10) || r.data_ocorrencia,
      p5: null, origem: `Plano de ação da ${r.numero}` }));
    filhos.forEach(c => ACOES.doRelatorio(c).forEach(a => lista.push({ ...base, ...a, link: 'cincoporques.html?id=' + c.id, criadaISO: (a.criado_em || '').slice(0, 10) || r.data_ocorrencia,
      p5: { numero: c.numero, id: c.id, causa: a.causa }, origem: `Definida na análise ${c.numero}, ligada à ${r.numero}` })));
  });
  // 5 Porquês sem NIAT ligada
  cincos.filter(c => !c.niat_id && (admin || c.responsavel === perfil.id)).forEach(c => ACOES.doRelatorio(c).forEach(a => lista.push({ ...a,
    link: 'cincoporques.html?id=' + c.id, tecnico: c.responsavel, tecnico_nome: nomeRel[c.id] || nomePerfil[c.responsavel] || '—', uns: [c.unidade], ocorrISO: c.data_ocorrencia,
    criadaISO: (a.criado_em || '').slice(0, 10) || c.data_ocorrencia, p5: { numero: c.numero, id: c.id, causa: a.causa }, origem: `Definida na análise ${c.numero} (sem NIAT ligada)` })));
  // 2) Ações replicadas para técnicos de outras unidades
  (r3.data || []).forEach(x => {
    const t = tecPorId[x.tecnico_id] || {};
    if (!admin && t.perfil_id !== perfil.id) return;
    const numOrigem = (RELS[x.relatorio_id] || {}).numero || x.origem_numero;   // o número da NIAT pode ter sido corrigido depois
    lista.push({ tipo: 'rep', chave: x.id, rep: x.id, rid: x.relatorio_id, numero: numOrigem, link: 'niat.html?id=' + x.relatorio_id,
      tecnico: t.perfil_id || 'tec:' + x.tecnico_id, tecnico_nome: x.tecnico_nome || t.nome || '—',
      uns: (t.unidades && t.unidades.length) ? t.unidades : [], oque: x.acao, quem: x.tecnico_nome || '', prazo: x.prazo || '',
      status: x.status || 'pendente', concluida_em: x.concluida_em, criadaISO: (x.criado_em || '').slice(0, 10), ocorrISO: (x.criado_em || '').slice(0, 10),
      origem: 'Replicada da ' + numOrigem });
  });
  // 3) Ações das não conformidades das inspeções
  (r4.data || []).forEach(ins => {
    if (!admin && ins.responsavel !== perfil.id) return;
    if (soInsp && ins.grupo === 'comite') return;   // fica em Gestão de Segurança
    // norma (NR-12) ou, no combate a incêndio, o instrumento (Hidrante, …)
    const norma = ins.grupo === 'nr' ? ins.nr : ins.titulo;
    if (soInsp) RELS[ins.id] = Object.assign(ins, { norma, ano: +ins.data.slice(0, 4), responsavel_nome: nomePerfil[ins.responsavel] || '—', unidade_nome: (unidades.find(u => u.sigla === ins.unidade) || {}).nome || ins.unidade });
    (ins.itens || []).forEach(it => {
      const a = it.acao;
      if (it.res !== 'NC' || !a || !(a.oque || a.gestor_id)) return;
      lista.push({ tipo: 'insp', chave: a.id, insp: ins.id, rid: ins.id, numero: ins.numero, link: 'inspecao.html?id=' + ins.id,
        tecnico: ins.responsavel, tecnico_nome: nomePerfil[ins.responsavel] || '—', uns: [ins.unidade],
        oque: a.oque || it.texto, quem: a.quem || '', prazo: a.prazo || '', status: a.status || 'pendente', concluida_em: a.concluida_em || null,
        criadaISO: (a.criado_em || '').slice(0, 10) || ins.data, ocorrISO: ins.data, grupo: ins.grupo, norma, nc: it.texto || '', origem: `${norma} — ${it.texto || ''}` });
    });
  });
  // 4) Ações do Comitê: das reuniões e avulsas. A pauta não vem junto; a reunião só é lida por quem é do Comitê
  (r5.data || []).forEach(c => {
    const minha = (c.gestores || {}).perfil_id === perfil.id, r = (c.comite_assuntos || {}).comite_reunioes, dia = r ? r.data : c.criado_em.slice(0, 10);
    if (!admin && !minha && c.criado_por !== perfil.id) return;
    lista.push({ tipo: 'comite', area: 'comite', minha, chave: c.id, rid: c.id, numero: r ? 'Reunião ' + r.numero : 'Ação do Comitê', link: r ? 'reuniao.html?id=' + r.id : '', tecnico: c.criado_por, tecnico_nome: c.criado_por_nome || '—', uns: c.unidade ? [c.unidade] : [],
    oque: c.oque, quem: (c.gestores || {}).nome || '', prazo: c.prazo, status: c.status, concluida_em: c.concluida_em, criadaISO: c.criado_em.slice(0, 10), ocorrISO: dia, origem: r ? `Reunião ${r.numero} do Comitê de Segurança` : 'Criada pelo Comitê de Segurança' });
  });
  await prepararAcoes(lista);
}
async function prepararAcoes(lista) {
  lista.forEach(a => {
    a.prazoISO = SST.dataISO(a.prazo);
    a.sit = SST.situacaoAcao({ status: a.status, quando: a.prazo });
    a.uns_nome = a.uns.map(u => (unidades.find(x => x.sigla === u) || {}).nome || u);
    if (!a.uns.length) a.uns_nome = ['(sem unidade)'];
  });
  if (CFG.aposCarregar) await CFG.aposCarregar(lista);
  acoes = lista;
  montarPessoas();
}

// ── Pessoas (campo "quem"): junta grafias da mesma pessoa e separa "A/B" ──
const capital = t => String(t).toLowerCase().replace(/(^|[\s/(-])\S/g, c => c.toUpperCase()).replace(/\b(De|Da|Do|Dos|Das|E)\b/g, m => m.toLowerCase());
function partesQuem(q) {
  return String(q || '').split(/\s*(?:\/|,|;|\+|\n|\s+e\s+)\s*/i).map(x => x.replace(/^\s*\d+\s*[.)-]\s*/, '').trim()).filter(Boolean);
}
let PESSOA = {};   // chave normalizada do nome → { k, nome }
function montarPessoas() {
  const cont = {};
  acoes.forEach(a => partesQuem(a.quem).forEach(n => { const k = norm(n).replace(/\s+/g, ' '); (cont[k] = cont[k] || { n: 0, formas: {} }).n++; cont[k].formas[n] = (cont[k].formas[n] || 0) + 1; }));
  const porPrimeiro = {};
  Object.keys(cont).forEach(k => (porPrimeiro[k.split(' ')[0]] = porPrimeiro[k.split(' ')[0]] || []).push(k));
  PESSOA = {};
  Object.entries(porPrimeiro).forEach(([pri, ks]) => {
    const longos = ks.filter(k => k.includes(' '));
    // Mesma pessoa quando só existe um nome completo com esse primeiro nome
    if (longos.length <= 1) {
      const alvo = longos[0] || ks[0];
      const forma = Object.entries(cont[alvo].formas).sort((a, b) => b[1] - a[1])[0][0];
      ks.forEach(k => PESSOA[k] = { k: alvo, nome: capital(forma) });
    } else {
      ks.forEach(k => {
        const alvo = k.includes(' ') ? k : longos.sort((a, b) => cont[b].n - cont[a].n)[0];
        PESSOA[k] = { k: alvo, nome: capital(Object.keys(cont[alvo].formas)[0]) };
      });
    }
  });
  acoes.forEach(a => {
    const ps = partesQuem(a.quem).map(n => PESSOA[norm(n).replace(/\s+/g, ' ')]).filter(Boolean);
    a.pessoas = ps.length ? [...new Map(ps.map(p => [p.k, p])).values()] : [{ k: '-', nome: 'Sem responsável definido' }];
  });
}

// ── Filtros ───────────────────────────────────────────────────────
function dataBase(a) {
  return { prazo: a.prazoISO, criada: a.criadaISO, ocorrencia: a.ocorrISO, conclusao: a.concluida_em }[val('f-base') || 'prazo'] || null;
}
function filtradas(semBusca) {
  const pq = val('f-quem'), u = val('f-unidade'), t = val('f-tecnico'), tp = val('f-tipo'), s = val('f-sit'), de = val('f-de'), ate = val('f-ate'), ano = val('f-ano'), cl = val('f-classif'), gr = val('f-grupo'), nm = val('f-norma'), og = val('f-origem');
  const rel = a => RELS[a.rid] || {};
  const termos = semBusca ? [] : norm($('f-busca').value).split(/\s+/).filter(Boolean);
  return acoes.filter(a => (!pq || a.pessoas.some(p => p.k === pq)) && (!u || a.uns.includes(u)) && (!t || a.tecnico === t) && (!tp || tp.split(',').includes(a.tipo)) &&
    (!ano || String(rel(a).ano) === ano) && (!cl || rel(a).classificacao === cl) &&
    (!gr || a.grupo === gr) && (!nm || a.norma === nm) && (!og || a.area === og) &&
    (s === 'abertas' ? ABERTAS.includes(a.sit) : !s || a.sit === s) &&
    ((!de && !ate) || ((d => d && (!de || d >= de) && (!ate || d <= ate))(dataBase(a)))) &&
    termos.every(x => norm([a.oque, a.quem, a.numero, a.p5 ? a.p5.numero : '', a.niat ? a.niat.numero : '', a.tecnico_nome, a.uns_nome.join(' '), a.origem, a.busca].join(' ')).includes(x)));
}
function periodo(p) {
  const hoje = SST.hojeISO(), d = new Date(), iso = x => x.toISOString().slice(0, 10);
  const menos = n => iso(new Date(Date.now() - n * 864e5)), mais = n => iso(new Date(Date.now() + n * 864e5));
  let de = '', ate = '';
  if (p === 'mes') { de = hoje.slice(0, 8) + '01'; ate = iso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)); }
  if (p === '30') { de = menos(30); ate = hoje; }
  if (p === '90') { de = menos(90); ate = hoje; }
  if (p === 'ano') { de = hoje.slice(0, 4) + '-01-01'; ate = hoje.slice(0, 4) + '-12-31'; }
  if (p === 'prox30') { de = hoje; ate = mais(30); $('f-base').value = 'prazo'; $('f-sit').value = 'abertas'; }
  $('f-de').value = de; $('f-ate').value = ate;
  marcarPeriodo(p);
  desenhar();
}
function marcarPeriodo(p) { document.querySelectorAll('#periodos button').forEach(b => b.classList.toggle('on', b.dataset.p === p)); }

// ── Indicadores ───────────────────────────────────────────────────
function contar(l) {
  const c = { total: l.length, concluida: 0, andamento: 0, pendente: 0, atrasada: 0, cancelada: 0, noPrazo: 0 };
  l.forEach(a => { c[a.sit]++; if (a.sit === 'concluida' && (!a.prazoISO || !a.concluida_em || a.concluida_em <= a.prazoISO)) c.noPrazo++; });
  c.abertas = c.pendente + c.andamento + c.atrasada;
  c.validas = c.total - c.cancelada;
  c.pct = c.validas ? Math.round(100 * c.concluida / c.validas) : null;
  return c;
}
function desenharKpis(l) {
  const c = contar(l), hoje = SST.hojeISO(), em7 = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const vencendo = l.filter(a => ['pendente', 'andamento'].includes(a.sit) && a.prazoISO && a.prazoISO >= hoje && a.prazoISO <= em7).length;
  const k = (v, r, s = '', cls = '') => `<div class="sst-card kpi ${cls}"><div class="v">${v}</div><div class="r">${r}</div>${s}</div>`;
  $('kpis').innerHTML =
    k(c.total, 'Ações no filtro', `<div class="s">${c.cancelada} cancelada(s)</div>`) +
    k(c.abertas, 'Abertas', `<div class="s">${c.pendente} pendente(s) · ${c.andamento} em andamento</div>`) +
    k(c.atrasada, SST.ic('triangle-alert', 13) + ' Atrasadas', '<div class="s">prazo vencido</div>', c.atrasada ? 'alerta-kpi' : '') +
    k(vencendo, 'Vencem em 7 dias', '<div class="s">pendentes ou em andamento</div>') +
    k(c.pct === null ? '—' : c.pct + '%', 'Concluídas', `<div class="medidor"><span style="width:${c.pct || 0}%"></span></div><div class="s">${c.concluida} de ${c.validas}</div>`) +
    k(c.concluida ? Math.round(100 * c.noPrazo / c.concluida) + '%' : '—', 'Concluídas no prazo', `<div class="s">${c.noPrazo} de ${c.concluida} concluída(s)</div>`);
}

// ── Gráficos ──────────────────────────────────────────────────────
Chart.defaults.font.family = '"Segoe UI", Arial, sans-serif';
Chart.defaults.font.size = 12;
Chart.defaults.color = '#52514e';
const tooltip = { backgroundColor: '#1f2937', padding: 10, cornerRadius: 6, boxPadding: 4, usePointStyle: true };
const legenda = { position: 'top', align: 'start', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 14 } };
const eixo = t => ({ grid: { color: css('--grid') }, border: { display: false }, ticks: { precision: 0 }, title: t ? { display: true, text: t, color: '#6b7280', font: { size: 11 } } : undefined });
// Atualiza o gráfico existente (sem recriar), para a mudança aparecer animada
function grafico(id, cfg) {
  if (!$(id)) return;
  const g = graficos[id];
  if (g && g.config.type === cfg.type) {
    g.data.labels = cfg.data.labels;
    cfg.data.datasets.forEach((ds, i) => { if (g.data.datasets[i]) Object.assign(g.data.datasets[i], ds); else g.data.datasets.push(ds); });
    g.data.datasets.length = cfg.data.datasets.length;
    g.update();
    return;
  }
  if (g) g.destroy();
  graficos[id] = new Chart($(id), cfg);
}
function porStatus(grupos, nomes) {
  return ORDEM_ST.filter(k => k !== 'cancelada').map(k => ({ label: STATUS_ACAO[k].rotulo, data: nomes.map(n => grupos[n].filter(a => a.sit === k).length),
    backgroundColor: css('--st-' + k), borderColor: css('--surface-1'), borderWidth: 2, borderRadius: 4, borderSkipped: false, maxBarThickness: 26 }));
}
function barrasEmpilhadas(id, grupos, onClick) {
  const nomes = Object.keys(grupos).sort((a, b) => grupos[b].length - grupos[a].length);
  grafico(id, { type: 'bar',
    data: { labels: nomes.length ? nomes : ['Sem ações'], datasets: porStatus(grupos, nomes) },
    options: { indexAxis: 'y', maintainAspectRatio: false, onClick: (e, el) => el.length && onClick(nomes[el[0].index]),
      onHover: (e, el) => e.native.target.style.cursor = el.length ? 'pointer' : 'default',
      plugins: { legend: legenda, tooltip: { ...tooltip, mode: 'index', callbacks: { footer: it => `Total: ${it.reduce((s, x) => s + x.parsed.x, 0)} ação(ões)` } } },
      scales: { x: { ...eixo('Ações'), stacked: true }, y: { stacked: true, grid: { display: false }, border: { display: false },
        ticks: { callback(v) { const n = this.getLabelForValue(v), m = this.chart.width < 480 ? 18 : 60; return n.length > m ? n.slice(0, m - 1) + '…' : n; } } } } } });
}
function desenharGraficos(l) {
  const c = contar(l);
  // 1) Situação (rosca)
  const ks = ORDEM_ST.filter(k => c[k]);
  grafico('g-sit', { type: 'doughnut',
    data: { labels: ks.map(k => STATUS_ACAO[k].rotulo), datasets: [{ data: ks.map(k => c[k]), backgroundColor: ks.map(k => css('--st-' + k)), borderColor: css('--surface-1'), borderWidth: 2 }] },
    options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { ...legenda, position: 'right' },
      tooltip: { ...tooltip, callbacks: { label: x => ` ${x.label}: ${x.parsed} (${Math.round(100 * x.parsed / c.total)}%)` } } },
      onClick: (e, el) => { if (el.length) { $('f-sit').value = ks[el[0].index]; desenhar(); } } } });

  // 2) Criadas × concluídas por mês (+ abertas acumuladas)
  const meses = [];
  const de = $('f-de').value, ate = $('f-ate').value;
  const todosMeses = [...new Set(l.flatMap(a => [a.criadaISO, a.concluida_em]).filter(Boolean).map(d => d.slice(0, 7)))].sort();
  let ini = de ? de.slice(0, 7) : todosMeses[0], fim = ate ? ate.slice(0, 7) : (todosMeses[todosMeses.length - 1] || SST.hojeISO().slice(0, 7));
  if (fim > SST.hojeISO().slice(0, 7) && !ate) fim = SST.hojeISO().slice(0, 7);
  if (ini) for (let y = +ini.slice(0, 4), m = +ini.slice(5, 7); `${y}-${String(m).padStart(2, '0')}` <= fim && meses.length < 36; m === 12 ? (y++, m = 1) : m++) meses.push(`${y}-${String(m).padStart(2, '0')}`);
  const criadas = meses.map(k => l.filter(a => (a.criadaISO || '').startsWith(k)).length);
  const concl = meses.map(k => l.filter(a => (a.concluida_em || '').startsWith(k)).length);
  const abertasFim = meses.map(k => l.filter(a => a.sit !== 'cancelada' && (a.criadaISO || '') <= k + '-31' && !(a.concluida_em && a.concluida_em <= k + '-31')).length);
  grafico('g-mes', { type: 'bar',
    data: { labels: meses.length ? meses.map(k => `${MESES[+k.slice(5) - 1]}/${k.slice(2, 4)}`) : ['—'], datasets: [
      { type: 'line', label: 'Abertas acumuladas', data: abertasFim, borderColor: '#d03b3b', backgroundColor: '#d03b3b', borderWidth: 2, pointRadius: 3, tension: .25, yAxisID: 'y', order: 0 },
      { label: 'Criadas', data: criadas, backgroundColor: '#2a78d6', borderRadius: 4, maxBarThickness: 22, order: 1 },
      { label: 'Concluídas', data: concl, backgroundColor: '#0ca30c', borderRadius: 4, maxBarThickness: 22, order: 1 }] },
    options: { maintainAspectRatio: false, plugins: { legend: legenda, tooltip: { ...tooltip, mode: 'index', intersect: false } },
      scales: { x: { grid: { display: false }, border: { display: false } }, y: eixo('Ações') } } });

  // 3) Por técnico e 4) por unidade
  const porTec = {}, idTec = {};
  l.forEach(a => { (porTec[a.tecnico_nome] = porTec[a.tecnico_nome] || []).push(a); idTec[a.tecnico_nome] = a.tecnico; });
  if (admin) barrasEmpilhadas('g-tec', porTec, n => { $('f-tecnico').value = idTec[n] || ''; desenhar(); });
  const porUn = {}, siglaUn = {};
  l.forEach(a => a.uns_nome.forEach((n, i) => { (porUn[n] = porUn[n] || []).push(a); siglaUn[n] = a.uns[i] || ''; }));
  barrasEmpilhadas('g-un', porUn, n => { $('f-unidade').value = siglaUn[n] || ''; desenhar(); });

  const porNorma = {}; if ($('g-norma')) l.forEach(a => (porNorma[a.norma] = porNorma[a.norma] || []).push(a));
  barrasEmpilhadas('g-norma', porNorma, n => { $('f-norma').value = n; desenhar(); });

  // Gestão: por gestor e por origem
  if ($('g-gestor')) {
    const porG = {}, idG = {}; l.forEach(a => a.pessoas.forEach(p => { (porG[p.nome] = porG[p.nome] || []).push(a); idG[p.nome] = p.k; }));
    barrasEmpilhadas('g-gestor', porG, n => { $('f-quem').value = idG[n] || ''; desenhar(); });
  }
  if ($('g-origem')) {
    const porO = {}; l.forEach(a => (porO[ORIGENS[a.area]] = porO[ORIGENS[a.area]] || []).push(a));
    barrasEmpilhadas('g-origem', porO, n => { $('f-origem').value = Object.keys(ORIGENS).find(k => ORIGENS[k] === n) || ''; desenhar(); });
  }

  // 5) Por tipo
  const tipos = Object.keys(TIPOS).filter(t => l.some(a => a.tipo === t));
  grafico('g-tipo', { type: 'bar',
    data: { labels: tipos.length ? tipos.map(t => TIPOS[t]) : ['—'], datasets: ORDEM_ST.filter(k => k !== 'cancelada').map(k => ({
      label: STATUS_ACAO[k].rotulo, data: tipos.map(t => l.filter(a => a.tipo === t && a.sit === k).length),
      backgroundColor: css('--st-' + k), borderColor: css('--surface-1'), borderWidth: 2, borderRadius: 4, borderSkipped: false, maxBarThickness: 60 })) },
    options: { maintainAspectRatio: false, plugins: { legend: legenda, tooltip: { ...tooltip, mode: 'index' } },
      onClick: (e, el) => { if (el.length) { $('f-tipo').value = tipos[el[0].index]; desenhar(); } },
      scales: { x: { stacked: true, grid: { display: false }, border: { display: false } }, y: { ...eixo('Ações'), stacked: true } } } });

  // 6) Faixas de atraso
  const hoje = new Date(SST.hojeISO());
  const faixas = [['1 a 15 dias', 1, 15], ['16 a 30 dias', 16, 30], ['31 a 60 dias', 31, 60], ['61 a 90 dias', 61, 90], ['Mais de 90 dias', 91, 1e9]];
  const atr = l.filter(a => a.sit === 'atrasada' && a.prazoISO).map(a => Math.round((hoje - new Date(a.prazoISO)) / 864e5));
  grafico('g-atraso', { type: 'bar',
    data: { labels: faixas.map(f => f[0]), datasets: [{ label: 'Ações atrasadas', data: faixas.map(([, a, b]) => atr.filter(d => d >= a && d <= b).length),
      backgroundColor: ['#f1a7a7', '#e67c7c', '#d03b3b', '#a82424', '#6e1414'], borderRadius: 4, maxBarThickness: 60 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip }, scales: { x: { grid: { display: false }, border: { display: false } }, y: eixo('Ações') } } });
}

// ── Tabelas ───────────────────────────────────────────────────────
// ── Quem cobrar ───────────────────────────────────────────────────
let abertos = new Set();
const diasAtraso = a => a.sit === 'atrasada' && a.prazoISO ? Math.round((new Date(SST.hojeISO()) - new Date(a.prazoISO)) / 864e5) : 0;
function em7(a) { const h = SST.hojeISO(), f = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10); return ['pendente', 'andamento'].includes(a.sit) && a.prazoISO && a.prazoISO >= h && a.prazoISO <= f; }
function grupoPessoas(l) {
  const g = {};
  l.forEach(a => a.pessoas.forEach(p => (g[p.k] = g[p.k] || { k: p.k, nome: p.nome, l: [] }).l.push(a)));
  return Object.values(g).map(x => {
    const c = contar(x.l), atr = x.l.filter(a => a.sit === 'atrasada');
    return { ...x, c, maior: Math.max(0, ...atr.map(diasAtraso)), vence: x.l.filter(em7).length,
      tecs: [...new Set(x.l.map(a => a.tecnico_nome))], uns: [...new Set(x.l.flatMap(a => a.uns_nome))] };
  }).filter(x => x.c.validas)
    .sort((a, b) => (b.k === '-') - (a.k === '-') || b.c.atrasada - a.c.atrasada || b.maior - a.maior || b.vence - a.vence || b.c.abertas - a.c.abertas || a.nome.localeCompare(b.nome));
}
function selo(x) {
  if (x.k === '-') return '<span class="selo sem">Definir responsável</span>';
  if (x.c.atrasada) return '<span class="selo ja">Cobrar já</span>';
  if (x.vence) return '<span class="selo at">Lembrar esta semana</span>';
  if (x.c.abertas) return '<span class="selo ok">Em dia</span>';
  return '<span class="selo ok">Tudo concluído</span>';
}
function miniBarra(c) {
  return `<span class="barra-mini">${['concluida', 'andamento', 'pendente', 'atrasada'].map(k => c[k] ? `<span style="width:${100 * c[k] / c.validas}%;background:${css('--st-' + k)}"></span>` : '').join('')}</span>`;
}
function linhaAcao(a) {
  const d = diasAtraso(a);
  return `<tr><td><span class="st"><i style="background:${css('--st-' + a.sit)}"></i>${STATUS_ACAO[a.sit].rotulo}</span></td>
    <td>${esc(a.oque)}</td><td class="${d ? 'prazo-atr' : ''}">${a.prazoISO ? SST.dataBR(a.prazoISO) : esc(a.prazo || '—')}${d ? `<span class="dias">${d} dia(s) de atraso</span>` : ''}</td>
    <td>${origemHTML(a)}</td><td>${esc(a.tecnico_nome)}</td></tr>`;
}
function mensagem(x) {
  const ordem = l => [...l].sort((a, b) => (a.prazoISO || '9999').localeCompare(b.prazoISO || '9999'));
  const item = a => `• ${a.oque.trim()} (${a.p5 ? a.p5.numero + ' / ' : ''}${a.niat ? a.niat.numero : a.numero}${a.uns_nome[0] ? ' · ' + a.uns_nome[0] : ''}) — prazo ${a.prazoISO ? SST.dataBR(a.prazoISO) : (a.prazo || 'não definido')}${diasAtraso(a) ? `, ${diasAtraso(a)} dia(s) de atraso` : ''}`;
  const atr = ordem(x.l.filter(a => a.sit === 'atrasada')), vence = ordem(x.l.filter(em7)), outras = ordem(x.l.filter(a => ['pendente', 'andamento'].includes(a.sit) && !em7(a)));
  const pri = x.nome.split(' ')[0];
  let t = `Olá, ${pri}! Tudo bem?\nSegue a situação das ações de segurança do trabalho que estão com você:\n`;
  if (atr.length) t += `\n*ATRASADAS (${atr.length})*\n${atr.map(item).join('\n')}\n`;
  if (vence.length) t += `\n*VENCEM NOS PRÓXIMOS 7 DIAS (${vence.length})*\n${vence.map(item).join('\n')}\n`;
  if (outras.length) t += `\n*EM ABERTO (${outras.length})*\n${outras.map(item).join('\n')}\n`;
  t += atr.length ? `\nPreciso que você me retorne hoje com a nova data de conclusão das atrasadas. Se alguma já foi feita, me avise para eu dar baixa.\nObrigada, ${perfil.nome.split(' ')[0]}.`
                  : `\nQualquer dificuldade para cumprir os prazos, me avise.\nObrigada, ${perfil.nome.split(' ')[0]}.`;
  return t;
}
function tabelaCobrar(l) {
  const gs = grupoPessoas(l);
  if (!gs.length) return '<div class="vazio-p">Nenhuma ação no filtro.</div>';
  window._gs = gs;
  return `<table class="tabela"><thead><tr><th>Pessoa (quem faz)</th><th>O que fazer</th><th class="num-r">Atrasadas</th><th class="num-r">Maior atraso</th>
      <th class="num-r">Vencem em 7 dias</th><th class="num-r">Abertas</th><th>Andamento</th><th>Técnico que acompanha</th></tr></thead><tbody>
    ${gs.map((x, i) => {
      const ab = abertos.has(x.k), abertasL = x.l.filter(a => ABERTAS.includes(a.sit)).sort((a, b) => ({ atrasada: 0, andamento: 1, pendente: 2 }[a.sit] - { atrasada: 0, andamento: 1, pendente: 2 }[b.sit]) || (a.prazoISO || '9999').localeCompare(b.prazoISO || '9999'));
      return `<tr class="pess ${ab ? 'aberto' : ''}" data-i="${i}">
        <td><span class="seta">${SST.ic('chevron-right', 14)}</span><b>${esc(x.nome)}</b><span class="sub">${esc(x.uns.join(', '))}</span></td>
        <td>${selo(x)}</td>
        <td class="num-r">${x.c.atrasada ? `<b class="prazo-atr">${x.c.atrasada}</b>` : '0'}</td>
        <td class="num-r">${x.maior ? `<b class="prazo-atr">${x.maior} dias</b>` : '—'}</td>
        <td class="num-r">${x.vence || '0'}</td><td class="num-r">${x.c.abertas}</td>
        <td>${miniBarra(x.c)}<small>${x.c.concluida}/${x.c.validas}</small></td>
        <td>${esc(x.tecs.join(', '))}</td></tr>
      ${ab ? `<tr class="det"><td colspan="8"><div class="det-in">
        ${x.k === '-' ? '<p class="sub" style="margin:0 0 8px">Estas ações não têm "quem irá fazer". Cobre o técnico responsável para definir.</p>' : ''}
        ${abertasL.length ? `<table><thead><tr><th>Situação</th><th>Ação</th><th>Prazo</th><th>Origem</th><th>Técnico</th></tr></thead><tbody>${abertasL.map(linhaAcao).join('')}</tbody></table>`
          : '<p class="sub" style="margin:0">Nenhuma ação aberta. Tudo concluído no filtro atual.</p>'}
        ${abertasL.length && x.k !== '-' ? `<div class="det-bot">
          <button class="btn pequeno" data-copiar="${i}" type="button">${SST.ic('copy', 14)}<span>Copiar mensagem de cobrança</span></button>
          <a class="btn pequeno" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(mensagem(x))}">${SST.ic('message-square', 14)}<span>Enviar pelo WhatsApp</span></a>
          <button class="btn pequeno" data-filtrar="${esc(x.k)}" type="button">${SST.ic('list-checks', 14)}<span>Ver só as ações dessa pessoa</span></button></div>` : ''}
      </div></td></tr>` : ''}`;
    }).join('')}</tbody></table>`;
}
function ligarCobrar() {
  document.querySelectorAll('#t-cobrar tr.pess').forEach(tr => tr.onclick = () => {
    const k = window._gs[+tr.dataset.i].k; abertos.has(k) ? abertos.delete(k) : abertos.add(k); desenharCobrar();
  });
  document.querySelectorAll('#t-cobrar [data-copiar]').forEach(b => b.onclick = async e => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(mensagem(window._gs[+b.dataset.copiar])); toast('Mensagem copiada. Cole no WhatsApp ou e-mail.', 'ok'); }
    catch (er) { prompt('Copie a mensagem:', mensagem(window._gs[+b.dataset.copiar])); }
  });
  document.querySelectorAll('#t-cobrar [data-filtrar]').forEach(b => b.onclick = e => { e.stopPropagation(); $('f-quem').value = b.dataset.filtrar; desenhar(); $('t-acoes').scrollIntoView({ behavior: 'smooth' }); });
}
function desenharCobrar() {
  if (!$('t-cobrar')) return;
  $('t-cobrar').innerHTML = tabelaCobrar(filtradas(true)); ligarCobrar(); }
function opcoesQuem() {
  const atual = $('f-quem').value, m = new Map();
  acoes.forEach(a => a.pessoas.forEach(p => m.set(p.k, p.nome)));
  $('f-quem').innerHTML = `<option value="">${CFG.area === 'gestao' ? 'Todos os gestores' : 'Todas as pessoas'}</option>` + [...m].sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('');
  $('f-quem').value = atual;
}
function origemHTML(a) {
  const niat = a.niat ? `<a class="rel" href="niat.html?id=${a.niat.id}">${esc(a.niat.numero)}</a>` : '';
  const p5 = a.p5 ? `<a class="rel" href="cincoporques.html?id=${a.p5.id}">${esc(a.p5.numero)}</a>` : '';
  let h = '';
  if (CFG.area === 'gestao' || a.tipo === 'comite') h = `${a.link ? `<a class="rel" href="${a.link}">${esc(a.numero)}</a>` : `<b style="font-size:12px">${esc(a.numero)}</b>`}<br><span class="tipo-t">${esc(a.tipo === 'comite' ? 'Comitê de Segurança' : ORIGENS[a.area] + (a.area === 'investigacao' ? (a.tipo === '5pq' ? ' · 5 Porquês' : ' · NIAT') : a.norma ? ' · ' + a.norma : ''))}</span>`;
  else if (a.tipo === 'rep') h = `<a class="rel" href="${a.link}">${esc(a.numero)}</a><br><span class="tipo-t">Replicada</span>`;
  else if (a.tipo === 'insp') h = `<a class="rel" href="${a.link}">${esc(a.numero)}</a><br><span class="tipo-t">${esc(a.grupo === 'nr' ? a.norma : GRUPOS[a.grupo])}</span>`;
  else if (a.p5) h = `${p5}<br><span class="tipo-t" style="background:#fdeedb;color:#8a4b00">5 Porquês</span>${niat ? `<span class="sub">NIAT: ${niat}</span>` : ''}`;
  else h = `${niat}<br><span class="tipo-t">NIAT</span>${a.filhos && a.filhos.length ? `<span class="sub">5 Porquês: ${a.filhos.map(c => `<a class="rel" href="cincoporques.html?id=${c.id}">${esc(c.numero)}</a>`).join(', ')}</span>` : ''}`;
  return h + `<span class="sub">${esc(a.uns_nome.join(', '))}</span>`;
}
function tabelaAcoes(l) {
  const ordem = { atrasada: 0, andamento: 1, pendente: 2, concluida: 3, cancelada: 4 }, hoje = SST.hojeISO();
  l = [...l].sort((a, b) => ordem[a.sit] - ordem[b.sit] || (a.prazoISO || '9999').localeCompare(b.prazoISO || '9999'));
  $('lista-sub').textContent = `${l.length} ação(ões) no filtro. Atrasadas primeiro. O status pode ser mudado direto aqui.`;
  if (!l.length) return '<div class="vazio-p">Nenhuma ação com estes filtros.</div>';
  return `<table class="tabela"><thead><tr><th>Situação</th><th style="width:32%">Ação</th><th>Quem</th><th>Prazo</th><th>Origem</th>${admin ? `<th>${CFG.area === 'gestao' ? 'Quem acompanha' : 'Técnico'}</th>` : ''}<th>Concluída em</th></tr></thead><tbody>
    ${l.map(a => {
      const dias = a.sit === 'atrasada' && a.prazoISO ? Math.round((new Date(hoje) - new Date(a.prazoISO)) / 864e5) : 0;
      const k = chaveDe(a);
      return `<tr class="${mudadas.has(k) ? 'flash' : ''}">
        <td><span class="st"><i style="background:${css('--st-' + a.sit)}"></i>${STATUS_ACAO[a.sit].rotulo}</span><br>
          <select class="mudar-st" data-k="${esc(k)}" title="Mudar status">${SST.opcoesStatus(a.status)}</select></td>
        <td>${esc(a.oque)}${a.p5 && a.p5.causa ? `<span class="sub">Causa (5 Porquês): ${esc(a.p5.causa.slice(0, 140))}${a.p5.causa.length > 140 ? '…' : ''}</span>` : ''}${a.nc && a.nc !== a.oque ? `<span class="sub">Não conformidade: ${esc(a.nc)}</span>` : ''}${a.tipo === 'comite' && a.detalhe ? `<span class="sub">Motivo: ${esc(a.detalhe)}</span>` : ''}${CFG.extraLinha ? CFG.extraLinha(a) : ''}</td>
        <td>${a.pessoas.map(p => esc(p.nome)).join(' / ')}</td>
        <td class="${a.sit === 'atrasada' ? 'prazo-atr' : ''}">${a.prazoISO ? SST.dataBR(a.prazoISO) : esc(a.prazo || '—')}${dias ? `<span class="dias">${dias} dia(s) de atraso</span>` : ''}</td>
        <td>${origemHTML(a)}</td>
        ${admin ? `<td>${esc(a.tecnico_nome)}</td>` : ''}
        <td>${a.concluida_em ? SST.dataBR(a.concluida_em) : '—'}</td></tr>`;
    }).join('')}</tbody></table>`;
}

// ── Mudar status (relê o registro antes de gravar) ──────────────
async function mudarStatus(sel) {
  const a = acoes.find(x => chaveDe(x) === sel.dataset.k), novo = sel.value;
  if (!a) return;
  sel.disabled = true;
  try {
    if (CFG.area === 'gestao') {
      const { error } = await sb.rpc('mudar_acao_gestao', { p_tipo: a.tipo, p_rid: a.rid, p_chave: a.chave, p_status: novo });
      if (error) throw error;
    } else if (a.tipo === 'comite') {
      const { error } = a.minha ? await sb.rpc('mudar_acao_gestao', { p_tipo: 'comite', p_rid: a.rid, p_chave: a.chave, p_status: novo }) : await sb.from('acoes_comite').update({ status: novo }).eq('id', a.rid);
      if (error) throw error;
    } else if (a.tipo === 'rep') {
      const { error } = await sb.from('acoes_replicadas').update({ status: novo }).eq('id', a.rep);
      if (error) throw error;
    } else if (a.tipo === 'insp') {
      // só grava se ninguém mexeu na inspeção entre a leitura e a gravação; se mexeu, relê e tenta de novo
      for (let i = 0, ok = false; !ok; i++) {
        const { data, error } = await sb.from('inspecoes').select('itens,atualizado_em').eq('id', a.insp).single();
        if (error) throw error;
        const it = data.itens.find(x => x.acao && x.acao.id === a.chave);
        if (!it) throw new Error('Ação não encontrada. Recarregue a página.');
        it.acao.status = novo; SST.ajustarConclusao(it.acao);
        const { data: g, error: e2 } = await sb.from('inspecoes').update({ itens: data.itens }).eq('id', a.insp).eq('atualizado_em', data.atualizado_em).select('id');
        if (e2) throw e2;
        ok = g.length > 0;
        if (!ok && i === 2) throw new Error('A inspeção está sendo alterada por outra pessoa. Tente de novo.');
      }
    } else {
      await ACOES.mudarStatus(a.rid, a.chave, novo);
    }
    toast(`Ação marcada como "${STATUS_ACAO[novo].rotulo}".`, 'ok');
    await atualizar(false);
  } catch (e) { toast(traduzErro(e), 'erro', 6000); desenhar(); }
}

function baixarCSV(nome, cab, linhas) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const el = document.createElement('a');
  el.href = URL.createObjectURL(new Blob(['﻿' + [cab, ...linhas].map(l => l.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  el.download = `${nome}-${SST.hojeISO()}.csv`;
  el.click();
}
function exportarCSV() {
  const l = filtradas();
  if (CFG.area === 'insp') return baixarCSV(CFG.arquivo, ['Situação', 'Ação', 'Quem', 'Prazo', 'Dias de atraso', 'Concluída em', 'Não conformidade', 'Inspeção', 'Tipo', 'Norma ou instrumento', 'Data da inspeção', 'Unidade', 'Técnico responsável'],
    l.map(a => [STATUS_ACAO[a.sit].rotulo, a.oque, a.pessoas.map(p => p.nome).join(' / '), a.prazoISO ? SST.dataBR(a.prazoISO) : a.prazo, diasAtraso(a) || '', a.concluida_em ? SST.dataBR(a.concluida_em) : '', a.nc, a.numero, rotuloTipo(a), a.norma,
      SST.dataBR(a.ocorrISO), a.uns_nome.join(', '), a.tecnico_nome]));
  if (CFG.area === 'gestao') return baixarCSV(CFG.arquivo, ['Situação', 'Ação', 'Gestor', 'Prazo', 'Dias de atraso', 'Concluída em', 'Origem', 'Documento', 'Norma ou checklist', 'Não conformidade ou motivo', 'Unidade', 'Quem acompanha'],
    l.map(a => [STATUS_ACAO[a.sit].rotulo, a.oque, a.quem, a.prazoISO ? SST.dataBR(a.prazoISO) : a.prazo, diasAtraso(a) || '', a.concluida_em ? SST.dataBR(a.concluida_em) : '', ORIGENS[a.area], a.numero, a.norma || '', a.detalhe,
      a.uns.length ? a.uns_nome.join(', ') : '', a.tecnico_nome]));
  const cab = ['Situação', 'Ação', 'Origem', 'Tipo', 'NIAT', '5 Porquês', 'Causa (5 Porquês)', 'Quem', 'Prazo', 'Concluída em', 'Relatório/Inspeção', 'Unidade', 'Técnico responsável'];
  const linhas = l.map(a => [STATUS_ACAO[a.sit].rotulo, a.oque, a.origem, rotuloTipo(a), a.niat ? a.niat.numero : '', a.p5 ? a.p5.numero : '', a.p5 ? a.p5.causa : '', a.pessoas.map(p => p.nome).join(' / '), a.prazoISO ? SST.dataBR(a.prazoISO) : a.prazo,
    a.concluida_em ? SST.dataBR(a.concluida_em) : '', a.numero, a.uns_nome.join(', '), a.tecnico_nome]);
  baixarCSV(CFG.arquivo || 'painel-acoes', cab, linhas);
}

// ── Relatório A4 (PDF montado como documento) ─────────────────────
const CLS_TXT = { grave: 'Acidente grave', leve: 'Acidente leve', incidente_alto: 'Incidente de alto potencial', incidente_baixo: 'Incidente de baixo potencial', incidente: 'Incidente' };
const limpaPDF = t => String(t ?? '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/[•·]/g, '-').replace(/…/g, '...').replace(/[^\x00-\xFF]/g, '').replace(/\s+/g, ' ').trim();
function textoFiltrosPDF() {
  const p = [];
  [['f-quem', 'Pessoa'], ['f-unidade', 'Unidade'], ['f-tecnico', 'Técnico'], ['f-tipo', 'Origem'], ['f-sit', 'Situação'], ['f-ano', CFG.area === 'insp' ? 'Ano da inspeção' : 'Ano da ocorrência'], ['f-classif', 'Classificação'], ['f-grupo', 'Tipo de inspeção'], ['f-norma', 'Norma ou instrumento'], ['f-origem', 'Origem']].forEach(([id, r]) => { const el = $(id); if (el && el.value) p.push(`${r}: ${el.selectedOptions[0].text}`); });
  if ($('f-de').value || $('f-ate').value) p.push(`${$('f-base').selectedOptions[0].text}: ${$('f-de').value ? SST.dataBR($('f-de').value) : 'início'} a ${$('f-ate').value ? SST.dataBR($('f-ate').value) : 'hoje'}`);
  if ($('f-busca').value) p.push(`Pesquisa: "${$('f-busca').value}"`);
  return p.length ? p.join('  |  ') : 'Todas as ações (sem filtros)';
}
function imagemDataURL(src) {
  return new Promise(res => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); try { res({ url: c.toDataURL('image/png'), w: i.naturalWidth, h: i.naturalHeight }); } catch (e) { res(null); } }; i.onerror = () => res(null); i.src = src; });
}
async function gerarPDF() {
  const l = filtradas();
  const semAcoes = CFG.semAcoes ? CFG.semAcoes() : [];
  if (!l.length && !semAcoes.length) return toast('Nada para mostrar no filtro atual.', 'erro');
  let secao = 0;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const W = 210, M = 14, AZUL = [22, 58, 99], CINZA = [100, 106, 115];
  const RGB = { concluida: [12, 163, 12], andamento: [42, 120, 214], pendente: [237, 161, 0], atrasada: [208, 59, 59], cancelada: [154, 165, 177] };
  const logo = await imagemDataURL('img/logo-isafe.png');
  const agora = SST.dataHoraBR(new Date().toISOString());
  const T = limpaPDF;

  // Cabeçalho da primeira página
  if (logo) doc.addImage(logo.url, 'PNG', M, 10, 14 * logo.w / logo.h, 14);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...AZUL);
  doc.text(CFG.tituloPDF || 'Relatório de Acompanhamento das Ações', W - M, 15, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...CINZA);
  doc.text(T(`Segurança do Trabalho - ${perfil.empresa.nome}`), W - M, 20.5, { align: 'right' });
  doc.setDrawColor(...AZUL); doc.setLineWidth(0.8); doc.line(M, 27, W - M, 27);
  doc.setFontSize(8.5); doc.setTextColor(60);
  doc.text(T(`Emitido em ${agora} por ${perfil.nome}`), M, 32);
  const filtrosLinhas = doc.splitTextToSize(T('Filtros: ' + textoFiltrosPDF()), W - 2 * M);
  doc.text(filtrosLinhas, M, 36.5);
  let y = 36.5 + filtrosLinhas.length * 4 + 3;

  // Resumo em caixas
  const c = contar(l), hoje = SST.hojeISO();
  const vencendo = l.filter(em7).length;
  const caixas = [[c.total, 'Ações'], [c.abertas, 'Abertas'], [c.atrasada, 'Atrasadas'], [vencendo, 'Vencem em 7 dias'],
    [c.pct === null ? '-' : c.pct + '%', 'Concluídas'], [c.concluida ? Math.round(100 * c.noPrazo / c.concluida) + '%' : '-', 'Concluídas no prazo']];
  const bw = (W - 2 * M - 5 * 3) / 6;
  caixas.forEach(([v, r], i) => {
    const x = M + i * (bw + 3);
    doc.setDrawColor(215, 220, 226); doc.setLineWidth(0.3); doc.setFillColor(i === 2 && c.atrasada ? 253 : 247, i === 2 && c.atrasada ? 236 : 249, i === 2 && c.atrasada ? 236 : 251);
    doc.roundedRect(x, y, bw, 16, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...(i === 2 && c.atrasada ? RGB.atrasada : [26, 26, 26]));
    doc.text(String(v), x + bw / 2, y + 7.5, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...CINZA);
    doc.text(T(r), x + bw / 2, y + 12.5, { align: 'center' });
  });
  y += 22;

  // Origem das ações (linha de texto)
  const porOrig = {}; l.forEach(a => porOrig[rotuloTipo(a)] = (porOrig[rotuloTipo(a)] || 0) + 1);
  doc.setFontSize(8.5); doc.setTextColor(60);
  if (l.length) { doc.text(T('Origem das ações: ' + Object.entries(porOrig).map(([k, n]) => `${k}: ${n}`).join('  |  ')), M, y); y += 5; }
  if (CFG.resumoPDF) { const rs = doc.splitTextToSize(T(CFG.resumoPDF()), W - 2 * M); doc.text(rs, M, y); y += rs.length * 4; }
  y += 3;

  const titulo = (t, sub) => {
    if (y > 260) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(...AZUL); doc.text(T(t), M, y);
    if (sub) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...CINZA); doc.text(T(sub), M, y + 4.2); y += 4.2; }
    y += 3;
  };
  const estilo = { font: 'helvetica', fontSize: 8, cellPadding: 1.6, lineColor: [225, 229, 234], lineWidth: 0.2, textColor: [30, 30, 30], overflow: 'linebreak', valign: 'top' };
  const cabec = { fillColor: AZUL, textColor: 255, fontStyle: 'bold', fontSize: 7.8 };
  const sitTxt = a => STATUS_ACAO[a.sit].rotulo + (diasAtraso(a) ? `\n${diasAtraso(a)} dias` : '');
  const prazoTxt = a => a.prazoISO ? SST.dataBR(a.prazoISO) : (a.prazo || '-');
  const corSit = (data, l2) => { if (data.section === 'body' && data.column.dataKey === 'sit') { const a = l2[data.row.index]; data.cell.styles.textColor = RGB[a.sit]; data.cell.styles.fontStyle = 'bold'; } };

  // Gráficos da tela, dois por linha
  if (CFG.graficosPDF) {
    const gw = (W - 2 * M - 6) / 2, gh = 50;
    const imgs = [...document.querySelectorAll('.graf')].filter(s => !s.hidden).map(s => [s.querySelector('h3').textContent, graficos[s.querySelector('canvas').id]]).filter(x => x[1]);
    titulo(`${++secao}. Gráficos`);
    imgs.forEach(([t, g], i) => {
      if (i % 2 === 0 && y + gh + 8 > 282) { doc.addPage(); y = 20; }
      const x = M + (i % 2) * (gw + 6), cv = g.canvas;
      g.stop(); g.update('none');
      const f = Math.min((gw - 4) / cv.width, gh / cv.height), w = cv.width * f, h = cv.height * f;
      doc.setDrawColor(225, 229, 234); doc.setLineWidth(0.2); doc.roundedRect(x, y, gw, gh + 7, 1.5, 1.5, 'S');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...AZUL); doc.text(T(t), x + 2.5, y + 4.5);
      doc.addImage(g.toBase64Image(), 'PNG', x + (gw - w) / 2, y + 6 + (gh - h) / 2, w, h, undefined, 'FAST');
      if (i % 2 === 1 || i === imgs.length - 1) y += gh + 10;
    });
    y += 4;
  }

  // 1) Quem cobrar
  const gs = grupoPessoas(l).filter(x => x.c.abertas || x.k === '-');
  titulo(`${++secao}. Quem cobrar`, 'Pessoas com ações em aberto, da mais devedora para a mais em dia.');
  doc.autoTable({ startY: y, margin: { left: M, right: M }, styles: estilo, headStyles: cabec,
    columns: [{ header: 'Pessoa (quem faz)', dataKey: 'n' }, { header: 'Situação', dataKey: 's' }, { header: 'Atrasadas', dataKey: 'a' }, { header: 'Maior atraso', dataKey: 'm' },
      { header: 'Vencem em 7 dias', dataKey: 'v' }, { header: 'Abertas', dataKey: 'b' }, { header: 'Técnico que acompanha', dataKey: 't' }],
    body: gs.map(x => ({ n: T(x.nome), s: x.k === '-' ? 'Definir responsável' : x.c.atrasada ? 'Cobrar já' : x.vence ? 'Lembrar esta semana' : 'Em dia',
      a: x.c.atrasada, m: x.maior ? x.maior + ' dias' : '-', v: x.vence, b: x.c.abertas, t: T(x.tecs.join(', ')) })),
    columnStyles: { a: { halign: 'right', cellWidth: 17 }, m: { halign: 'right', cellWidth: 20 }, v: { halign: 'right', cellWidth: 20 }, b: { halign: 'right', cellWidth: 15 }, s: { cellWidth: 30 } },
    didParseCell: d => { if (d.section === 'body' && d.column.dataKey === 's') { d.cell.styles.fontStyle = 'bold'; d.cell.styles.textColor = { 'Cobrar já': RGB.atrasada, 'Lembrar esta semana': [160, 105, 0], 'Definir responsável': [67, 80, 107] }[d.cell.raw] || RGB.concluida; } }
  });
  y = doc.lastAutoTable.finalY + 9;

  // 2) Ações agrupadas pelo relatório de origem
  titulo(`${++secao}. Ações por ${CFG.area === 'gestao' ? 'gestor' : CFG.area === 'insp' ? 'inspeção de origem' : 'relatório de origem'}`, CFG.area === 'gestao' ? 'O que cada gestor tem para fazer e de onde a ação veio. Quem tem atraso aparece primeiro.' : CFG.area === 'insp' ? 'Cada bloco mostra de qual inspeção a ação veio. Blocos com atraso primeiro.' : CFG.area === 'inv' ? 'Cada bloco mostra de qual NIAT ou análise 5 Porquês a ação veio. Blocos com atraso primeiro.' : 'Cada bloco mostra de qual NIAT, análise 5 Porquês ou inspeção a ação veio. Blocos com atraso primeiro.');
  const grupos = {};
  l.forEach(a => { const k = CFG.area === 'gestao' ? a.gestor_id : a.niat ? a.niat.id : a.tipo === 'insp' ? 'i:' + a.rid : a.tipo === 'rep' ? a.rid : a.rid; (grupos[k] = grupos[k] || []).push(a); });
  const ordemSit = { atrasada: 0, andamento: 1, pendente: 2, concluida: 3, cancelada: 4 };
  const blocos = Object.values(grupos).map(g => ({ g: g.sort((a, b) => ordemSit[a.sit] - ordemSit[b.sit] || (a.prazoISO || '9999').localeCompare(b.prazoISO || '9999')), c: contar(g) }))
    .sort((a, b) => b.c.atrasada - a.c.atrasada || b.c.abertas - a.c.abertas || String(a.g[0].numero).localeCompare(String(b.g[0].numero)));
  blocos.forEach(({ g, c: cb }) => {
    const a0 = g[0], r = a0.niat;
    let cab, info = [];
    if (CFG.area === 'gestao') cab = a0.quem;
    else if (r) {
      const cp = (r.dados || {}).campos || {};
      cab = `${r.numero}  -  ${a0.uns_nome.join(', ')}`;
      info.push(`${CLS_TXT[r.classificacao] || 'Sem classificação'}  |  Ocorrência: ${r.data_ocorrencia ? SST.dataBR(r.data_ocorrencia) : '-'}  |  Técnico: ${a0.tecnico_nome}`);
      if (cp.w_oque) info.push('O que aconteceu: ' + cp.w_oque);
      const filhos = a0.filhos || [];
      if (filhos.length) filhos.forEach(f => { const cz = g.find(x => x.p5 && x.p5.numero === f.numero); info.push(`Análise 5 Porquês: ${f.numero}${cz && cz.p5.causa ? ' - causa raiz: ' + cz.p5.causa : ''}`); });
      else info.push('Análise 5 Porquês: não realizada');
    } else if (a0.tipo === 'insp') {
      cab = `${a0.numero}  -  ${a0.grupo === 'nr' ? 'Inspeção de ' : GRUPOS[a0.grupo] + ': '}${a0.norma}  -  ${a0.uns_nome.join(', ')}`;
      info.push(`Data da inspeção: ${a0.ocorrISO ? SST.dataBR(a0.ocorrISO) : '-'}  |  Técnico: ${a0.tecnico_nome}`);
    } else if (a0.tipo === 'rep') {
      cab = `Replicadas da ${a0.numero}`;
      info.push('Ações replicadas para técnicos de outras unidades.');
    } else if (a0.tipo === 'comite') {
      cab = `${a0.numero}  -  ${a0.uns_nome.join(', ')}`;
    } else {
      cab = `${a0.numero}  -  ${a0.uns_nome.join(', ')}`;
      info.push('Análise 5 Porquês sem NIAT ligada.');
    }
    info.push(`${cb.total} ação(ões): ${cb.abertas} aberta(s), ${cb.atrasada} atrasada(s), ${cb.concluida} concluída(s)`);
    const linhasInfo = info.flatMap(t => doc.splitTextToSize(T(t), W - 2 * M - 4));
    const alt = 6 + linhasInfo.length * 3.6 + 2;
    if (y + alt + 16 > 282) { doc.addPage(); y = 20; }
    doc.setFillColor(238, 242, 247); doc.rect(M, y, W - 2 * M, alt, 'F');
    doc.setFillColor(...(cb.atrasada ? RGB.atrasada : cb.abertas ? AZUL : RGB.concluida)); doc.rect(M, y, 1.2, alt, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...AZUL); doc.text(T(cab), M + 3.5, y + 4.6);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(55);
    doc.text(linhasInfo, M + 3.5, y + 8.6);
    y += alt;
    doc.autoTable({ startY: y, margin: { left: M, right: M }, styles: estilo, headStyles: { ...cabec, fillColor: [90, 104, 125] },
      columns: [{ header: 'Situação', dataKey: 'sit' }, { header: 'O que será feito', dataKey: 'o' }, { header: CFG.area === 'gestao' ? 'Origem' : CFG.area === 'insp' ? 'Não conformidade' : 'Definida em', dataKey: 'd' },
        { header: CFG.area === 'gestao' ? 'Unidade' : 'Quem', dataKey: 'q' }, { header: 'Prazo', dataKey: 'p' }, { header: 'Concluída', dataKey: 'c' }],
      body: g.map(a => ({ sit: sitTxt(a), o: T(a.oque), d: T(CFG.area === 'gestao' ? a.origem : a.tipo === 'comite' ? 'Comitê de Segurança' : a.tipo === 'insp' ? (CFG.area === 'insp' ? '' : 'Inspeção - NC: ') + a.nc : a.tipo === 'rep' ? `Replicada (${a.uns_nome.join(', ')})` : a.p5 ? a.p5.numero : 'NIAT (plano de ação)'),
        q: T(CFG.area === 'gestao' ? (a.uns.length ? a.uns_nome.join(', ') : '-') : a.pessoas.map(p => p.nome).join(' / ')), p: T(prazoTxt(a)), c: a.concluida_em ? SST.dataBR(a.concluida_em) : '-' })),
      columnStyles: { sit: { cellWidth: 20 }, o: { cellWidth: 'auto' }, d: { cellWidth: 33 }, q: { cellWidth: 27 }, p: { cellWidth: 18 }, c: { cellWidth: 17 } },
      didParseCell: d => corSit(d, g) });
    y = doc.lastAutoTable.finalY + 6;
  });

  if (semAcoes.length && CFG.semAcoesPDF) {
    titulo(`${++secao}. ${CFG.semAcoesPDF.titulo}`);
    doc.autoTable({ startY: y, margin: { left: M, right: M }, styles: estilo, headStyles: cabec, head: [CFG.semAcoesPDF.cab], body: semAcoes.map(x => CFG.semAcoesPDF.linha(x).map(T)) });
  } else if (semAcoes.length) {
    titulo(`${++secao}. Investigações sem ações cadastradas`);
    doc.autoTable({ startY: y, margin: { left: M, right: M }, styles: estilo, headStyles: cabec, head: [['Investigação', 'Unidade', 'Ocorrência', 'Classificação', 'Etapa', 'Técnico responsável']],
      body: semAcoes.map(r => [r.numero, r.unidade_nome || r.unidade, SST.dataBR(r.data_ocorrencia) || '-', CLS_TXT[r.classificacao] || '-', (SST.ETAPAS[r.situacao] || SST.ETAPAS.investigacao).rotulo, r.responsavel_nome || '-'].map(T)) });
  }

  // Rodapé em todas as páginas
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(210); doc.setLineWidth(0.2); doc.line(M, 287, W - M, 287);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...CINZA);
    doc.text(T(`iSafe  |  Emitido em ${agora}`), M, 291);
    doc.text(`Página ${i} de ${n}`, W - M, 291, { align: 'right' });
  }
  doc.save(`${CFG.arquivo || 'relatorio-acoes'}-${SST.hojeISO()}.pdf`);
  toast('Relatório gerado.', 'ok');
}

function desenhar() {
  const l = filtradas(true);
  desenharKpis(l);
  desenharGraficos(l);
  desenharCobrar();
  desenharLista();
}
let guardarFiltros = () => {};
function desenharLista() {
  guardarFiltros();
  if (CFG.aposDesenhar) CFG.aposDesenhar();
  $('t-acoes').innerHTML = tabelaAcoes(filtradas());
  document.querySelectorAll('select.mudar-st').forEach(s => s.onchange = () => mudarStatus(s));
}

// ── Atualização automática (Supabase Realtime) ──────────────────
let espera = null, ultimaFoto = {};
function foto() { return Object.fromEntries(acoes.map(a => [chaveDe(a), a.status + '|' + a.prazo])); }
async function atualizar(avisar) {
  const antes = foto();
  try { await carregar(); } catch (e) { return; }
  const depois = foto();
  mudadas = new Set(Object.keys(depois).filter(k => antes[k] !== depois[k]));
  opcoesQuem();
  desenhar();
  marcarVivo(true);
  if (avisar && mudadas.size) toast(`${mudadas.size} ação(ões) atualizada(s) agora.`, 'ok');
  setTimeout(() => { mudadas.clear(); }, 2500);
}
function agendar() { clearTimeout(espera); espera = setTimeout(() => atualizar(true), 700); }
function marcarVivo(on) {
  const el = $('ao-vivo');
  el.classList.toggle('on', on);
  el.querySelector('span').textContent = on ? `Ao vivo · atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : 'Reconectando…';
}
function ouvir() {
  const canal = sb.channel('painel-acoes');
  [...(CFG.area === 'insp' ? [] : ['relatorios', 'acoes_replicadas']), ...(!CFG.area || CFG.area === 'gestao' ? ['acoes_comite'] : []), ...(CFG.area === 'inv' ? [] : ['inspecoes'])].forEach(t =>
    canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, agendar));
  canal.subscribe(st => marcarVivo(st === 'SUBSCRIBED'));
  // Segurança: se a conexão cair, relê ao voltar para a aba e a cada 2 minutos
  document.addEventListener('visibilitychange', () => { if (!document.hidden) agendar(); });
  setInterval(() => { if (!document.hidden) atualizar(true); }, 120000);
}

async function iniciarPainel(cfg) {
  CFG = cfg || {};
  try { perfil = await SST.exigirLogin(); } catch (e) { return; }
  admin = perfil.papel === 'admin';
  await SST.barra(perfil, CFG.menu);
  if (!admin) {
    $('lb-tecnico').hidden = true; if ($('bl-tec')) $('bl-tec').hidden = true; if ($('bl-gestor')) $('bl-gestor').hidden = true;
    $('sub').textContent = CFG.subTecnico || 'As suas ações com filtros e gráficos. O painel se atualiza sozinho quando um status muda.';
  }
  try { unidades = await SST.unidades(); await carregar(); } catch (e) { return toast(traduzErro(e), 'erro', 6000); }

  unidades.forEach(u => $('f-unidade').insertAdjacentHTML('beforeend', `<option value="${esc(u.sigla)}">${esc(u.nome)}</option>`));
  const tecs = {}; acoes.forEach(a => tecs[a.tecnico] = a.tecnico_nome);
  $('f-tecnico').innerHTML += Object.entries(tecs).sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
  if ($('f-ano')) [...new Set(Object.values(RELS).map(r => r.ano))].filter(Boolean).sort((a, b) => b - a).forEach(a => $('f-ano').insertAdjacentHTML('beforeend', `<option>${a}</option>`));
  if ($('f-norma')) {
    const ns = g => [...new Set(Object.values(RELS).filter(r => r.grupo === g).map(r => r.norma))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })).map(n => `<option>${esc(n)}</option>`).join('');
    ['nr', 'incendio'].forEach(g => { const o = ns(g); if (o) $('f-norma').insertAdjacentHTML('beforeend', `<optgroup label="${g === 'nr' ? 'Normas' : 'Combate a incêndio'}">${o}</optgroup>`); });
  }
  opcoesQuem();
  // filtros que chegam pelo link (?unidade=…&sit=atrasada)
  guardarFiltros = SST.filtrosNaURL(Object.fromEntries(FILTROS.concat('f-base', 'f-de', 'f-ate', 'f-busca').map(id => [id.slice(2), id])), { base: 'prazo' });

  FILTROS.concat('f-base').filter($).forEach(id => $(id).addEventListener('change', desenhar));
  ['f-de', 'f-ate'].forEach(id => $(id).addEventListener('change', () => { marcarPeriodo(null); desenhar(); }));
  $('f-busca').addEventListener('input', desenharLista);
  document.querySelectorAll('#periodos button').forEach(b => b.onclick = () => periodo(b.dataset.p));
  $('b-limpar').onclick = () => { FILTROS.concat('f-de', 'f-ate', 'f-busca').filter($).forEach(id => $(id).value = ''); $('f-base').value = 'prazo'; marcarPeriodo(''); desenhar(); };
  $('b-csv').onclick = CFG.csv || exportarCSV;
  $('b-pdf').onclick = gerarPDF;
  marcarPeriodo(val('f-de') || val('f-ate') ? null : '');
  desenhar();
  ouvir();
}
