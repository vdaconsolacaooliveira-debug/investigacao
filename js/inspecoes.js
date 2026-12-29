/* =====================================================================
   Inspeções de Prevenção: o que é comum entre Inspeções de NR (inspecoes.html)
   e Instrumentos de combate a incêndio (extintores.html).
   Também usado pelo Comitê de Segurança (comite.html).
   Grupo do checklist e da inspeção: 'nr', 'incendio' ou 'comite'.
   ===================================================================== */
window.INSP = (function () {
  const { esc, sb } = SST;
  const ABERTAS = ['pendente', 'andamento', 'atrasada'];

  async function carregar() {
    const r = await Promise.all([
      sb.from('inspecoes').select('*').order('data', { ascending: false }).order('criado_em', { ascending: false }),
      sb.from('checklist_modelos').select('*').eq('ativo', true).order('ordem'),
      SST.todasLinhas(() => sb.from('checklist_itens').select('*').eq('ativo', true).order('ordem')),
      sb.from('unidades').select('*').eq('ativa', true).order('ordem')
    ]);
    const err = r.find(x => x.error); if (err) throw err.error;
    const [insps, modelos, itens, unidades] = r.map(x => x.data);
    return { insps, modelos, itens, unidades };
  }
  function acoes(insps) {
    return insps.flatMap(i => i.itens.filter(x => x.res === 'NC' && x.acao && (x.acao.oque || x.acao.gestor_id)).map(x => {
      const a = { ...x.acao, insp: i, item: x };
      a.sit = SST.situacaoAcao({ status: a.status, quando: a.prazo });
      return a;
    }));
  }
  const kpi = (v, r, s, cls = '') => `<div class="sst-card kpi-m ${cls}"><div class="v">${v}</div><div class="r">${r}</div><div class="s">${s}</div></div>`;
  function kpis(insps, rotulo = 'Inspeções no mês') {
    const mes = SST.hojeISO().slice(0, 7), acs = acoes(insps), atr = acs.filter(a => a.sit === 'atrasada').length;
    const tot = insps.map(i => CHECK.contar(i.itens)), c = tot.reduce((a, x) => a + x.c, 0), nc = tot.reduce((a, x) => a + x.ncConf, 0);
    return kpi(insps.filter(i => i.data.startsWith(mes)).length, rotulo, `${insps.length} no total`) +
      kpi(c + nc ? Math.round(100 * c / (c + nc)) + '%' : '—', 'Conformidade geral', `${c} conformes · ${nc} não conformes`) +
      kpi(acs.filter(a => ABERTAS.includes(a.sit)).length, 'Ações abertas', `${acs.filter(a => a.sit === 'concluida').length} concluídas`) +
      kpi(atr, 'Ações atrasadas', 'prazo vencido', atr ? 'alerta-kpi' : 'ok-kpi');
  }
  function resultado(c) {
    if (c.pct === null) return c.resp ? `<b>${c.resp}/${c.total}</b> respondidos${c.nc ? `<span class="sub">${c.nc} NC</span>` : ''}` : '<span class="sub">não iniciada</span>';
    return `<b>${c.pct}%</b> conforme<span class="sub">${c.c} C · ${c.nc} NC${c.el ? ` · ${c.el} destaque(s)` : ''}</span>`;
  }
  // Lista de inspeções; clicar na linha abre
  function tabela(el, l, unNome, vazio, coluna = 'Inspeção') {
    const nomeDe = i => i.grupo !== 'nr' ? esc(i.titulo) : `<b>${esc(i.nr)}</b> — ${esc(i.titulo)}`;
    el.innerHTML = l.length ? `<table class="tabela"><thead><tr><th>Nº</th><th>${coluna}</th><th>Unidade / local</th><th>Data</th><th>Resultado</th><th>Ações</th><th>Situação</th></tr></thead><tbody>
      ${l.map(i => { const c = CHECK.contar(i.itens), ai = acoes([i]), ab = ai.filter(a => ABERTAS.includes(a.sit)).length; return `<tr data-i="${i.id}">
        <td class="num">${esc(i.numero)}</td><td>${nomeDe(i)}</td><td>${esc(unNome(i.unidade))}<span class="sub">${esc(i.local || '')}</span></td><td>${SST.dataBR(i.data)}</td>
        <td>${resultado(c)}</td>
        <td>${ai.length ? `${ab} aberta(s)${ai.some(a => a.sit === 'atrasada') ? ' <span class="marca-st ruim">atrasada</span>' : ''}<span class="sub">${ai.length} no total</span>` : '—'}</td>
        <td>${i.situacao === 'finalizada' ? '<span class="marca-st ok">finalizada</span>' : `<span class="marca-st aviso">em andamento</span><span class="sub">${c.resp}/${c.total} itens</span>`}</td></tr>`; }).join('')}</tbody></table>`
      : `<div class="vazio-p">${vazio}</div>`;
    el.querySelectorAll('tr[data-i]').forEach(tr => tr.onclick = () => location.href = 'inspecao.html?id=' + tr.dataset.i);
  }
  const buscar = (i, termos) => termos.every(t => MOD.norm([i.numero, i.nr, i.titulo, i.local].join(' ')).includes(t));

  // Cartão de escolha: uma norma ou um instrumento, com a última inspeção
  function cartao({ chave, selo, icone, titulo, detalhe, insps, extra = '', rotulo = 'Inspecionar', ultimo = 'Última inspeção', vazio = 'Ainda não inspecionado' }) {
    const u = insps[0], c = u && CHECK.contar(u.itens), ab = acoes(insps).filter(a => ABERTAS.includes(a.sit)).length;
    return `<div class="sst-card cart-insp"><button type="button" data-inspecionar="${esc(chave)}">
        <span class="cart-ic">${SST.ic(icone, 22)}</span>
        <span class="cart-t">${selo ? `<em>${esc(selo)}</em>` : ''}<b>${esc(titulo)}</b><small>${detalhe}</small>
        <small>${u ? `${ultimo}: ${SST.dataBR(u.data)}${c.pct === null ? '' : ` · ${c.pct}% conforme`}${ab ? ` · ${ab} ação(ões) aberta(s)` : ''}` : vazio}</small></span>
        <span class="cart-ir">${rotulo} ${SST.ic('chevron-right', 14)}</span></button>${extra}</div>`;
  }

  // Abre a inspeção com uma cópia dos itens do checklist escolhido
  async function nova({ exemplo = 'Fábrica de ração — moega', titulo, modelos, itens, unidades, valores = {} }) {
    const qtd = m => itens.filter(i => i.modelo_id === m.id).length;
    const varios = modelos.length > 1;
    const v = await MOD.janela({ titulo, botao: 'Começar',
      valores: { data: SST.hojeISO(), unidade: unidades.length === 1 ? unidades[0].sigla : '', ...valores },
      campos: [
        ...(varios ? [{ k: 'modelo', rot: 'Checklist', tipo: 'select', ob: true, inteiro: true, op: [['', 'Escolha…'], ...modelos.map(m => [m.id, `${m.titulo} (${qtd(m)} itens)`])] }] : []),
        { k: 'unidade', rot: 'Unidade', tipo: 'select', ob: true, op: [['', 'Escolha…'], ...unidades.map(u => [u.sigla, u.nome])] },
        { k: 'data', rot: 'Data', tipo: 'date', ob: true },
        { k: 'local', rot: 'Local / área inspecionada', inteiro: true, attrs: `placeholder="Ex.: ${esc(exemplo)}" maxlength="200"` }
      ],
      html: varios ? '' : `<p style="margin:10px 0 0;font-size:12.5px;color:var(--cinza)">Checklist com ${qtd(modelos[0])} itens.</p>` });
    if (!v) return;
    const m = varios ? modelos.find(x => x.id === v.modelo) : modelos[0];
    const lista = itens.filter(i => i.modelo_id === m.id).map(CHECK.doModelo);
    if (!lista.length) return SST.toast('Este checklist não tem itens. Cadastre em Configurações.', 'erro');
    const { data, error } = await sb.from('inspecoes').insert({ unidade: v.unidade, modelo_id: m.id, nr: m.nr, titulo: m.titulo, grupo: m.grupo, data: v.data, local: v.local, itens: lista }).select('id').single();
    if (error) return SST.toast(SST.traduzErro(error), 'erro');
    location.href = 'inspecao.html?id=' + data.id;
  }
  return { ABERTAS, carregar, acoes, kpi, kpis, tabela, buscar, cartao, nova };
})();
