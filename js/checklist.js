/* =====================================================================
   Checklists: tipos de resposta e regras de preenchimento, usados pelo
   cadastro (Configurações) e pela inspeção.
   A inspeção guarda uma cópia de cada item do modelo: mudar o modelo depois
   não altera o que já foi feito. Item antigo, sem "resposta", é conformidade.
   ===================================================================== */
window.CHECK = (function () {
  const TIPOS = { conformidade: 'Conformidade (C, NC, NA)', texto: 'Texto', numero: 'Número', data: 'Data',
    escolha_unica: 'Escolha única', multipla_escolha: 'Múltipla escolha', foto: 'Foto' };
  const FOTO = { nao: 'Opcional', se_nao_conforme: 'Obrigatória se não conforme', sempre: 'Obrigatória sempre' };
  const temOpcoes = t => t === 'escolha_unica' || t === 'multipla_escolha';

  // Item do modelo → item em branco da inspeção
  function doModelo(i) {
    return { id: SST.novoId(), item_id: i.id, tipo: 'check', texto: i.texto, res: '', obs: '', fotos: [],
      resposta: i.tipo_resposta || 'conformidade', opcoes: i.opcoes || [], obrigatorio: !!i.obrigatorio, foto: i.foto || 'nao',
      secao: i.secao || '', referencia: i.referencia || '', valor: i.tipo_resposta === 'multipla_escolha' ? [] : '' };
  }
  const doChecklist = x => (x.tipo || 'check') === 'check';
  const respostaDe = x => x.resposta || 'conformidade';
  // Fora da conformidade, NA também vale como resposta; NC só abre a ação e não substitui a resposta
  function respondido(x) {
    const t = respostaDe(x);
    if (t === 'conformidade') return !!x.res;
    if (x.res === 'NA') return true;
    if (t === 'foto') return (x.fotos || []).length > 0;
    return Array.isArray(x.valor) ? x.valor.length > 0 : String(x.valor ?? '').trim() !== '';
  }
  // O que falta para poder finalizar: 'resposta' e/ou 'foto'
  function falta(x) {
    if (!doChecklist(x)) return [];
    const f = [], semFoto = !(x.fotos || []).length;
    if (x.obrigatorio && !respondido(x)) f.push(respostaDe(x) === 'foto' ? 'foto' : 'resposta');
    if (semFoto && x.res !== 'NA' && !f.includes('foto') && (x.foto === 'sempre' || (x.foto === 'se_nao_conforme' && x.res === 'NC'))) f.push('foto');
    return f;
  }
  // Resultado: a % de conformidade considera só os itens de conformidade
  function contar(itens) {
    const ch = itens.filter(doChecklist), conf = ch.filter(x => respostaDe(x) === 'conformidade');
    const c = conf.filter(x => x.res === 'C').length, ncConf = conf.filter(x => x.res === 'NC').length;
    return { c, ncConf, nc: itens.filter(x => x.res === 'NC').length, na: ch.filter(x => x.res === 'NA').length, total: ch.length, resp: ch.filter(respondido).length,
      pct: c + ncConf ? Math.round(100 * c / (c + ncConf)) : null, el: itens.filter(x => x.tipo === 'elogio').length };
  }
  return { TIPOS, FOTO, temOpcoes, doModelo, doChecklist, respostaDe, respondido, falta, contar };
})();
