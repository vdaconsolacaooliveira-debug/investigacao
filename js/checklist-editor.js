/* =====================================================================
   Editor de checklists: criar, editar, ordenar, desativar e incluir da biblioteca.
   Usado em Configurações (todos os grupos) e no Comitê de Segurança (só os dele).
   A página precisa de #checklists, #ck-novo e #ck-bib; só o Administrador grava.
   ===================================================================== */
window.EDITORCK = (function () {
const { sb, esc, toast, traduzErro } = SST;
const $ = id => document.getElementById(id);
const GRUPOS = [['nr', 'Inspeções de NR'], ['incendio', 'Instrumentos de combate a incêndio'], ['comite', 'Comitê de Segurança']];
const PADRAO_NR = { incendio: 'Combate a incêndio', comite: 'Comitê' };
let grupos = GRUPOS, aoMudar = null;
const doGrupo = m => grupos.some(g => g[0] === m.grupo);
let ckModelos = [], ckItens = [];
async function carregarChecklists() {
  const [m, i] = await Promise.all([sb.from('checklist_modelos').select('*').order('ordem'), SST.todasLinhas(() => sb.from('checklist_itens').select('*').order('ordem'))]);
  if (m.error || i.error) throw (m.error || i.error);
  ckModelos = m.data.filter(doGrupo); ckItens = i.data; desenharChecklists();
}
// Grava só a ordem que mudou
async function ordenar(l) {
  const mud = l.map((x, n) => [x, n]).filter(([x, n]) => x.ordem !== n);
  const rs = await Promise.all(mud.map(([x, n]) => sb.from('checklist_itens').update({ ordem: n }).eq('id', x.id)));
  const err = rs.find(r => r.error); if (err) throw err.error;
  mud.forEach(([x, n]) => { x.ordem = n; });
  ckItens.sort((a, b) => a.ordem - b.ordem);
}
// Itens da mesma seção ficam juntos, na ordem em que as seções aparecem
const porSecao = l => [...new Set(l.map(x => x.secao || ''))].flatMap(s => l.filter(x => (x.secao || '') === s));
async function incluirItem(m, campos) {
  const its = ckItens.filter(i => i.modelo_id === m.id && i.ativo);
  const { data, error } = await sb.from('checklist_itens').insert({ modelo_id: m.id, ordem: its.length ? Math.max(...its.map(x => x.ordem)) + 1 : 0, ...campos }).select().single();
  if (error) throw error;
  ckItens.push(data);
  await ordenar(porSecao([...its, data]));
}
async function janelaItem(its, it) {
  const linhas = t => [...new Set(String(t || '').split('\n').map(x => x.trim()).filter(Boolean))];
  const v = await MOD.janela({ titulo: it ? 'Editar item do checklist' : 'Novo item do checklist', botao: it ? 'Salvar' : 'Incluir',
    valores: it ? { ...it, opcoes: (it.opcoes || []).join('\n') } : { tipo_resposta: 'texto', foto: 'nao', secao: its.length ? its[its.length - 1].secao || '' : '' },
    campos: [
      { k: 'texto', rot: 'Item ou pergunta', tipo: 'textarea', ob: true, inteiro: true },
      { k: 'tipo_resposta', rot: 'Tipo de resposta', tipo: 'select', op: Object.entries(CHECK.TIPOS) },
      { k: 'foto', rot: 'Foto', tipo: 'select', op: Object.entries(CHECK.FOTO) },
      { k: 'opcoes', rot: 'Opções de resposta', tipo: 'textarea', inteiro: true, dica: 'Uma por linha, no mínimo duas.' },
      { k: 'secao', rot: 'Seção', dica: 'Itens da mesma seção ficam juntos. Em branco, sem seção.', attrs: 'list="ck-secoes"' },
      { k: 'referencia', rot: 'Referência da norma', attrs: 'placeholder="Ex.: NR-12, 12.5.1"' },
      { k: 'obrigatorio', rot: 'Obrigatório', tipo: 'check', inteiro: true, texto: 'A inspeção só pode ser finalizada com este item respondido' }
    ],
    html: `<datalist id="ck-secoes">${[...new Set(its.map(x => x.secao).filter(Boolean))].map(s => `<option value="${esc(s)}">`).join('')}</datalist>`,
    aoAbrir: d => {
      const t = d.querySelector('#j-tipo_resposta');
      const ver = () => {
        d.querySelector('#j-opcoes').closest('.campo').hidden = !CHECK.temOpcoes(t.value);
        d.querySelector('#j-foto').closest('.campo').hidden = t.value === 'foto';
      };
      t.onchange = ver; ver();
    },
    validar: v => CHECK.temOpcoes(v.tipo_resposta) && linhas(v.opcoes).length < 2 ? 'Escreva pelo menos duas opções, uma por linha.' : ''
  });
  if (!v) return null;
  return { ...v, opcoes: CHECK.temOpcoes(v.tipo_resposta) ? linhas(v.opcoes) : [], foto: v.tipo_resposta === 'foto' ? 'nao' : v.foto };
}
function desenharChecklists() {
  const el = document.getElementById('checklists');
  if (aoMudar) aoMudar();
  el.innerHTML = grupos.map(([g, nome]) => { const ms = ckModelos.filter(m => m.grupo === g).sort((a, b) => b.ativo - a.ativo || a.ordem - b.ordem); return ms.length ? `<div class="secao-t" ${grupos.length > 1 ? '' : 'hidden'}>${nome} <span style="font-weight:400;text-transform:none;letter-spacing:0">· ${ms.filter(m => m.ativo).length} ativo(s)</span></div>` + ms.map(m => {
    const its = ckItens.filter(i => i.modelo_id === m.id && i.ativo);
    return `<details class="sst-card" data-m="${m.id}" style="margin-bottom:10px;${m.ativo ? '' : 'opacity:.55'}">
      <summary style="padding:12px 16px;cursor:pointer;display:flex;gap:10px;align-items:center"><b style="color:var(--azul)">${esc(m.nr)}</b><span style="flex:1">${esc(m.titulo)}</span><span style="font-size:12px;color:var(--cinza)">${its.length} itens${m.ativo ? '' : ' · desativado'}</span></summary>
      <div style="padding:0 16px 14px">
        <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">
          <input data-c="nr" value="${esc(m.nr)}" style="width:110px;padding:7px 9px;border:1px solid #cfd5dd;border-radius:6px;font:inherit;font-size:13px">
          <input data-c="titulo" value="${esc(m.titulo)}" style="flex:1;min-width:220px;padding:7px 9px;border:1px solid #cfd5dd;border-radius:6px;font:inherit;font-size:13px">
          <button class="btn pequeno ${m.ativo ? 'perigo' : ''}" data-op="ativo">${m.ativo ? 'Desativar checklist' : 'Reativar'}</button>
        </div>
        ${its.map((i, n) => {
          const s = i.secao || '', ant = n ? its[n - 1].secao || '' : '', prox = n < its.length - 1 ? its[n + 1].secao || '' : null;
          const marcas = [i.tipo_resposta !== 'conformidade' && CHECK.TIPOS[i.tipo_resposta], i.obrigatorio && 'Obrigatório', i.foto !== 'nao' && 'Foto ' + CHECK.FOTO[i.foto].toLowerCase(), i.referencia].filter(Boolean);
          return `${s && (!n || s !== ant) ? `<div class="ck-sec">${esc(s)}<span><button class="btn pequeno" data-op="sec-sobe" data-s="${esc(s)}" title="Subir seção" ${n ? '' : 'disabled'}>${SST.ic('chevron-up', 13)}</button>
            <button class="btn pequeno" data-op="sec-desce" data-s="${esc(s)}" title="Descer seção" ${its.slice(n).some(x => (x.secao || '') !== s) ? '' : 'disabled'}>${SST.ic('chevron-down', 13)}</button></span></div>` : ''}
          <div class="ck-item" data-i="${i.id}"><span class="ck-n">${n + 1}</span>
          <div style="flex:1;min-width:0"><input data-ci="texto" value="${esc(i.texto)}" title="${esc(i.texto)}">${marcas.length ? `<div class="ck-marcas">${marcas.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}</div>
          <button class="btn pequeno" data-op="editar" title="Editar item">${SST.ic('pencil', 13)}</button>
          <button class="btn pequeno" data-op="sobe" title="Subir" ${n && s === ant ? '' : 'disabled'}>${SST.ic('chevron-up', 13)}</button>
          <button class="btn pequeno" data-op="desce" title="Descer" ${s === prox ? '' : 'disabled'}>${SST.ic('chevron-down', 13)}</button>
          <button class="btn pequeno perigo" data-op="rem" title="Remover">${SST.ic('trash-2', 13)}</button></div>`; }).join('')}
        <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap"><input data-novo placeholder="Novo item de conformidade (C, NC, NA)" style="flex:1;min-width:200px;padding:7px 9px;border:1px solid #cfd5dd;border-radius:6px;font:inherit;font-size:13px"><button class="btn pequeno" data-op="add">Incluir</button>
          <button class="btn pequeno" data-op="completo">${SST.ic('plus', 13)}<span>Outro tipo de item</span></button></div>
      </div></details>`;
  }).join('') : ''; }).join('') || '<div class="sst-card vazio-p">Nenhum checklist. Inclua da biblioteca ou crie um novo.</div>';
  el.querySelectorAll('details').forEach(d => {
    const m = ckModelos.find(x => x.id === d.dataset.m);
    d.querySelectorAll('[data-c]').forEach(inp => inp.onchange = async () => {
      const v = inp.value.trim(); if (!v) { inp.value = m[inp.dataset.c]; return; }
      const { error } = await sb.from('checklist_modelos').update({ [inp.dataset.c]: v }).eq('id', m.id);
      if (error) return toast(traduzErro(error), 'erro');
      m[inp.dataset.c] = v; toast('Checklist atualizado.', 'ok'); const aberto = d.open; desenharChecklists(); document.querySelector(`details[data-m="${m.id}"]`).open = aberto;
    });
    d.querySelectorAll('[data-ci]').forEach(inp => inp.onchange = async () => {
      const it = ckItens.find(x => x.id === inp.closest('[data-i]').dataset.i), v = inp.value.trim();
      if (!v) { inp.value = it.texto; return; }
      const { error } = await sb.from('checklist_itens').update({ texto: v }).eq('id', it.id);
      if (error) return toast(traduzErro(error), 'erro');
      it.texto = v; toast('Item atualizado.', 'ok');
    });
    const novo = d.querySelector('[data-novo]');
    novo.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); d.querySelector('[data-op=add]').click(); } };
    d.querySelectorAll('[data-op]').forEach(b => b.onclick = async e => {
      e.preventDefault();
      const its = ckItens.filter(i => i.modelo_id === m.id && i.ativo);
      const it = b.closest('[data-i]') && ckItens.find(x => x.id === b.closest('[data-i]').dataset.i);
      try {
        if (b.dataset.op === 'ativo') { const { error } = await sb.from('checklist_modelos').update({ ativo: !m.ativo }).eq('id', m.id); if (error) throw error; m.ativo = !m.ativo; }
        if (b.dataset.op === 'add') {
          const t = novo.value.trim(); if (!t) return novo.focus();
          await incluirItem(m, { texto: t, secao: its.length ? its[its.length - 1].secao || '' : '' });
        }
        if (b.dataset.op === 'completo' || b.dataset.op === 'editar') {
          const v = await janelaItem(its, it); if (!v) return;
          if (it) {
            const { error } = await sb.from('checklist_itens').update(v).eq('id', it.id); if (error) throw error;
            Object.assign(it, v); await ordenar(porSecao(its)); toast('Item atualizado.', 'ok');
          } else await incluirItem(m, v);
        }
        if (/^sec-/.test(b.dataset.op)) {
          const ss = [...new Set(its.map(x => x.secao || ''))], k = ss.indexOf(b.dataset.s), k2 = k + (b.dataset.op === 'sec-sobe' ? -1 : 1);
          [ss[k], ss[k2]] = [ss[k2], ss[k]];
          await ordenar(ss.flatMap(s => its.filter(x => (x.secao || '') === s)));
        }
        if (b.dataset.op === 'rem') { if (!confirm('Remover este item do checklist?')) return; const { error } = await sb.from('checklist_itens').update({ ativo: false }).eq('id', it.id); if (error) throw error; it.ativo = false; }
        if (b.dataset.op === 'sobe' || b.dataset.op === 'desce') {
          const l = [...its], k = l.indexOf(it), k2 = k + (b.dataset.op === 'sobe' ? -1 : 1);
          [l[k], l[k2]] = [l[k2], l[k]];
          await ordenar(l);
        }
        desenharChecklists(); const dd = document.querySelector(`details[data-m="${m.id}"]`); dd.open = true; if (b.dataset.op === 'add') dd.querySelector('[data-novo]').focus();
      } catch (er) { toast(traduzErro(er), 'erro'); }
    });
  });
}
async function novo() {
  const v = await MOD.janela({ titulo: 'Novo checklist', botao: 'Criar', valores: { grupo: grupos[0][0] },
    campos: [
      ...(grupos.length > 1 ? [{ k: 'grupo', rot: 'Onde aparece', tipo: 'select', op: grupos },
        { k: 'nr', rot: 'Norma', dica: 'Ex.: NR-35. Só é obrigatória nas inspeções de NR.' }] : []),
      { k: 'titulo', rot: 'Título', ob: true, inteiro: true, attrs: 'placeholder="Ex.: Trabalho em altura" maxlength="120"' }
    ],
    validar: o => (o.grupo || grupos[0][0]) === 'nr' && !o.nr && 'Preencha a norma (ex.: NR-35).' });
  if (!v) return;
  const grupo = v.grupo || grupos[0][0];
  const { data, error } = await sb.from('checklist_modelos').insert({ grupo, nr: (v.nr || '').toUpperCase() || PADRAO_NR[grupo], titulo: v.titulo, ordem: ckModelos.length ? Math.max(...ckModelos.map(m => m.ordem)) + 1 : 0 }).select().single();
  if (error) return toast(traduzErro(error), 'erro');
  ckModelos.push(data); desenharChecklists(); const d = document.querySelector(`details[data-m="${data.id}"]`); d.open = true; d.querySelector('[data-novo]').focus();
}
// ── Biblioteca: checklists prontos (dados/checklists-padrao.json) ──
async function biblioteca() {
  let bib;
  try { const r = await fetch('dados/checklists-padrao.json?v=20261229i'); if (!r.ok) throw new Error(r.status); bib = (await r.json()).filter(doGrupo); }
  catch (e) { return toast('Não foi possível abrir a biblioteca de checklists.', 'erro'); }
  const tem = new Set(ckModelos.map(m => m.codigo).filter(Boolean));
  const faltam = bib.filter(c => !tem.has(c.codigo)), nrs = new Set(faltam.map(c => c.nr));
  if (!faltam.length) return toast('Todos os checklists da biblioteca já foram incluídos.', 'ok');
  const antigos = ckModelos.filter(m => m.ativo && !m.codigo && nrs.has(m.nr));
  const linha = (attr, t, sub, on) => `<label class="bib-l"><input type="checkbox" ${attr} ${on ? 'checked' : ''}><span>${t}<small>${sub}</small></span></label>`;
  const bloco = (nome, l) => l.length ? `<div class="secao-t">${nome}</div>${l.map(c => linha(`data-bib="${c.codigo}"`, `${c.grupo === 'nr' ? `<b>${esc(c.nr)}</b> — ` : ''}${esc(c.titulo)}`, `${c.itens.length} itens${c.conferir ? ` · ${c.conferir} com número de norma a conferir` : ''}`, true)).join('')}` : '';
  let marcados = [], desativar = [];
  const ok = await MOD.janela({ titulo: 'Biblioteca de checklists', largo: true, botao: 'Incluir marcados', campos: [],
    html: `<p style="margin:0 0 8px;font-size:13px">Marque o que entra na plataforma. Depois de incluído, cada checklist pode ser editado aqui.</p>
      <button type="button" class="btn pequeno" id="bib-todos">Desmarcar todos</button>
      ${grupos.map(([g, nome]) => bloco(nome, faltam.filter(c => c.grupo === g))).join('')}
      ${antigos.length ? `<div class="secao-t">Desativar os checklists atuais das mesmas normas</div><p style="margin:0 0 4px;font-size:12.5px;color:var(--cinza)">Evita dois checklists para a mesma norma. Nada é apagado: dá para reativar, e as inspeções feitas não mudam.</p>${antigos.map(m => linha(`data-ant="${m.id}"`, `<b>${esc(m.nr)}</b> — ${esc(m.titulo)}`, `${ckItens.filter(i => i.modelo_id === m.id && i.ativo).length} itens`, true)).join('')}` : ''}`,
    aoAbrir: d => { const b = d.querySelector('#bib-todos'); b.onclick = () => { const l = [...d.querySelectorAll('[data-bib]')], on = !l.some(x => x.checked); l.forEach(x => x.checked = on); b.textContent = on ? 'Desmarcar todos' : 'Marcar todos'; }; },
    validar: (_, d) => { marcados = [...d.querySelectorAll('[data-bib]:checked')].map(x => x.dataset.bib); desativar = [...d.querySelectorAll('[data-ant]:checked')].map(x => x.dataset.ant); return !marcados.length && 'Marque pelo menos um checklist.'; } });
  if (!ok) return;
  const b = $('ck-bib'); b.disabled = true;
  try {
    const esc_ = faltam.filter(c => marcados.includes(c.codigo));
    // entra desativado e só é ativado com os itens gravados: se algo falhar, não aparece checklist pela metade
    const m = await sb.from('checklist_modelos').insert(esc_.map(c => ({ codigo: c.codigo, grupo: c.grupo, nr: c.nr, titulo: c.titulo, aplicacao: c.aplicacao, ordem: c.ordem, ativo: false }))).select();
    if (m.error) throw m.error;
    const id = Object.fromEntries(m.data.map(x => [x.codigo, x.id]));
    const i = await sb.from('checklist_itens').insert(esc_.flatMap(c => c.itens.map((x, n) => ({ ...x, modelo_id: id[c.codigo], ordem: n }))));
    if (i.error) { await sb.from('checklist_modelos').update({ codigo: '' }).in('id', Object.values(id)); throw i.error; }
    const a = await sb.from('checklist_modelos').update({ ativo: true }).in('id', Object.values(id)); if (a.error) throw a.error;
    // só desativa o antigo se a norma dele entrou
    const saem = antigos.filter(x => desativar.includes(x.id) && esc_.some(c => c.nr === x.nr)).map(x => x.id);
    if (saem.length) { const s = await sb.from('checklist_modelos').update({ ativo: false }).in('id', saem); if (s.error) throw s.error; }
    toast(`${esc_.length} checklist(s) incluído(s)${saem.length ? ` e ${saem.length} antigo(s) desativado(s)` : ''}.`, 'ok', 5000);
  } catch (e) { toast('Biblioteca: ' + traduzErro(e), 'erro', 7000); }
  b.disabled = false;
  await carregarChecklists().catch(e => toast(traduzErro(e), 'erro'));
}

  // so: mostra só um grupo; mudou: chamada a cada alteração
  async function iniciar({ so, mudou } = {}) {
    if (so) grupos = GRUPOS.filter(g => g[0] === so);
    aoMudar = mudou;
    $('ck-novo').onclick = novo; $('ck-bib').onclick = biblioteca;
    await carregarChecklists();
  }
  return { iniciar };
})();
