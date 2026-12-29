// Configurações: listas de nomes e unificação das grafias que já estão nos relatórios (usa js/nomes.js)
window.NOMESCFG = (function () {
  const { sb, esc, toast, traduzErro } = SST, $ = id => document.getElementById(id);
  const ROT = { responsavel: 'Responsável pela ação', gerente: 'Gerente local', tecnico: 'Técnico de segurança' };
  let listas = {}, usos = [];

  async function carregar() {
    await NOMES.carregar();
    const [l, r] = await Promise.all([
      sb.from('opcoes_lista').select('id,lista,texto').eq('ativo', true).in('lista', Object.keys(SST.LISTAS_NOMES)),
      SST.todasLinhas(() => sb.from('relatorios').select('id,tipo,numero,dados'))]);
    if (l.error || r.error) throw l.error || r.error;
    listas = Object.fromEntries(Object.keys(SST.LISTAS_NOMES).map(k => [k, l.data.filter(x => x.lista === k).sort((a, b) => a.texto.localeCompare(b.texto, 'pt-BR'))]));
    // cada nome gravado, com os relatórios em que aparece
    const m = {}, por = (k, n, num) => { if (!n) return; const c = k + '|' + n; (m[c] = m[c] || { k, n, nums: [] }).nums.push(num); };
    r.data.forEach(x => { const d = x.dados || {}, c = d.campos || {};
      (x.tipo === 'niat' ? (d.acoes || []).map(a => a.quem) : (d.cadeias || []).flat().map(a => a.resp)).forEach(q => NOMES.partes(q).forEach(n => por('responsavel', n, x.numero)));
      por('gerente', NOMES.limpo(c.gerente), x.numero); por('tecnico', NOMES.limpo(c.tecnico), x.numero); });
    usos = Object.values(m);
    desenhar();
  }
  const unificar = async (k, de, para) => { const { data, error } = await sb.rpc('unificar_nomes', { p_campo: k, p_de: de, p_para: para }); if (error) throw error; return data; };

  function desenhar() {
    $('nomes').innerHTML = Object.entries(SST.LISTAS_NOMES).map(([k, rot]) => `<section class="sst-card grupo" data-n="${k}">
      <div class="grupo-cab"><span class="titulo-lista">${esc(rot)}<span class="qtd">${listas[k].length} ${listas[k].length === 1 ? 'nome' : 'nomes'}</span></span></div>
      <div class="itens">${listas[k].map(x => `<div class="item" data-o="${x.id}"><span class="marca" style="border-radius:50%"></span><input value="${esc(x.texto)}" aria-label="Nome" maxlength="80">
        <button data-op="tira" class="rem" title="Tirar da lista">${SST.ic('x', 14)}</button></div>`).join('') || '<div class="sub" style="color:var(--cinza);font-size:12px;padding:6px">Nenhum nome ainda.</div>'}</div>
      ${k === 'responsavel' ? '<div class="sub" style="color:var(--cinza);font-size:12px;padding:4px 6px 8px">Usuários, técnicos e gestores já entram na lista sozinhos, com o nome do cadastro.</div>' : ''}
      <div class="novo-item"><button class="btn pequeno" data-op="nova">${SST.ic('plus', 14)}<span>Incluir nome</span></button></div></section>`).join('');
    $('nomes').querySelectorAll('.item').forEach(li => {
      const k = li.closest('[data-n]').dataset.n, x = listas[k].find(y => y.id === li.dataset.o), inp = li.querySelector('input');
      inp.onkeydown = e => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = x.texto; inp.blur(); } };
      inp.onblur = async () => {
        const v = NOMES.limpo(inp.value); if (v === x.texto) return;
        const p = NOMES.norm(v) === NOMES.norm(x.texto) ? '' : NOMES.problema(v, k);
        if (!v || p) { inp.value = x.texto; return toast(p || 'Para tirar o nome da lista, use o botão x.', 'erro', 5000); }
        try { const { error } = await sb.from('opcoes_lista').update({ texto: v }).eq('id', x.id); if (error) throw error;
          const n = await unificar(k, [x.texto], v); toast(`Nome corrigido${n ? ` também em ${n} relatório(s)` : ''}.`, 'ok'); } catch (e) { toast(traduzErro(e), 'erro'); }
        recarregar();
      };
      li.querySelector('[data-op=tira]').onclick = async () => {
        if (!confirm(`Tirar “${x.texto}” da lista?\n\nOs relatórios que já usam este nome continuam com ele.`)) return;
        const { error } = await sb.from('opcoes_lista').update({ ativo: false }).eq('id', x.id); if (error) return toast(traduzErro(error), 'erro');
        recarregar();
      };
    });
    $('nomes').querySelectorAll('[data-op=nova]').forEach(b => b.onclick = async () => { if (await NOMES.incluir(b.closest('[data-n]').dataset.n)) recarregar(); });

    const fora = usos.filter(u => !NOMES.listas[u.k].includes(u.n)).map(u => ({ ...u, sug: NOMES.parecido(u.n, NOMES.listas[u.k]) }))
      .sort((a, b) => !!b.sug - !!a.sug || a.k.localeCompare(b.k) || a.n.localeCompare(b.n, 'pt-BR'));
    $('nomes-fora').innerHTML = !fora.length ? '<div class="sst-card vazio">Todos os nomes dos relatórios estão na lista.</div>'
      : `<div class="sst-card" style="padding:14px 16px"><p style="margin:0 0 10px;font-size:13px">${fora.length === 1 ? 'Este nome está' : `Estes ${fora.length} nomes estão`} em relatórios, mas fora da lista. Diga quem é cada um e clique em Aplicar. Onde há um nome parecido, ele já vem sugerido: confira.</p>
        <div class="tabela-wrap"><table class="tabela"><thead><tr><th>Como está escrito</th><th>Campo</th><th>Onde</th><th>O que fazer</th></tr></thead><tbody>
        ${fora.map((u, i) => `<tr data-i="${i}"><td><b>${esc(u.n)}</b></td><td>${ROT[u.k]}</td><td title="${esc([...new Set(u.nums)].join(', '))}">${[...new Set(u.nums)].length === 1 ? '1 relatório' : [...new Set(u.nums)].length + ' relatórios'}</td>
          <td><select aria-label="O que fazer com ${esc(u.n)}" style="width:100%;min-width:170px;padding:6px;font:inherit;font-size:13px"><option value="">Decidir depois</option>${u.k === 'tecnico' || NOMES.problema(u.n, u.k) ? '' : '<option value="+">Está certo: incluir na lista</option>'}
          <optgroup label="É a mesma pessoa que">${NOMES.listas[u.k].map(n => `<option value="${esc('=' + n)}" ${n === u.sug ? 'selected' : ''}>${esc(n)}</option>`).join('')}</optgroup></select></td></tr>`).join('')}
        </tbody></table></div><div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn primario" type="button" id="b-unir">Aplicar</button></div></div>`;
    if (fora.length) $('b-unir').onclick = () => aplicar(fora);
  }
  async function aplicar(fora) {
    const esc_ = [...$('nomes-fora').querySelectorAll('tr[data-i]')].map(tr => ({ u: fora[+tr.dataset.i], v: tr.querySelector('select').value })).filter(x => x.v);
    if (!esc_.length) return toast('Escolha o que fazer com pelo menos um nome.', 'erro');
    const troca = esc_.filter(x => x.v !== '+');
    if (!confirm(`${troca.length ? `Trocar nos relatórios:\n${troca.slice(0, 15).map(x => `• ${x.u.n} → ${x.v.slice(1)}`).join('\n')}${troca.length > 15 ? `\ne mais ${troca.length - 15}` : ''}\n\n` : ''}${esc_.length - troca.length ? `Incluir na lista: ${esc_.length - troca.length}\n\n` : ''}As mudanças ficam no Histórico. Continuar?`)) return;
    const b = $('b-unir'); b.disabled = true;
    try {
      const novos = esc_.filter(x => x.v === '+').map(x => ({ lista: x.u.k, texto: x.u.n, ordem: 0 }));
      if (novos.length) { const { error } = await sb.from('opcoes_lista').insert(novos); if (error) throw error; }
      const g = {}; troca.forEach(x => { const c = x.u.k + x.v; (g[c] = g[c] || { k: x.u.k, para: x.v.slice(1), de: [] }).de.push(x.u.n); });
      for (const x of Object.values(g)) await unificar(x.k, x.de, x.para);
      toast('Nomes atualizados.', 'ok');
    } catch (e) { toast(traduzErro(e), 'erro', 6000); }
    recarregar();
  }
  const recarregar = () => carregar().catch(e => toast(traduzErro(e), 'erro'));
  return { carregar };
})();
