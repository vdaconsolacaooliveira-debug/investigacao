/* =====================================================================
   NIAT (FOR 005-001) — comportamento do formulário + gravação no banco
   ===================================================================== */
const { sb, toast, traduzErro, esc } = SST;
let perfil = null;

// ── Classificação (mantém o comportamento original) ───────────────
const severities = [
  { cls: '',          band: SST.ic('triangle-alert') + ' ACIDENTE GRAVE',             val: 'grave' },
  { cls: 'leve',      band: SST.ic('triangle-alert') + ' ACIDENTE LEVE',              val: 'leve' },
  { cls: 'incidente_alto',  band: SST.ic('triangle-alert') + ' INCIDENTE ALTO POTENCIAL',  val: 'incidente_alto' },
  { cls: 'incidente_baixo', band: SST.ic('triangle-alert') + ' INCIDENTE BAIXO POTENCIAL', val: 'incidente_baixo' },
  { cls: 'incidente', band: SST.ic('triangle-alert') + ' INCIDENTE — DEFINIR O POTENCIAL', val: 'incidente', antigo: true }
];
let sevIdx = 0;
function setSeverity(val) {
  sevIdx = Math.max(0, severities.findIndex(s => s.val === val));
  const s = severities[sevIdx];
  const band = document.getElementById('sev-band');
  band.className = 'severity-band ' + s.cls;
  band.innerHTML = s.band + '<span class="sev-hint">(clique para alternar classificação)</span>';
  document.getElementById('sev-select').value = s.val;
  const sel1 = document.getElementById('class-secao1');
  if (sel1) sel1.value = s.val;
  marcarSujo();
}
function setSeverityByLabel(val) { setSeverity(val); }
function cycleSeverity() { const at = severities.filter(s => !s.antigo); setSeverity(at[(at.findIndex(s => s.val === severities[sevIdx].val) + 1) % at.length].val); }

// ── Plano de ação (cada ação tem id, prazo e status) ──────────────
let rowCount = 0;
let listaTecnicos = [];   // técnicos ativos, para replicar ações
let replicas = [];        // cópias já criadas (acoes_replicadas) deste relatório

// ── Ações do 5 Porquês desta NIAT ────────────────────────────────
let acoesLigadas = [];    // textos antigos já ligados ao 5 Porquês (guardados, não aparecem)
let c5Aberto = null;      // { id, numero, orig: { chave: ação como foi aberta } }
const retrato = a => JSON.stringify([a.oque, a.quem, a.quando, a.status, a.concluida_em || '', a.replicar || '', [...(a.replicar_para || [])].sort()]);
async function mostrarAcoes5pq() {
  const { data, error } = await sb.from('relatorios').select('id,numero,dados').eq('tipo', '5pq').eq('niat_id', registro.id).limit(1);
  if (error) throw error;
  const antes = carregandoForm; carregandoForm = true;
  document.querySelectorAll('#action-tbody tr[data-c5]').forEach(tr => tr.remove());
  const c = data[0];
  c5Aberto = c ? { id: c.id, numero: c.numero, orig: {} } : null;
  if (c) ACOES.separar((c.dados || {}).cadeias).flat().filter(ACOES.temAcao).map(ACOES.daLinha).forEach(a => { addRow(a, c); });
  if (c) lerAcoes5pq().forEach(a => { c5Aberto.orig[a.id] = retrato(a); });
  document.getElementById('nota-5pq').hidden = !document.querySelector('#action-tbody tr[data-c5]');
  carregandoForm = antes;
}
// Grava no 5 Porquês só as ações que foram mudadas aqui
async function salvarAcoes5pq() {
  if (!c5Aberto) return;
  const mudadas = lerAcoes5pq().filter(a => retrato(a) !== c5Aberto.orig[a.id]);
  if (!mudadas.length) return;
  const ok = await ACOES.alterar(c5Aberto.id, d => {
    const linhas = d.cadeias.flat();
    for (const a of mudadas) {
      const l = linhas.find(x => x.id === a.id);
      if (!l || !ACOES.temAcao(l)) throw new Error(`A ação "${a.oque.slice(0, 60)}" foi removida da ${c5Aberto.numero}. Recarregue a página.`);
      const atual = retrato(ACOES.daLinha(l));
      if (atual !== c5Aberto.orig[a.id] && atual !== retrato(a) &&
          !confirm(`A ação "${a.oque.slice(0, 80)}" também foi alterada na ${c5Aberto.numero} enquanto você editava.\n\nOK: gravar o que está nesta tela.\nCancelar: não gravar as ações do 5 Porquês.`)) return false;
      ACOES.naLinha(l, a);
    }
  });
  if (!ok) throw new Error('As ações do 5 Porquês não foram gravadas; o restante da NIAT foi. Recarregue a página para ver a versão atual delas.');
  mudadas.forEach(a => { c5Aberto.orig[a.id] = retrato(a); });
}

function rotuloStatus(st) { return (SST.STATUS_ACAO[st] || {}).rotulo || st; }
function desenharReplicar(tr, marcados) {
  const box = tr.querySelector('.rep-tecs');
  const sim = (tr.querySelector('input[type=radio]:checked') || {}).value === 'Sim';
  box.hidden = !sim;
  if (!sim) return;
  const un = document.getElementById('unidade').value;
  const sel = new Set(marcados || [...box.querySelectorAll('input:checked')].map(i => i.value));
  const ids = new Set(listaTecnicos.map(t => t.id));
  // técnico desativado que já tinha a ação continua aparecendo
  const extras = replicas.filter(r => r.acao_id === tr.dataset.id && !ids.has(r.tecnico_id))
    .map(r => ({ id: r.tecnico_id, nome: r.tecnico_nome, unidades: [], inativo: true }));
  const todos = [...listaTecnicos, ...extras];
  box.innerHTML = `<div class="rep-tit">Designar para:</div>` + (todos.map(t => {
    const rep = replicas.find(r => r.acao_id === tr.dataset.id && r.tecnico_id === t.id);
    const daqui = un && t.unidades.includes(un);
    return `<label class="rep-tec${sel.has(t.id) ? ' on' : ''}" title="${SST.esc(t.unidades.join(', '))}">
      <input type="checkbox" value="${t.id}" ${sel.has(t.id) ? 'checked' : ''}>
      <span>${SST.esc(t.nome)}${daqui ? ' <i>(unidade desta NIAT)</i>' : ''}${t.inativo ? ' <i>(inativo)</i>' : ''}</span>
      ${rep ? `<em class="rep-st st-${SST.situacaoAcao({ status: rep.status, quando: rep.prazo })}">${rotuloStatus(rep.status)}</em>` : ''}
    </label>`;
  }).join('') || '<div class="rep-vazio">Nenhum técnico cadastrado. Cadastre em Técnicos.</div>') +
  (listaTecnicos.length > 1 ? `<button type="button" class="rep-todos">Marcar os outros técnicos</button>` : '');
  box.querySelectorAll('input').forEach(i => i.onchange = () => { i.closest('label').classList.toggle('on', i.checked); marcarSujo(); });
  const bt = box.querySelector('.rep-todos');
  if (bt) bt.onclick = () => {
    box.querySelectorAll('input').forEach(i => {
      const t = listaTecnicos.find(x => x.id === i.value);
      if (t && !(un && t.unidades.includes(un))) { i.checked = true; i.closest('label').classList.add('on'); }
    });
    marcarSujo();
  };
}

// c5 = 5 Porquês dono da ação: a linha aparece aqui, mas é gravada lá
function addRow(acao = {}, c5 = null) {
  const tbody = document.getElementById('action-tbody');
  const tr = document.createElement('tr');
  const rn = rowCount++;
  tr.dataset.id = acao.id || SST.novoId();
  if (c5) tr.dataset.c5 = c5.id;
  if (acao.concluida_em) tr.dataset.concluida = acao.concluida_em;
  if (acao.criado_por_nome) { tr.dataset.criadoPor = acao.criado_por_nome; tr.dataset.criadoEm = acao.criado_em || ''; }
  tr.innerHTML = `
    <td><div class="cell-val" contenteditable="true" data-a="oque"></div>${c5 ? `<div class="origem-5pq">Do 5 Porquês <a href="cincoporques.html?id=${c5.id}">${esc(c5.numero)}</a></div>` : ''}</td>
    <td><div class="cell-val" data-a="quem"></div></td>
    <td><input class="cell-in" data-a="quando" placeholder="DD/MM/AAAA" maxlength="13"></td>
    <td><select class="cell-status" data-a="status">${SST.opcoesStatus(acao.status)}</select><span class="concl"></span></td>
    <td><div style="display:flex;gap:12px;padding:6px 8px;align-items:center;font-size:12px">
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer"><input type="radio" name="rep${rn}" value="Sim"> Sim</label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer"><input type="radio" name="rep${rn}" value="Não"> Não</label>
    </div><div class="rep-tecs" hidden></div></td>
    <td class="col-x">${c5 ? '' : `<button type="button" class="btn-x" title="Remover linha" aria-label="Remover linha">${SST.ic('trash-2', 14)}</button>`}</td>`;
  tr.querySelector('[data-a=oque]').textContent = acao.oque || '';
  NOMES.campo(tr.querySelector('[data-a=quem]'), acao.quem);
  const q = tr.querySelector('[data-a=quando]');
  q.value = acao.quando || '';
  q.addEventListener('input', function () {
    if (/[a-z]/i.test(this.value)) return;   // texto antigo (ex.: "imediatamente") fica como está
    let v = this.value.replace(/\D/g, '').slice(0, 8);
    if (v.length >= 5) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
    else if (v.length >= 3) v = v.slice(0, 2) + '/' + v.slice(2);
    this.value = v;
  });
  tr.querySelectorAll('input[type=radio]').forEach(r => {
    r.checked = (r.value === acao.replicar);
    r.addEventListener('change', () => desenharReplicar(tr));
  });
  desenharReplicar(tr, acao.replicar_para || []);
  const st = tr.querySelector('[data-a=status]');
  const atualizar = () => {
    const a = SST.ajustarConclusao({ status: st.value, concluida_em: tr.dataset.concluida, quando: q.value });
    if (a.concluida_em) tr.dataset.concluida = a.concluida_em; else delete tr.dataset.concluida;
    tr.className = 'st-' + SST.situacaoAcao(a);
    tr.querySelector('.concl').textContent = a.concluida_em ? `concluída em ${SST.dataBR(a.concluida_em)}` : '';
  };
  st.addEventListener('change', atualizar);
  q.addEventListener('change', atualizar);
  atualizar();
  if (!c5) tr.querySelector('.btn-x').onclick = () => {
    const temTexto = [...tr.querySelectorAll('.cell-val')].some(c => c.innerText.trim());
    if (temTexto && !confirm('Remover esta ação do plano?')) return;
    tr.remove(); marcarSujo();
  };
  tbody.appendChild(tr);
  if (arguments.length === 0) marcarSujo();
}
function lerAcoes() { return lerLinhas('#action-tbody tr:not([data-c5])'); }      // moram na NIAT
function lerAcoes5pq() { return lerLinhas('#action-tbody tr[data-c5]'); }         // moram no 5 Porquês
function lerLinhas(seletor) {
  return [...document.querySelectorAll(seletor)].map(tr => {
    const a = {
      id: tr.dataset.id,
      oque: tr.querySelector('[data-a=oque]').innerText.trim(),
      quem: NOMES.ler(tr.querySelector('[data-a=quem]')),
      quando: tr.querySelector('[data-a=quando]').value.trim(),
      status: tr.querySelector('[data-a=status]').value,
      replicar: (tr.querySelector('input[type=radio]:checked') || {}).value || ''
    };
    a.replicar_para = a.replicar === 'Sim' ? [...tr.querySelectorAll('.rep-tecs input:checked')].map(i => i.value) : [];
    if (tr.dataset.concluida) a.concluida_em = tr.dataset.concluida;
    if (tr.dataset.criadoPor) { a.criado_por_nome = tr.dataset.criadoPor; a.criado_em = tr.dataset.criadoEm; }
    else if (a.oque && perfil) { a.criado_por_nome = perfil.nome; a.criado_em = SST.hojeISO(); tr.dataset.criadoPor = a.criado_por_nome; tr.dataset.criadoEm = a.criado_em; }
    return SST.ajustarConclusao(a);
  }).filter(a => a.oque || a.quem || a.quando || a.replicar || a.status !== 'pendente');
}

// ── Ishikawa (lista vem do banco; o Administrador edita) ──────────
// Cada marcação é guardada com o id e o texto do item (e o nome do grupo),
// assim o relatório continua igual mesmo se a lista mudar depois.
let catalogo = [];
function desenharIshikawa() {
  const grid = document.getElementById('ishi-grid');
  grid.innerHTML = catalogo.map(g => `
    <div class="ishi-m" data-g="${g.id}" data-gn="${esc(g.nome)}" data-chave="${esc(g.chave || '')}">
      <div class="ishi-m-header">${SST.ic(SST.iconeGrupo(g))}<span>${esc(g.nome)}</span></div>
      <div class="ishi-m-body">${g.itens.map(it =>
        `<label class="ishi-option"><input type="checkbox" data-i="${it.id}"> ${esc(it.texto)}</label>`).join('')}</div>
    </div>`).join('');
  const n = catalogo.length;
  document.getElementById('ishi-titulo').textContent =
    `6. Diagrama de Ishikawa — Análise de Causas${n === 6 ? ' (6Ms)' : ''}`;
}
function textoOpcao(cb) { return cb.parentElement.textContent.trim(); }
function lerIshikawa() {
  return [...document.querySelectorAll('#ishi-grid input[type=checkbox]:checked')].map(cb => {
    const g = cb.closest('.ishi-m');
    return { g: g.dataset.g || null, gn: g.dataset.gn, i: cb.dataset.i || null, t: textoOpcao(cb) };
  });
}
// Item que não está mais na lista: aparece marcado, em itálico, só neste relatório
function opcaoAntiga(grupoEl, texto) {
  const l = document.createElement('label');
  l.className = 'ishi-option removido';
  l.title = 'Item que não está mais na lista atual (mantido neste relatório)';
  l.innerHTML = `<input type="checkbox" checked> ${esc(texto)}`;
  grupoEl.querySelector('.ishi-m-body').appendChild(l);
}
function grupoAntigo(nome) {
  const grid = document.getElementById('ishi-grid');
  let el = [...grid.querySelectorAll('.ishi-m')].find(x => x.dataset.gn === nome && !x.dataset.g);
  if (!el) {
    el = document.createElement('div');
    el.className = 'ishi-m';
    el.dataset.gn = nome;
    el.innerHTML = `<div class="ishi-m-header">${esc(nome)}</div><div class="ishi-m-body"></div>`;
    grid.appendChild(el);
  }
  return el;
}
function escreverIshikawa(dados) {
  desenharIshikawa();
  if (!dados) return;
  const grid = document.getElementById('ishi-grid');
  const porId = id => grid.querySelector(`input[data-i="${id}"]`);
  const marcar = (grupoEl, texto) => {
    const cb = [...grupoEl.querySelectorAll('input[type=checkbox]')].find(c => textoOpcao(c).toLowerCase() === texto.toLowerCase());
    if (cb) cb.checked = true; else opcaoAntiga(grupoEl, texto);
  };
  if (Array.isArray(dados)) {
    dados.forEach(m => {
      const cb = m.i && porId(m.i);
      if (cb) { cb.checked = true; return; }
      const g = (m.g && grid.querySelector(`.ishi-m[data-g="${m.g}"]`)) || grupoAntigo(m.gn || 'Outros');
      marcar(g, m.t);
    });
  } else {
    // formato antigo: { mao_de_obra: ['texto', ...], ... }
    Object.entries(dados).forEach(([chave, textos]) => (textos || []).forEach(t => {
      const g = grid.querySelector(`.ishi-m[data-chave="${chave}"]`) || grupoAntigo(chave.replace(/_/g, ' '));
      marcar(g, t);
    }));
  }
}

// ── Fotos ─────────────────────────────────────────────────────────
// fotos = [{ caminho?, blob?, url, legenda }] ; removidas = [caminho]
let fotos = [];
let fotosRemovidas = [];
function desenharFotos() {
  const container = document.getElementById('fotos-container');
  container.innerHTML = '';
  fotos.forEach((f, i) => {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;display:inline-block;';
    if (!f.caminho) wrap.className = 'foto-nova';
    const img = document.createElement('img');
    img.src = f.url;
    img.style.cssText = 'width:160px;height:120px;object-fit:cover;border-radius:4px;border:1px solid #ddd;display:block;cursor:zoom-in';
    img.onclick = () => window.open(f.url, '_blank');
    const caption = document.createElement('div');
    caption.contentEditable = 'true';
    caption.style.cssText = 'font-size:10px;color:#555;text-align:center;margin-top:3px;font-family:Arial,sans-serif;outline:none;border-bottom:1px solid #ddd;min-width:160px;max-width:160px;min-height:14px';
    caption.textContent = f.legenda || '';
    caption.oninput = () => { f.legenda = caption.innerText.trim(); };
    const btn = document.createElement('button');
    btn.className = 'foto-x';
    btn.type = 'button';
    btn.innerHTML = SST.ic('x', 12);
    btn.title = 'Remover foto';
    btn.style.cssText = 'position:absolute;top:3px;right:3px;background:rgba(0,0,0,0.55);color:#fff;border:none;border-radius:50%;width:20px;height:20px;font-size:10px;cursor:pointer;line-height:1;padding:0;font-family:Arial,sans-serif;';
    btn.onclick = () => {
      if (!confirm('Remover esta foto?')) return;
      if (f.caminho) fotosRemovidas.push(f.caminho);
      fotos.splice(i, 1); desenharFotos(); marcarSujo();
    };
    wrap.append(img, caption, btn);
    container.appendChild(wrap);
  });
}
async function adicionarFotos(input) {
  const arquivos = Array.from(input.files);
  input.value = '';
  for (const arq of arquivos) {
    try {
      const blob = await SST.comprimirImagem(arq);
      fotos.push({ blob, url: URL.createObjectURL(blob), legenda: '' });
    } catch (e) { toast(`Não foi possível usar a foto ${arq.name}.`, 'erro'); }
  }
  desenharFotos(); marcarSujo();
  if (!registro.id) toast('As fotos serão enviadas quando você salvar.', '', 3000);
}
async function enviarFotos(id) {
  for (const f of fotos) {
    if (f.caminho || !f.blob) continue;
    const caminho = `${id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await sb.storage.from('fotos').upload(caminho, f.blob, { contentType: 'image/jpeg' });
    if (error) throw error;
    f.caminho = caminho; delete f.blob;
  }
  if (fotosRemovidas.length) {
    await sb.storage.from('fotos').remove(fotosRemovidas);
    fotosRemovidas = [];
  }
}

// ── Máscara de data ───────────────────────────────────────────────
function mascaraData(el) {
  el.addEventListener('input', function () {
    let v = this.value.replace(/\D/g, '').slice(0, 8);
    if (v.length >= 5) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
    else if (v.length >= 3) v = v.slice(0, 2) + '/' + v.slice(2);
    this.value = v;
  });
  el.addEventListener('blur', function () {
    const ok = !this.value || SST.dataISO(this.value);
    this.style.borderColor = ok ? '' : '#c0392b';
    this.title = ok ? '' : 'Data inválida';
  });
}

// ── Estado do registro ────────────────────────────────────────────
let registro = { id: null, numero: null };
let carregandoForm = false;
function marcarSujo() {
  if (carregandoForm) return;
  SST.alteracoes.sujo = true;
  const e = document.getElementById('estado');
  e.textContent = 'Alterações não salvas'; e.className = 'estado sujo';
}
function marcarLimpo(txt) {
  SST.alteracoes.sujo = false;
  const e = document.getElementById('estado');
  e.textContent = txt || ''; e.className = 'estado';
}
function mostrarHistorico() {
  const b = document.getElementById('b-hist');
  b.hidden = !(perfil && perfil.papel === 'admin' && registro.id);
  b.onclick = () => window.open(`historico.html?registro=${registro.id}`, '_blank');
}
function mostrarNumero() {
  mostrarHistorico();
  const n = document.getElementById('num-doc');
  if (registro.numero) {
    n.textContent = registro.numero; n.className = 'num-doc';
    document.getElementById('numero').value = SST.seqDe(registro.numero);
    document.getElementById('numero').placeholder = '';
    document.getElementById('unidade').disabled = true;
    document.getElementById('unidade').title = 'A unidade faz parte do número. Para corrigir, use "Trocar unidade".';
    botaoTrocarUnidade();
    atualizarFilho();
    document.title = registro.numero + ' — NIAT';
    // Depois de salvo, a troca de responsável é pela transferência (fica no histórico)
    document.getElementById('responsavel').hidden = true;
    MOD.botaoTransferir(document.getElementById('b-transferir'), registro, perfil, async () => { if (SST.alteracoes.sujo) await salvar(); return !SST.alteracoes.sujo; });
  }
}

function coletar() {
  const campos = SST.lerCampos(document.getElementById('form'));
  return {
    campos,
    ishikawa: lerIshikawa(),
    acoes: lerAcoes(),
    ...(acoesLigadas.length ? { acoes_ligadas: acoesLigadas } : {}),
    fotos: fotos.filter(f => f.caminho).map(f => ({ caminho: f.caminho, legenda: f.legenda || '' }))
  };
}

async function salvar() {
  const b = document.getElementById('b-salvar');
  const dados = coletar();
  const c = dados.campos;
  if (!c.unidade) { toast('Escolha a Unidade / Complexo antes de salvar. Ela faz parte do número do relatório.', 'erro', 5000); document.getElementById('unidade').focus(); return false; }
  if (c.data && !SST.dataISO(c.data)) { toast('A data da ocorrência está inválida. Use DD/MM/AAAA.', 'erro'); return false; }
  if (c.classificacao === 'incidente') { toast('Reclassifique: escolha Incidente Alto Potencial ou Incidente Baixo Potencial.', 'erro', 6000); document.getElementById('sev-select').focus(); return false; }
  if (lerAcoes5pq().some(a => !a.oque) || document.querySelectorAll('#action-tbody tr[data-c5]').length !== lerAcoes5pq().length) {
    toast('Uma ação do 5 Porquês está sem texto. Para excluir uma ação, abra o 5 Porquês.', 'erro', 6000); return false;
  }
  b.disabled = true; b.innerHTML = SST.ic('loader-circle') + '<span>Salvando…</span>';
  try {
    const linha = {
      classificacao: c.classificacao || null,
      data_ocorrencia: SST.dataISO(c.data),
      envolvido: [c.e1_nome, c.e2_nome].filter(Boolean).join(' / '),
      resumo: (c.w_oque || c.descricao || '').slice(0, 300),
      situacao: document.getElementById('situacao').value,
      situacao_obs: document.getElementById('motivo-wrap').hidden ? '' : document.getElementById('situacao-obs').value.trim()
    };
    const numDigitado = document.getElementById('numero').value.replace(/\D/g, '');
    const selResp = document.getElementById('responsavel');
    if (!selResp.hidden && !selResp.disabled) linha.responsavel = selResp.value;
    if (!registro.id) {
      const { data, error } = await sb.from('relatorios')
        .insert({ ...linha, tipo: 'niat', unidade: c.unidade, dados, ...(numDigitado ? { numero: numDigitado } : {}) })
        .select('id,numero,atualizado_em').single();
      if (error) throw error;
      registro = { ...data, versao: data.atualizado_em, responsavel: linha.responsavel || perfil.id };
      history.replaceState(null, '', `niat.html?id=${data.id}`);
      mostrarNumero();
    }
    await enviarFotos(registro.id);
    const dadosFinais = coletar();
    const mudouNumero = numDigitado && +numDigitado !== +SST.seqDe(registro.numero);
    const atual = await SST.gravarVersao('relatorios', registro.id,
      { ...linha, dados: dadosFinais, ...(mudouNumero ? { numero: numDigitado } : {}) },
      registro.versao, 'numero', () => { SST.alteracoes.sujo = false; });
    if (!atual) return false;
    registro.versao = atual.atualizado_em;
    registro.numero = atual.numero; mostrarNumero(); sugerirNumero();
    await salvarAcoes5pq();
    await sincronizarReplicas([...dadosFinais.acoes, ...lerAcoes5pq()]);
    const semGestor = await ACOES.limparGestores({ id: registro.id, tipo: 'niat', dados: dadosFinais });
    desenharFotos();
    marcarLimpo('Salvo às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
    const resp = document.getElementById('responsavel');
    const outro = !resp.hidden && resp.value !== perfil.id;
    toast(`Relatório ${registro.numero} salvo.` + (outro ? ` Responsável: ${resp.selectedOptions[0].text}.` : '') + (semGestor ? ' A ação excluída saiu também do plano dos gestores.' : ''), 'ok', outro || semGestor ? 5000 : 3500);
    return true;
  } catch (e) {
    toast('Não foi possível salvar: ' + traduzErro(e), 'erro', 6000);
    return false;
  } finally {
    b.disabled = false; b.innerHTML = SST.ic('save') + '<span>Salvar</span>';
  }
}

// Cada técnico marcado recebe uma cópia da ação, com status próprio.
// Desmarcar remove a cópia; mudar o texto ou o prazo atualiza as cópias.
async function sincronizarReplicas(acoes) {
  const { data: atuais, error } = await sb.from('acoes_replicadas').select('*').eq('relatorio_id', registro.id);
  if (error) throw error;
  const quer = [];
  acoes.forEach(a => (a.replicar === 'Sim' ? a.replicar_para || [] : []).forEach(t => quer.push({ a, t })));
  const chave = (acao, tec) => acao + '|' + tec;
  const querSet = new Set(quer.map(q => chave(q.a.id, q.t)));
  const remover = atuais.filter(r => !querSet.has(chave(r.acao_id, r.tecnico_id)));
  if (remover.length) {
    const comAndamento = remover.filter(r => r.status !== 'pendente');
    if (comAndamento.length && !confirm(`${comAndamento.length} ação(ões) replicada(s) já tinham andamento (${comAndamento.map(r => r.tecnico_nome + ': ' + rotuloStatus(r.status)).join(', ')}). Remover mesmo assim?`)) {
      throw new Error('Remoção das ações replicadas cancelada. Marque de novo os técnicos ou confirme a remoção.');
    }
    const { error: e1 } = await sb.from('acoes_replicadas').delete().in('id', remover.map(r => r.id));
    if (e1) throw e1;
  }
  const novos = [];
  for (const q of quer) {
    const ex = atuais.find(r => r.acao_id === q.a.id && r.tecnico_id === q.t);
    if (!ex) novos.push({ relatorio_id: registro.id, acao_id: q.a.id, acao: q.a.oque, prazo: q.a.quando, tecnico_id: q.t });
    else if (ex.acao !== q.a.oque || ex.prazo !== q.a.quando) {
      const { error: e2 } = await sb.from('acoes_replicadas').update({ acao: q.a.oque, prazo: q.a.quando }).eq('id', ex.id);
      if (e2) throw e2;
    }
  }
  if (novos.length) {
    const { error: e3 } = await sb.from('acoes_replicadas').insert(novos);
    if (e3) throw e3;
    toast(`${novos.length} ação(ões) replicada(s) para os técnicos marcados.`, 'ok', 4000);
  }
  await carregarReplicas();
}
async function carregarReplicas() {
  if (!registro.id) { replicas = []; return; }
  const { data } = await sb.from('acoes_replicadas').select('id,acao_id,tecnico_id,tecnico_nome,status,prazo').eq('relatorio_id', registro.id);
  replicas = data || [];
  document.querySelectorAll('#action-tbody tr').forEach(tr => desenharReplicar(tr));
}

async function carregar(id) {
  const { data, error } = await sb.from('relatorios').select('*').eq('id', id).eq('tipo', 'niat').maybeSingle();
  if (error) throw error;
  if (!data) return false;
  registro = { id: data.id, numero: data.numero, responsavel: data.responsavel, versao: data.atualizado_em };
  const { data: reps } = await sb.from('acoes_replicadas').select('id,acao_id,tecnico_id,tecnico_nome,status,prazo').eq('relatorio_id', data.id);
  replicas = reps || [];
  const d = data.dados || {};
  const campos = { ...(d.campos || {}), unidade: data.unidade };
  carregandoForm = true;
  Object.keys(SST.LISTAS).forEach(k => {
    const sel = document.querySelector(`#form select[data-f="${k}"]`);
    if (sel) SST.garantirOpcao(sel, campos[k]);
  });
  SST.escreverCampos(document.getElementById('form'), campos);
  ['tecnico', 'gerente'].forEach(k => NOMES.por(document.querySelector(`#form [data-f=${k}]`), campos[k]));
  setSeverity(campos.classificacao || data.classificacao || 'grave');
  escreverIshikawa(d.ishikawa);
  document.getElementById('action-tbody').innerHTML = '';
  acoesLigadas = d.acoes_ligadas || [];
  (d.acoes || []).forEach(a => addRow(a));
  await mostrarAcoes5pq();
  if (!document.querySelector('#action-tbody tr')) { addRow({}); addRow({}); }
  document.getElementById('situacao').innerHTML = SST.opcoesEtapa(data.tipo, data.situacao);
  document.getElementById('situacao-obs').value = data.situacao_obs || '';
  mostrarMotivo();
  if (!document.getElementById('responsavel').hidden) document.getElementById('responsavel').value = data.responsavel;
  const caminhos = (d.fotos || []).map(f => f.caminho);
  const urls = await SST.urlsFotos(caminhos).catch(() => ({}));
  fotos = (d.fotos || []).map(f => ({ ...f, url: urls[f.caminho] || '' }));
  desenharFotos();
  carregandoForm = false;
  mostrarNumero(); sugerirNumero();
  marcarLimpo('Atualizado em ' + SST.dataHoraBR(data.atualizado_em));
  return true;
}


// ── Relatório filho: 5 Porquês ────────────────────────────────────
let filho = null;   // { id, numero } do 5 Porquês ligado a esta NIAT
async function atualizarFilho() {
  const b = document.getElementById('b-5pq');
  b.hidden = false;
  if (!registro.id) { filho = null; b.innerHTML = SST.ic('list-tree') + '<span>Gerar 5 Porquês</span>'; document.getElementById('filho-cab').hidden = true; return; }
  const { data } = await sb.from('relatorios').select('id,numero').eq('tipo', '5pq').eq('niat_id', registro.id).limit(1);
  filho = data && data[0] ? data[0] : null;
  b.innerHTML = SST.ic('list-tree') + (filho ? '<span>Ver 5 Porquês</span>' : '<span>Gerar 5 Porquês</span>');
  b.title = filho ? `Abrir ${filho.numero} (relatório filho desta NIAT)` : 'Criar a análise dos 5 Porquês como relatório filho desta NIAT';
  const cab = document.getElementById('filho-cab');
  cab.hidden = !filho;
  if (filho) cab.querySelector('b').textContent = filho.numero;
}

async function gerarOuAbrir5pq() {
  const b = document.getElementById('b-5pq');
  // a NIAT precisa estar salva para ser o relatório pai
  if (!registro.id || SST.alteracoes.sujo) {
    if (!registro.id && !confirm('Para gerar o 5 Porquês, a NIAT precisa ser salva primeiro. Salvar agora?')) return;
    if (!(await salvar())) return;
  }
  await atualizarFilho();
  if (filho) { location.href = `cincoporques.html?id=${filho.id}`; return; }
  if (!confirm(`Gerar a análise dos 5 Porquês ligada à ${registro.numero}?\n\nEla fica registrada como relatório filho desta NIAT.`)) return;

  b.disabled = true; b.innerHTML = SST.ic('loader-circle') + '<span>Gerando…</span>';
  try {
    const c = SST.lerCampos(document.getElementById('form'));
    const campos = {
      data_ocorrencia: c.data || '', unidade: c.unidade, envolvido: c.e1_nome || '', funcao: c.e1_funcao || '',
      fenomeno: c.descricao || '', classificacao: c.classificacao, data_emissao: SST.hojeBR(),
      tecnico: c.tecnico || '', gerente: c.gerente || ''
    };
    const { data, error } = await sb.from('relatorios').insert({
      tipo: '5pq', unidade: c.unidade, niat_id: registro.id,
      classificacao: c.classificacao || null, data_ocorrencia: SST.dataISO(c.data),
      envolvido: campos.envolvido, resumo: (c.w_oque || c.descricao || '').slice(0, 300),
      dados: { campos, cadeias: [[{ problema: c.w_oque || '', pq: [], acao: '', resp: '', prazo: '' }]] }
    }).select('id,numero').single();
    if (error) {
      // outro usuário (ou outra aba) já gerou: abre o existente
      if (error.code === '23505') { await atualizarFilho(); if (filho) { location.href = `cincoporques.html?id=${filho.id}`; return; } }
      throw error;
    }
    toast(`5 Porquês ${data.numero} criado e ligado à ${registro.numero}.`, 'ok');
    location.href = `cincoporques.html?id=${data.id}`;
  } catch (e) {
    toast('Não foi possível gerar o 5 Porquês: ' + traduzErro(e), 'erro', 6000);
    b.disabled = false; atualizarFilho();
  }
}

// Mostra no campo Nº qual será o número automático
let campoNum = null;
async function sugerirNumero() {
  const campo = document.getElementById('numero');
  const un = document.getElementById('unidade').value;
  const ano = (SST.dataISO(document.getElementById('data-ocorrencia').value) || SST.hojeISO()).slice(0, 4);
  campoNum.atualizar(un, ano);
  if (registro.id) return;
  if (!un) { campo.placeholder = 'auto'; return; }
  const { data } = await sb.rpc('proximo_numero', { p_tipo: 'niat', p_unidade: un, p_ano: +ano });
  campo.placeholder = SST.seqDe(data) || 'auto';
}

function mostrarMotivo() {
  const v = document.getElementById('situacao').value;
  const obs = document.getElementById('situacao-obs');
  document.getElementById('motivo-wrap').hidden = !(v === 'aguardando' || v === 'cancelado');
  obs.hidden = false;
  obs.placeholder = v === 'cancelado' ? 'Motivo do cancelamento' : 'Motivo (ex.: aguardando laudo médico)';
}

// Listas de opções (Categoria, Parte do corpo, Tipo de lesão, Tipo de contato) vêm do banco
async function preencherListas() {
  let listas;
  try { listas = await SST.opcoesListas(); } catch (e) { return toast(traduzErro(e), 'erro'); }
  Object.entries(listas).forEach(([k, itens]) => {
    const sel = document.querySelector(`#form select[data-f="${k}"]`);
    if (!sel || !itens.length) return;
    const atual = sel.value;
    sel.innerHTML = (k === 'categoria' ? '' : '<option></option>') +
      itens.map(o => `<option>${esc(o.texto)}</option>`).join('');
    if (atual && [...sel.options].some(o => o.value === atual)) sel.value = atual;
  });
}

// ── Trocar a unidade de uma NIAT já salva (renumera; o 5 Porquês acompanha) ──
function botaoTrocarUnidade() {
  const sel = document.getElementById('unidade');
  let b = document.getElementById('b-trocar-un');
  const pode = perfil.papel === 'admin' || registro.responsavel === perfil.id;
  if (!pode) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('button');
    b.type = 'button'; b.id = 'b-trocar-un'; b.className = 'no-print';
    b.style.cssText = 'margin-top:4px;background:none;border:none;padding:0;color:#1a3a5c;font-size:11px;text-decoration:underline;cursor:pointer';
    b.textContent = 'Trocar unidade';
    sel.insertAdjacentElement('afterend', b);
  }
  b.onclick = trocarUnidade;
}

async function trocarUnidade() {
  if (SST.alteracoes.sujo && !(await salvar())) return;
  const atual = document.getElementById('unidade').value;
  const uns = (await SST.unidades()).filter(u => u.sigla !== atual);
  const dlg = document.createElement('dialog');
  dlg.className = 'dlg';
  dlg.innerHTML = `<form method="dialog" style="padding:22px 24px">
    <h2 style="margin:0 0 6px;color:#1a3a5c;font-size:18px">Trocar unidade</h2>
    <p style="margin:0 0 12px;font-size:13.5px;line-height:1.5;color:#374151">A <b>${SST.esc(registro.numero)}</b> vai para a unidade escolhida e recebe o próximo número livre dela.
      ${filho ? `O 5 Porquês ligado (<b>${SST.esc(filho.numero)}</b>) acompanha.` : ''} A troca fica registrada no histórico.</p>
    <div class="campo"><label>Nova unidade</label><select id="tu-un">${uns.map(u => `<option value="${SST.esc(u.sigla)}">${SST.esc(u.nome)} (${SST.esc(u.sigla)})</option>`).join('')}</select></div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn" value="cancelar" type="submit">Cancelar</button>
      <button class="btn primario" id="tu-ok" type="button">Trocar</button>
    </div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('#tu-ok').onclick = async () => {
    const nova = dlg.querySelector('#tu-un').value;
    dlg.querySelector('#tu-ok').disabled = true;
    const { data, error } = await sb.rpc('trocar_unidade_relatorio', { p_id: registro.id, p_unidade: nova });
    if (error) { dlg.querySelector('#tu-ok').disabled = false; return toast(traduzErro(error), 'erro', 6000); }
    dlg.close();
    toast(`Unidade trocada. Novo número: ${data}.`, 'ok', 5000);
    SST.alteracoes.sujo = false;
    setTimeout(() => location.reload(), 900);
  };
  dlg.showModal();
}

// ── Início ────────────────────────────────────────────────────────
(async function iniciar() {
  try { perfil = await SST.exigirLogin(); } catch (e) { return; }
  await SST.barra(perfil, 'niat');
  await SST.preencherUnidades(document.getElementById('unidade'));
  campoNum = SST.campoNumero(document.getElementById('numero'), 'niat');
  catalogo = await SST.catalogoIshikawa().catch(e => { toast(traduzErro(e), 'erro'); return []; });
  await preencherListas();
  listaTecnicos = await SST.tecnicos().catch(() => []);
  desenharIshikawa();
  const admin = await SST.seletorResponsavel(perfil, document.getElementById('responsavel'));
  document.getElementById('ishi-editar').hidden = !admin;
  document.getElementById('responsavel').addEventListener('change', marcarSujo);
  mascaraData(document.getElementById('data-ocorrencia'));

  const form = document.getElementById('form');
  form.addEventListener('input', marcarSujo);
  form.addEventListener('change', marcarSujo);
  document.getElementById('situacao').addEventListener('change', marcarSujo);
  window.addEventListener('beforeunload', e => { if (SST.alteracoes.sujo) { e.preventDefault(); e.returnValue = ''; } });
  document.getElementById('situacao').innerHTML = SST.opcoesEtapa('niat', 'investigacao');
  document.getElementById('situacao').addEventListener('change', mostrarMotivo);
  document.getElementById('situacao-obs').addEventListener('input', marcarSujo);
  document.getElementById('b-salvar').onclick = salvar;
  document.getElementById('unidade').addEventListener('change', sugerirNumero);
  document.getElementById('unidade').addEventListener('change', () => document.querySelectorAll('#action-tbody tr').forEach(tr => desenharReplicar(tr)));
  document.getElementById('data-ocorrencia').addEventListener('change', sugerirNumero);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); salvar(); }
  });
  document.getElementById('b-5pq').onclick = gerarOuAbrir5pq;


  const id = SST.param('id');
  try {
    await NOMES.carregar();
    ['tecnico', 'gerente'].forEach(k => NOMES.preparar(form.querySelector(`[data-f=${k}]`), k));
    // nome do envolvido: escolhido na lista de funcionários, preenche registro, função e tempo na empresa
    ['e1', 'e2'].forEach(x => FUNC.ligar(form.querySelector(`[data-f=${x}_nome]`), p => {
      const c = k => form.querySelector(`[data-f=${x}_${k}]`), ocorr = SST.dataISO(document.getElementById('data-ocorrencia').value) || SST.hojeISO();
      c('nome').textContent = p.nome; c('registro').textContent = p.matricula; c('funcao').textContent = p.funcao; c('tempo_empresa').textContent = FUNC.tempo(p.admissao, ocorr);
      c('nome').dispatchEvent(new Event('input', { bubbles: true }));
    }));
    if (id) {
      const ok = await carregar(id);
      if (!ok) {
        document.getElementById('carregando').innerHTML = '<div class="vazio"><div class="ic">' + SST.ic('lock', 40) + '</div>Relatório não encontrado ou você não tem permissão para abri-lo.<br><br><a class="btn primario" href="relatorios.html">Ir para a lista</a></div>';
        return;
      }
    } else {
      carregandoForm = true;
      document.getElementById('data-emissao').textContent = SST.hojeBR();
      addRow({}); addRow({});
      setSeverity('grave');
      carregandoForm = false;
      marcarLimpo('Novo relatório — o número é gerado ao salvar');
      sugerirNumero();
      atualizarFilho();
    }
  } catch (e) {
    toast(traduzErro(e), 'erro', 6000);
  }
  document.getElementById('carregando').hidden = true;
  document.getElementById('conteudo').hidden = false;
})();
