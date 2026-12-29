/* =====================================================================
   Painel de Ações: visão rápida de quem está devendo, o quê e em que etapa.
   Três blocos (5 Porquês, NIAT e Gestão de Segurança), sem lista de ações: todo gráfico
   leva ao documento ou ao Relatório geral já filtrado.
   Usa a carga, a junção de nomes e as contagens de js/painel-acoes.js, por isso os totais
   são os mesmos do Relatório geral de cada área.
   ===================================================================== */
const DEVE = ['atrasada', 'andamento', 'pendente'];   // o que ainda falta fazer, do mais urgente ao menos
const COR_ETAPA = { investigacao: '#2a78d6', aguardando: '#eda100', acoes: '#6B3FA0', concluido: '#0ca30c' };
const MAX = 8;
let inv = [], ges = [], docs = [], temGestao = false, relogio = null;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const comFiltro = p => { const q = new URLSearchParams(p); ['unidade', 'tecnico'].forEach(k => { if (val('f-' + k)) q.set(k, val('f-' + k)); }); return q.toString(); };

// tipos de ação que cada bloco soma e o relatório em que elas estão por inteiro
const BLOCOS = {
  '5pq': { tipos: ['5pq'], titulo: 'Investigação: 5 Porquês', sub: 'Ações definidas nas análises 5 Porquês.', doc: '5pq', icone: 'list-tree',
    rel: p => 'relatorio-geral.html?' + comFiltro({ tipo: '5pq', ...p }) },
  niat: { tipos: ['niat', 'rep'], titulo: 'Investigação: NIAT', sub: 'Ações do plano da NIAT e as replicadas para outros técnicos.', doc: 'niat', icone: 'file-text',
    rel: p => 'relatorio-geral.html?' + comFiltro({ tipo: 'niat,rep', ...p }) },
  gestao: { titulo: 'Gestão de Segurança', sub: 'O que está com os gestores, vindo de investigação, prevenção ou Comitê.', icone: 'users',
    rel: p => 'relatorio-gestao.html?' + comFiltro(p) }
};

async function carregarTudo() {
  CFG = { area: 'inv' }; await carregar();
  const i = acoes, d = Object.values(RELS).filter(r => r.situacao !== 'cancelado' && (admin || r.responsavel === perfil.id));
  let g = [];
  if (temGestao) { CFG = { area: 'gestao' }; await carregar(); g = acoes; }
  inv = i; docs = d; ges = g;
}
const passa = a => (!val('f-unidade') || a.uns.includes(val('f-unidade'))) && (!val('f-tecnico') || a.tecnico === val('f-tecnico'));
const acoesDe = b => (b === 'gestao' ? ges : inv.filter(a => BLOCOS[b].tipos.includes(a.tipo))).filter(passa);

// ── Montagem dos blocos ───────────────────────────────────────────
function montar() {
  $('blocos').innerHTML = Object.keys(BLOCOS).filter(b => b !== 'gestao' || temGestao).map(b => { const B = BLOCOS[b];
    const g = (id, t, s) => `<div class="pv-g"><h3>${t}</h3><p class="sub">${s}</p><div class="pv-area" id="ar-${b}-${id}"><canvas id="${b}-${id}" role="img"></canvas></div><div class="pv-pe" id="pe-${b}-${id}"></div></div>`;
    return `<section class="sst-card pv" id="b-${b}" aria-labelledby="t-${b}">
      <div class="pv-cab"><span class="pv-ic">${SST.ic(B.icone, 20)}</span><div class="pv-tit"><h2 id="t-${b}">${B.titulo}</h2><p>${B.sub}</p></div>
        <a class="btn" id="abre-${b}">${SST.ic('file-text', 15)}<span>Abrir relatório geral</span></a></div>
      <div class="pv-res" id="res-${b}"></div>
      <div class="pv-grade">${g('quem', 'Quem está devendo', TOQUE ? 'Ações em aberto por pessoa. Toque uma vez para o resumo e outra para abrir.' : 'Ações em aberto por pessoa. Clique na barra para abrir as dela.')}
        ${g('oque', 'O que está devendo', TOQUE ? 'Ações em aberto por documento. Toque uma vez para ler as ações e outra para abrir.' : 'Ações em aberto por documento. Passe o mouse para ler as ações; clique para abrir.')}
        ${g('etapa', b === 'gestao' ? 'De onde veio e em que etapa' : 'Em que etapa', b === 'gestao' ? 'Situação das ações de cada origem.' : b === 'niat' ? 'Etapa de cada NIAT.' : 'Etapa de cada análise 5 Porquês.')}</div></section>`; }).join('');
}

// ── Desenho ───────────────────────────────────────────────────────
function resumo(b, l) {
  const c = contar(l), rel = BLOCOS[b].rel;
  const st = [['atrasada', 'Atrasadas'], ['andamento', 'Em andamento'], ['pendente', 'Pendentes'], ['concluida', 'Concluídas']];
  $('abre-' + b).href = rel({});
  $('res-' + b).innerHTML = `<div class="pv-num"><a href="${esc(rel({ sit: 'abertas' }))}"><b>${c.abertas}</b> em aberto</a><span>de ${plural(c.validas, 'ação', 'ações')}${c.cancelada ? ` · ${plural(c.cancelada, 'cancelada', 'canceladas')} à parte` : ''}</span></div>
    <div class="pv-sit"><div class="pv-barra" aria-hidden="true">${c.validas ? st.map(([k]) => c[k] ? `<span style="width:${100 * c[k] / c.validas}%;background:${css('--st-' + k)}"></span>` : '').join('') : ''}</div>
      <div class="pv-leg">${st.map(([k, r]) => `<a href="${esc(rel({ sit: k }))}" class="${k === 'atrasada' && c[k] ? 'ruim' : ''}"><i style="background:${css('--st-' + k)}"></i>${r} <b>${c[k]}</b></a>`).join('')}</div></div>`;
}
// No celular não há mouse: o primeiro toque mostra o resumo e o segundo abre
const TOQUE = matchMedia('(hover: none)').matches;
let tocado = null;
const corta = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;
// Barras deitadas: linhas = [{ rot, l, href(sit) }]; dica = texto extra ao passar o mouse
function barras(id, linhas, sits, vazio, dica) {
  const ar = $('ar-' + id), cv = $(id);
  ar.classList.toggle('vazio', !linhas.length); ar.dataset.vazio = vazio;
  if (!linhas.length) { if (graficos[id]) { graficos[id].destroy(); delete graficos[id]; } ar.style.height = ''; cv.setAttribute('aria-label', vazio); return; }
  ar.style.height = (linhas.length * 34 + 66) + 'px';
  cv.setAttribute('aria-label', linhas.map(x => `${x.rot}: ${x.l.length}`).join('; '));
  const n = (x, k) => x.l.filter(a => a.sit === k).length;
  grafico(id, { type: 'bar',
    data: { labels: linhas.map(x => x.rot), datasets: sits.map(k => ({ label: STATUS_ACAO[k].rotulo, data: linhas.map(x => n(x, k)), backgroundColor: css('--st-' + k), borderColor: css('--surface-1'), borderWidth: 2, borderRadius: 4, borderSkipped: false, barThickness: 20 })) },
    options: {} });
  // o gráfico é reaproveitado ao filtrar: as opções precisam apontar para as linhas atuais
  graficos[id].options = { indexAxis: 'y', maintainAspectRatio: false, animation: { duration: 300 },
    onClick: (e, el) => { if (!el.length) return;
      const alvo = id + el[0].index; if (TOQUE && tocado !== alvo) { tocado = alvo; return; }
      location.href = linhas[el[0].index].href(sits[el[0].datasetIndex]); },
    onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : 'default'; },
    plugins: { legend: legenda, tooltip: { ...tooltip, mode: 'index', filter: x => x.parsed.x > 0, callbacks: { title: it => it.length ? linhas[it[0].dataIndex].nome || linhas[it[0].dataIndex].rot : '', footer: it => it.length ? dica(linhas[it[0].dataIndex]) : '' }, footerFont: { weight: 'normal' } } },
    scales: { x: { ...eixo(''), stacked: true }, y: { stacked: true, grid: { display: false }, border: { display: false },
      ticks: { autoSkip: false, callback(v) { return corta(this.getLabelForValue(v), this.chart.width < 340 ? 17 : 22); } } } } };
  graficos[id].update();
}
const quebra = (t, n = 46) => t.split(/\s+/).reduce((o, p) => { if ((o[o.length - 1] + ' ' + p).length > n) o.push(p); else o[o.length - 1] = (o[o.length - 1] + ' ' + p).trim(); return o; }, ['']);
const urgente = (a, b) => b.l.filter(x => x.sit === 'atrasada').length - a.l.filter(x => x.sit === 'atrasada').length || b.l.length - a.l.length || a.rot.localeCompare(b.rot);
const mais = (id, n, um, varios, href) => { $('pe-' + id).innerHTML = n > 0 ? `<a href="${esc(href)}">e mais ${plural(n, um, varios)} no relatório geral</a>` : ''; };

function desenharBloco(b) {
  const B = BLOCOS[b], l = acoesDe(b), ab = l.filter(a => ABERTAS.includes(a.sit));
  resumo(b, l);
  // Quem
  const gp = {}; ab.forEach(a => a.pessoas.forEach(p => (gp[p.k] = gp[p.k] || { rot: p.nome, l: [], href: sit => B.rel({ quem: p.k, sit }) }).l.push(a)));
  const pes = Object.values(gp).sort(urgente);
  barras(b + '-quem', pes.slice(0, MAX), DEVE, 'Ninguém está devendo.', x => { const m = Math.max(0, ...x.l.map(diasAtraso)); return `${plural(x.l.length, 'ação em aberto', 'ações em aberto')}${m ? `\nMaior atraso: ${plural(m, 'dia', 'dias')}` : ''}`; });
  mais(b + '-quem', pes.length - MAX, 'pessoa', 'pessoas', B.rel({ sit: 'abertas' }));
  // O quê
  const gd = {}; ab.forEach(a => { const solta = a.tipo === 'comite', k = solta ? 'comite' : a.rid;
    (gd[k] = gd[k] || { rot: solta ? 'Ações do Comitê' : a.tipo === 'rep' ? (RELS_INV[a.rid] || a).numero : a.numero, nome: solta ? 'Criadas pelo Comitê de Segurança' : `${a.numero} · ${a.uns_nome.join(', ')}`, l: [],
      href: () => solta || !a.link ? B.rel({ origem: a.area, sit: 'abertas' }) : a.link }).l.push(a); });
  const ds = Object.values(gd).sort(urgente);
  barras(b + '-oque', ds.slice(0, MAX), DEVE, 'Nenhuma ação em aberto.', x => x.l.slice(0, 4).flatMap(a => quebra('• ' + a.oque.trim())).concat(x.l.length > 4 ? [`e mais ${x.l.length - 4}`] : []).join('\n'));
  mais(b + '-oque', ds.length - MAX, 'documento', 'documentos', B.rel({ sit: 'abertas' }));
  // Em que etapa
  if (b === 'gestao') {
    const o = Object.keys(ORIGENS).map(k => ({ rot: ORIGENS[k], l: l.filter(a => a.area === k && a.sit !== 'cancelada'), href: sit => B.rel({ origem: k, sit }) })).filter(x => x.l.length);
    barras('gestao-etapa', o, [...DEVE, 'concluida'], 'Nenhuma ação com gestor.', x => plural(x.l.length, 'ação', 'ações'));
    const n = l.filter(a => a.area === 'investigacao').length;
    $('pe-gestao-etapa').textContent = n ? `${n === 1 ? 'A ação de investigação também aparece' : `As ${n} ações de investigação também aparecem`} nos blocos acima. No total do topo, cada ação conta uma vez.` : '';
  } else etapas(b);
}
function etapas(b) {
  const id = b + '-etapa', tipo = BLOCOS[b].doc, u = val('f-unidade'), t = val('f-tecnico');
  const l = docs.filter(r => r.tipo === tipo && (!u || r.unidade === u) && (!t || r.responsavel === t));
  const ks = Object.keys(COR_ETAPA).map(k => ({ k, n: l.filter(r => (SST.ETAPAS[r.situacao] ? r.situacao : 'investigacao') === k).length })).filter(x => x.n || (x.k !== 'acoes' || tipo === 'niat'));
  const ar = $('ar-' + id), cv = $(id); ar.style.height = (ks.length * 40 + 40) + 'px';
  cv.setAttribute('aria-label', ks.map(x => `${SST.ETAPAS[x.k].curto}: ${x.n}`).join('; '));
  grafico(id, { type: 'bar', data: { labels: ks.map(x => `${SST.ETAPAS[x.k].curto} (${x.n})`), datasets: [{ label: tipo === 'niat' ? 'NIATs' : 'Análises', data: ks.map(x => x.n), backgroundColor: ks.map(x => COR_ETAPA[x.k]), borderRadius: 4, barThickness: 22 }] }, options: {} });
  graficos[id].options = { indexAxis: 'y', maintainAspectRatio: false, animation: { duration: 300 }, plugins: { legend: { display: false }, tooltip },
    onClick: (e, el) => { if (el.length) { const q = new URLSearchParams({ tipo, situacao: ks[el[0].index].k }); if (u) q.set('unidade', u); if (t) q.set('responsavel', t); location.href = 'relatorios.html?' + q; } },
    onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : 'default'; },
    scales: { x: eixo(''), y: { grid: { display: false }, border: { display: false } } } };
  graficos[id].update();
  // relatório encerrado com ação aberta: a etapa diz uma coisa e as ações, outra
  const ab = new Set(inv.filter(a => ABERTAS.includes(a.sit) && BLOCOS[b].tipos[0] === a.tipo).map(a => a.rid)), n = l.filter(r => r.situacao === 'concluido' && ab.has(r.id)).length;
  $('pe-' + id).innerHTML = `${plural(l.length, tipo === 'niat' ? 'NIAT' : 'análise', tipo === 'niat' ? 'NIATs' : 'análises')}${n ? `. <b class="prazo-atr">${plural(n, 'já concluída ainda tem', 'já concluídas ainda têm')} ação em aberto.</b>` : ''}`;
}
let RELS_INV = {};
function desenharPainel() {
  RELS_INV = Object.fromEntries(docs.map(r => [r.id, r]));
  // cada ação conta uma vez: a de investigação que está com gestor já foi contada na investigação
  const u = [...inv.filter(passa), ...ges.filter(a => passa(a) && a.area !== 'investigacao')], c = contar(u), v7 = u.filter(em7).length;
  const k = (v, r, s, cls = '') => `<div class="sst-card kpi ${cls}"><div class="v">${v}</div><div class="r">${r}</div><div class="s">${s}</div></div>`;
  $('kpis').innerHTML = k(c.abertas, 'Ações em aberto', `de ${plural(c.validas, 'ação', 'ações')}`) +
    k(c.atrasada, SST.ic('triangle-alert', 13) + ' Atrasadas', 'prazo vencido', c.atrasada ? 'alerta-kpi' : '') +
    k(v7, 'Vencem em 7 dias', 'pendentes ou em andamento') +
    k(c.pct === null ? '—' : c.pct + '%', 'Concluídas', `<div class="medidor" style="margin:4px 0 4px"><span style="width:${c.pct || 0}%"></span></div>${c.concluida} de ${c.validas}`);
  Object.keys(BLOCOS).filter(b => b !== 'gestao' || temGestao).forEach(desenharBloco);
}

// ── Início e atualização automática ───────────────────────────────
async function reler() { try { await carregarTudo(); desenharPainel(); marcarVivo(true); } catch (e) { marcarVivo(false); } }
const marcarReler = () => { clearTimeout(relogio); relogio = setTimeout(reler, 700); };
(async function () {
  try { perfil = await SST.exigirLogin(); } catch (e) { return; }
  admin = perfil.papel === 'admin'; temGestao = admin || perfil.comite || perfil.gestor;
  await SST.barra(perfil, 'painelacoes');
  if (!admin) { $('lb-tecnico').hidden = true; $('sub').textContent = 'As suas ações: quem está devendo, o quê e em que etapa.'; }
  montar();
  try { unidades = await SST.unidades(); await carregarTudo(); } catch (e) { return toast(traduzErro(e), 'erro', 6000); }
  $('f-unidade').insertAdjacentHTML('beforeend', unidades.map(u => `<option value="${esc(u.sigla)}">${esc(u.nome)}</option>`).join(''));
  const tecs = {}; inv.concat(ges).forEach(a => { if (a.tecnico) tecs[a.tecnico] = a.tecnico_nome; }); docs.forEach(r => { tecs[r.responsavel] = tecs[r.responsavel] || r.responsavel_nome; });
  $('f-tecnico').insertAdjacentHTML('beforeend', Object.entries(tecs).sort((a, b) => String(a[1]).localeCompare(b[1])).map(([i, n]) => `<option value="${esc(i)}">${esc(n)}</option>`).join(''));
  ['unidade', 'tecnico'].forEach(k => { if (SST.param(k)) $('f-' + k).value = SST.param(k); $('f-' + k).onchange = () => {
    // o filtro fica no endereço: voltar do relatório traz o painel como estava
    history.replaceState(null, '', 'acoes-painel.html' + (comFiltro({}) ? '?' + comFiltro({}) : '')); desenharPainel(); }; });
  $('b-limpar').onclick = () => { $('f-unidade').value = ''; $('f-tecnico').value = ''; history.replaceState(null, '', 'acoes-painel.html'); desenharPainel(); };
  desenharPainel();
  const canal = sb.channel('painel-visual');
  ['relatorios', 'acoes_replicadas', ...(temGestao ? ['inspecoes', 'acoes_comite'] : [])].forEach(t => canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, marcarReler));
  canal.subscribe(s => marcarVivo(s === 'SUBSCRIBED'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) marcarReler(); });
  setInterval(() => { if (!document.hidden) reler(); }, 120000);
})();
