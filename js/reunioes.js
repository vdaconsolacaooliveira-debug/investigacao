/* =====================================================================
   Reuniões do Comitê de Segurança: leitura e janela da reunião.
   Usado na lista (comite.html) e na reunião (reuniao.html).
   A pauta e a decisão só chegam ao navegador de quem é do Comitê ou Administrador (regra do banco).
   ===================================================================== */
window.REUN = (function () {
  const { sb, esc } = SST;
  const CAMPOS = '*,assuntos:comite_assuntos(*,acoes:acoes_comite(id,oque,prazo,status,concluida_em,unidade,gestor_id,criado_em,gestores(nome)))';

  function preparar(r) {
    r.assuntos.sort((a, b) => a.ordem - b.ordem || a.criado_em.localeCompare(b.criado_em));
    r.assuntos.forEach(a => {
      a.acoes.sort((x, y) => x.criado_em.localeCompare(y.criado_em));
      a.acoes.forEach(x => { x.quem = (x.gestores || {}).nome || ''; x.sit = SST.situacaoAcao({ status: x.status, quando: x.prazo }); });
    });
    r.acoes = r.assuntos.flatMap(a => a.acoes);
    return r;
  }
  async function listar() {
    const { data, error } = await SST.todasLinhas(() => sb.from('comite_reunioes').select(CAMPOS).order('data', { ascending: false }).order('numero', { ascending: false }));
    if (error) throw error;
    return data.map(preparar);
  }
  async function abrir(id) {
    const { data, error } = await sb.from('comite_reunioes').select(CAMPOS).eq('id', id).maybeSingle();
    if (error) throw error;
    return data && preparar(data);
  }
  async function membros() {
    const { data, error } = await sb.from('equipe').select('id,nome,email,papel,situacao').eq('comite', true).eq('situacao', 'ativo').order('nome');
    if (error) throw error;
    return data;
  }

  // Cria (com a pauta) ou edita a reunião. Devolve o id gravado, ou null
  async function janelaReuniao(r, lista, digitado) {
    const pessoas = [...lista.map(m => ({ id: m.id, nome: m.nome || m.email })), ...(r ? r.presentes.filter(p => !lista.some(m => m.id === p.id)) : [])];
    let presentes = [];
    const v = await MOD.janela({ titulo: r ? 'Editar reunião' : 'Nova reunião do Comitê', botao: r ? 'Salvar' : 'Criar reunião',
      valores: digitado || (r ? { ...r, hora: (r.hora || '').slice(0, 5) } : { data: SST.hojeISO() }),
      campos: [
        { k: 'data', rot: 'Data', tipo: 'date', ob: true },
        { k: 'hora', rot: 'Hora', tipo: 'time' },
        { k: 'local', rot: 'Local', inteiro: true, attrs: 'maxlength="120" placeholder="Ex.: sala de reuniões ou on-line"' },
        ...(r ? [] : [{ k: 'pauta', rot: 'Pauta: assuntos do dia', tipo: 'textarea', inteiro: true, attrs: 'rows="5"', dica: 'Um assunto por linha. Dá para incluir, completar e mudar a ordem depois.' }]),
        { k: 'convidados', rot: 'Outros participantes', inteiro: true, attrs: 'maxlength="300" placeholder="Quem esteve na reunião e não é membro"' }
      ],
      html: `<div class="secao-t">Membros presentes</div>${pessoas.length ? `<div class="presentes">${pessoas.map((p, i) => `<label><input type="checkbox" data-p="${i}" ${(digitado || r || { presentes: [] }).presentes.some(x => x.id === p.id) ? 'checked' : ''}> ${esc(p.nome)}</label>`).join('')}</div>` : '<p style="margin:0;font-size:13px;color:var(--cinza)">Nenhum membro indicado. A indicação é feita em Usuários.</p>'}`,
      validar: (_, d) => { presentes = [...d.querySelectorAll('[data-p]:checked')].map(x => pessoas[+x.dataset.p]); return ''; } });
    if (!v) return null;
    const linha = { data: v.data, hora: v.hora || null, local: v.local, convidados: v.convidados, presentes };
    try {
      if (r) { let sair = false; const g = await SST.gravarVersao('comite_reunioes', r.id, linha, r.atualizado_em, 'id', () => { sair = true; }); return g ? g.id : sair ? null : janelaReuniao(r, lista, { ...v, presentes }); }
      const { data, error } = await sb.from('comite_reunioes').insert(linha).select('id').single(); if (error) throw error;
      const pauta = v.pauta.split('\n').map(t => t.replace(/^\s*(?:[-•*]|\d{1,2}\s*[.)])\s*/, '').trim()).filter(Boolean);
      if (pauta.length) { const p = await sb.from('comite_assuntos').insert(pauta.map((assunto, i) => ({ reuniao_id: data.id, assunto, ordem: i + 1 }))); if (p.error) SST.toast('A reunião foi criada, mas a pauta não foi gravada: ' + SST.traduzErro(p.error), 'erro', 8000); }
      return data.id;
    } catch (e) { SST.toast(SST.traduzErro(e), 'erro', 6000); return null; }
  }
  return { listar, abrir, membros, janelaReuniao };
})();
