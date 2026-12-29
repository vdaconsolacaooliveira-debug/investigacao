/* =====================================================================
   Ações das investigações: regra única, usada por todas as telas.

   Cada ação mora em UM lugar e conta UMA vez:
   - criada direto na NIAT  → relatorios.dados.acoes, na NIAT
   - criada no 5 Porquês    → linha da cadeia (dados.cadeias), no 5 Porquês
   A NIAT mostra e edita as ações do 5 Porquês dela, mas grava lá, na linha.
   dados.acoes_ligadas (na NIAT) guarda o texto antigo das ações que tinham sido
   digitadas nos dois lugares e foram ligadas; não conta e não aparece.
   ===================================================================== */
window.ACOES = (function () {
  // Referência a outra ação ("Item cadeia 1", "Idem ação acima") não é ação
  const REFERENCIA = /^(item (cadeia|linha)\s*\d+|idem\b.*|-+)\.?$/i;
  const limpo = t => String(t || '').replace(/\s+/g, ' ').trim();

  // "1. a  2. b" → ['a', 'b']; sem numeração → [texto]
  function numerados(t) {
    const txt = String(t || '').trim();
    if (!txt) return [];
    if (/^\d{1,2}[-.]\d{1,2}[-.]\d{2,4}$/.test(txt)) return [txt];   // data, não numeração
    const partes = txt.split(/(?:^|\n|\s{3,})\s*(?=\d+\s*[.)\-;]\s*\S)/)
      .map(x => limpo(x.replace(/^\s*\d+\s*[.)\-;]\s*/, ''))).filter(Boolean);
    return partes.length ? partes : [limpo(txt)];
  }
  const semTraco = t => limpo(t).replace(/^-\s*(?=\S)/, '');

  // Uma linha com várias ações numeradas vira uma linha por ação, cada uma com responsável e prazo.
  // As linhas novas ficam sem porquês: seguem a causa da linha de cima, como já era no formulário.
  function separarLinha(l, idPadrao) {
    const id = l.id || idPadrao;
    const acs = numerados(l.acao).filter(x => !REFERENCIA.test(x));
    if (acs.length < 2) return [{ ...l, id }];
    const rs = numerados(l.resp).map(semTraco), ps = numerados(l.prazo).map(semTraco);
    const parte = (v, k, todo) => v.length === acs.length ? v[k] : v.length === 1 ? v[0] : limpo(todo);
    return acs.map((acao, k) => {
      const o = { ...l, id: k ? `${id}:${k}` : id, pq: k ? (l.pq || []).map(() => '') : l.pq,
        acao, resp: parte(rs, k, l.resp), prazo: parte(ps, k, l.prazo) };
      if (k) delete o.problema;
      return o;
    });
  }
  function separar(cadeias) {
    return (cadeias || []).map((c, ci) => c.flatMap((l, li) => separarLinha(l, `c${ci}_${li}`)));
  }

  // Causa mais profunda da linha; se vazia, a da linha anterior da mesma cadeia
  function causaDa(cadeia, linha) {
    const ult = l => [...(l.pq || [])].reverse().find(x => (x || '').trim());
    for (let i = linha; i >= 0; i--) { const c = ult(cadeia[i]); if (c) return c.trim(); }
    return '';
  }

  // Lê a linha do 5 Porquês no formato das ações da NIAT, e o contrário
  function daLinha(l) {
    const um = (t, f) => { const n = numerados(t); return n.length === 1 ? f(n[0]) : limpo(t); };
    return { id: l.id, oque: um(l.acao, limpo), quem: um(l.resp, semTraco), quando: um(l.prazo, semTraco),
      status: l.status || 'pendente', concluida_em: l.concluida_em || null, replicar: l.replicar || '', replicar_para: l.replicar_para || [],
      criado_por_nome: l.criado_por_nome || '', criado_em: l.criado_em || '' };
  }
  function naLinha(l, a) {
    Object.assign(l, { acao: a.oque, resp: a.quem, prazo: a.quando, status: a.status, replicar: a.replicar, replicar_para: a.replicar_para || [] });
    if (a.concluida_em) l.concluida_em = a.concluida_em; else delete l.concluida_em;
    SST.ajustarConclusao(l);
  }
  const temAcao = l => { const n = numerados(l.acao); return n.length > 0 && !(n.length === 1 && REFERENCIA.test(n[0])); };

  // Todas as ações que moram neste relatório (NIAT ou 5 Porquês)
  function doRelatorio(r) {
    const d = r.dados || {};
    const base = { tipo: r.tipo, rid: r.id, numero: r.numero };
    if (r.tipo === 'niat') return (d.acoes || []).map((a, i) => ({ ...base, chave: a.id || 'i' + i, oque: a.oque || '', quem: a.quem || '', prazo: a.quando || '',
      status: a.status || 'pendente', concluida_em: a.concluida_em || null, criado_por_nome: a.criado_por_nome || '', criado_em: a.criado_em || '', causa: '' }))
      .filter(a => a.oque.trim());
    return separar(d.cadeias).flatMap(cad => cad.map((l, li) => {
      if (!temAcao(l)) return null;
      const a = daLinha(l);
      return { ...base, chave: a.id, oque: a.oque, quem: a.quem, prazo: a.quando, status: a.status, concluida_em: a.concluida_em,
        criado_por_nome: a.criado_por_nome, criado_em: a.criado_em, causa: causaDa(cad, li) };
    }).filter(Boolean));
  }

  // Relê o relatório, aplica a mudança e grava só se ninguém gravou nesse instante; senão, tenta de novo.
  async function alterar(rid, mudar) {
    for (let n = 0; n < 4; n++) {
      const { data, error } = await SST.sb.from('relatorios').select('tipo,dados,atualizado_em').eq('id', rid).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('Relatório não encontrado ou sem permissão.');
      const d = data.dados || {};
      if (data.tipo === '5pq') d.cadeias = separar(d.cadeias);
      if (mudar(d, data.tipo) === false) return null;
      const { data: ok, error: e2 } = await SST.sb.from('relatorios').update({ dados: d }).eq('id', rid).eq('atualizado_em', data.atualizado_em).select('dados').maybeSingle();
      if (e2) throw e2;
      if (ok) return ok.dados;
    }
    throw new Error('O relatório está sendo alterado por outra pessoa. Tente de novo em instantes.');
  }
  async function mudarStatus(rid, chave, novo) {
    return alterar(rid, (d, tipo) => {
      const alvo = tipo === 'niat' ? (d.acoes || []).find((a, i) => (a.id || 'i' + i) === chave) : d.cadeias.flat().find(l => l.id === chave);
      if (!alvo) throw new Error('Ação não encontrada. O relatório pode ter sido alterado; recarregue a página.');
      alvo.status = novo; SST.ajustarConclusao(alvo);
      if (!alvo.id) alvo.id = SST.novoId();
    });
  }

  // Id definitivo da ação, gravando-o no relatório se ela ainda não tiver (relatórios antigos)
  async function garantirChave(r, chave) {
    const soltas = r.tipo === 'niat' ? (r.dados.acoes || []) : (r.dados.cadeias || []).flat();
    // linha com várias ações numeradas ainda precisa ser separada, para cada ação ter o seu id
    const l = soltas.find(a => a && a.id === chave);
    if (l && (r.tipo === 'niat' || separarLinha(l).length === 1)) return chave;
    let id = chave;
    await alterar(r.id, (d, tipo) => {
      const a = tipo === 'niat' ? (d.acoes || []).find((x, i) => (x.id || 'i' + i) === chave) : d.cadeias.flat().find(l => l.id === chave);
      if (!a) throw new Error('Ação não encontrada. Recarregue a página.');
      if (!a.id) a.id = SST.novoId();
      id = a.id;
    });
    return id;
  }

  // Ação excluída do relatório sai também do plano dos gestores (só o Administrador atribui e enxerga essa ligação)
  async function limparGestores(r) {
    const { data } = await SST.sb.from('acoes_gestor').select('chave').eq('relatorio_id', r.id);
    if (!data || !data.length) return 0;
    const vivas = new Set(doRelatorio(r).map(a => a.chave)), fora = data.map(x => x.chave).filter(c => !vivas.has(c));
    if (!fora.length) return 0;
    const { error } = await SST.sb.from('acoes_gestor').delete().eq('relatorio_id', r.id).in('chave', fora);
    if (error) throw error;
    return fora.length;
  }

  return { limparGestores, garantirChave, numerados, separar, separarLinha, causaDa, daLinha, naLinha, temAcao, doRelatorio, alterar, mudarStatus };
})();
