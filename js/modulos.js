// Utilidades comuns dos módulos (EPI, Inspeções, Extintores, eSocial)
window.MOD = (function () {
  const { esc } = SST;

  // Abas: <div class="abas"><button data-aba="x">… e <section class="aba" id="aba-x">
  function abas(raiz, aoTrocar) {
    const bts = [...raiz.querySelectorAll('[data-aba]')];
    const mostrar = k => {
      bts.forEach(b => b.classList.toggle('ativa', b.dataset.aba === k));
      document.querySelectorAll('section.aba').forEach(s => s.hidden = s.id !== 'aba-' + k);
      if (location.hash.slice(1) !== k) history.replaceState(null, '', '#' + k);
      if (aoTrocar) aoTrocar(k);
    };
    bts.forEach(b => b.onclick = () => mostrar(b.dataset.aba));
    const ini = location.hash.slice(1);
    mostrar(bts.some(b => b.dataset.aba === ini) ? ini : bts[0].dataset.aba);
    window.addEventListener('hashchange', () => { const k = location.hash.slice(1); if (bts.some(b => b.dataset.aba === k)) mostrar(k); });
    return mostrar;
  }

  // Janela de cadastro. campos: [{k, rot, tipo, op, ob, dica, inteiro, valor, attrs}]
  // Devolve os valores ou null se cancelar.
  function janela({ titulo, campos, valores = {}, botao = 'Salvar', largo = false, html = '', aoAbrir, validar }) {
    return new Promise(res => {
      const d = document.createElement('dialog');
      d.className = 'dlg' + (largo ? ' largo' : '');
      const campo = c => {
        const v = valores[c.k] ?? c.valor ?? '';
        const id = 'j-' + c.k;
        let inp;
        if (c.tipo === 'select') inp = `<select id="${id}" ${c.attrs || ''}>${(c.op || []).map(o => { const [val, t] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`;
        else if (c.tipo === 'textarea') inp = `<textarea id="${id}" ${c.attrs || ''}>${esc(v)}</textarea>`;
        else if (c.tipo === 'check') inp = `<label style="display:flex;gap:8px;align-items:center;font-size:13px;font-weight:normal"><input type="checkbox" id="${id}" ${v ? 'checked' : ''} style="width:auto"> ${esc(c.texto || '')}</label>`;
        else inp = `<input id="${id}" type="${c.tipo || 'text'}" value="${esc(v)}" ${c.attrs || ''}>`;
        return `<div class="campo ${c.inteiro ? 'inteiro' : ''}"><label for="${id}">${esc(c.rot)}${c.ob ? ' *' : ''}</label>${inp}${c.dica ? `<small>${c.dica}</small>` : ''}</div>`;
      };
      d.innerHTML = `<form method="dialog">
        <div class="dlg-cab"><h3>${esc(titulo)}</h3><button type="button" value="x" aria-label="Fechar">${SST.ic('x', 18)}</button></div>
        <div class="dlg-corpo"><div class="grade">${(campos || []).map(campo).join('')}</div>${html}</div>
        <div class="dlg-rod"><button type="button" class="btn" value="x">Cancelar</button><button type="submit" class="btn primario" value="ok">${esc(botao)}</button></div>
      </form>`;
      document.body.appendChild(d);
      const fechar = v => { d.close(); d.remove(); res(v); };
      d.querySelectorAll('button[value=x]').forEach(b => b.onclick = () => fechar(null));
      d.addEventListener('cancel', e => { e.preventDefault(); fechar(null); });
      d.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const out = {};
        (campos || []).forEach(c => {
          const el = d.querySelector('#j-' + c.k);
          out[c.k] = c.tipo === 'check' ? el.checked : el.value.trim();
        });
        for (const c of campos || []) if (c.ob && !out[c.k]) { SST.toast(`Preencha: ${c.rot}.`, 'erro'); d.querySelector('#j-' + c.k).focus(); return; }
        if (validar) { const msg = await validar(out, d); if (msg) { SST.toast(msg, 'erro', 5000); return; } }
        fechar(out);
      };
      d.showModal();
      if (aoAbrir) aoAbrir(d);
      const pri = d.querySelector('.dlg-corpo input, .dlg-corpo select, .dlg-corpo textarea'); if (pri) pri.focus();
    });
  }

  function mascaraData(el) {
    el.addEventListener('input', () => {
      let v = el.value.replace(/\D/g, '').slice(0, 8);
      if (v.length >= 5) v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4);
      else if (v.length >= 3) v = v.slice(0, 2) + '/' + v.slice(2);
      el.value = v;
    });
  }
  function diasAte(iso) {
    if (!iso) return null;
    const h = new Date(SST.hojeISO() + 'T00:00:00'), d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    return Math.round((d - h) / 864e5);
  }
  function somarDias(iso, n) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function mesAno(iso) { const m = /^(\d{4})-(\d{2})/.exec(iso || ''); return m ? `${m[2]}/${m[1]}` : ''; }
  // "03/2026", "3/26", "2026-03" → "2026-03-01"
  function isoMesAno(txt) {
    const t = String(txt || '').trim();
    let m = t.match(/^(\d{4})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-01`;
    m = t.match(/^(\d{1,2})\s*[\/\-\.]\s*(\d{2,4})$/); if (!m) return SST.dataISO(t);
    let y = m[2]; if (y.length === 2) y = '20' + y;
    if (+m[1] < 1 || +m[1] > 12) return null;
    return `${y}-${m[1].padStart(2, '0')}-01`;
  }
  // Situação de um prazo: vencido / vence em breve / em dia
  function prazo(iso, aviso = 30) {
    const d = diasAte(iso);
    if (d === null) return { cls: 'neutro', txt: 'sem data', d };
    if (d < 0) return { cls: 'ruim', txt: `vencido há ${-d} dia(s)`, d };
    if (d <= aviso) return { cls: 'aviso', txt: d === 0 ? 'vence hoje' : `vence em ${d} dia(s)`, d };
    return { cls: 'ok', txt: 'em dia', d };
  }
  function csv(nome, cab, linhas) {
    const q = v => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + [cab.map(q).join(';'), ...linhas.map(l => l.map(q).join(';'))].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = nome; a.click();
  }
  function baixar(nome, conteudo, tipo) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo || 'text/plain;charset=utf-8' }));
    a.download = nome; a.click();
  }
  const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  function cpfValido(c) {
    c = String(c || '').replace(/\D/g, '');
    if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
    for (let t = 9; t < 11; t++) {
      let s = 0; for (let i = 0; i < t; i++) s += +c[i] * (t + 1 - i);
      if (((s * 10) % 11) % 10 !== +c[t]) return false;
    }
    return true;
  }
  const fmtCpf = c => { c = String(c || '').replace(/\D/g, ''); return c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c; };

  // Campo de busca com sugestões. itens(): [{id, t, s}]
  function buscaSugestao(input, itens, aoEscolher, { livre = false } = {}) {   // livre: aceita texto que não está na lista
    const valor = () => 'value' in input ? input.value : input.textContent;
    const box = document.createElement('div'); box.className = 'lista'; box.hidden = true;
    input.parentNode.classList.add('busca-sug'); input.parentNode.appendChild(box);
    let sel = livre ? -1 : 0, atuais = [];
    const desenhar = () => {
      const termos = norm(valor()).split(/\s+/).filter(Boolean);
      atuais = itens().filter(i => termos.every(t => norm(i.t + ' ' + (i.s || '')).includes(t))).slice(0, 30);
      box.innerHTML = atuais.map((i, n) => `<div data-n="${n}" class="${n === sel ? 'sel' : ''}">${esc(i.t)}${i.s ? `<small>${esc(i.s)}</small>` : ''}</div>`).join('') || '<div style="color:var(--cinza);cursor:default">Nenhum resultado</div>';
      box.hidden = livre && !atuais.length;
      box.querySelectorAll('[data-n]').forEach(d => d.onmousedown = e => { e.preventDefault(); escolher(+d.dataset.n); });
    };
    const escolher = n => { const i = atuais[n]; if (!i) return; box.hidden = true; aoEscolher(i); };
    input.addEventListener('input', e => { if (e.isTrusted === false && livre) return; sel = livre ? -1 : 0; desenhar(); });
    input.addEventListener('focus', desenhar);
    input.addEventListener('blur', () => setTimeout(() => box.hidden = true, 150));
    input.addEventListener('keydown', e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, atuais.length - 1); desenhar(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); desenhar(); e.preventDefault(); }
      if (e.key === 'Enter') { if (livre && sel < 0) { box.hidden = true; e.preventDefault(); return; } escolher(sel); e.preventDefault(); }
    });
  }

  // Quadro de assinatura com o dedo ou o mouse
  function quadroAssinatura(canvas) {
    const ctx = canvas.getContext('2d');
    let desenhando = false, vazio = true;
    const ajustar = () => {
      const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      canvas.width = r.width * dpr; canvas.height = r.height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827';
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, r.width, r.height);
      vazio = true;
    };
    const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', e => { desenhando = true; canvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); });
    canvas.addEventListener('pointermove', e => { if (!desenhando) return; ctx.lineTo(...pos(e)); ctx.stroke(); vazio = false; });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => canvas.addEventListener(t, () => desenhando = false));
    setTimeout(ajustar, 30);
    return {
      limpar: ajustar,
      vazio: () => vazio,
      png: () => new Promise(ok => canvas.toBlob(ok, 'image/png'))
    };
  }

  // Transferir relatório(s) ou inspeção para outro responsável
  // itens: [{id, numero, responsavel}]; tipo: 'relatorio' | 'inspecao'
  async function transferir(itens, tipo = 'relatorio') {
    // relatório e inspeção não vão para quem só vê a Gestão; verificação do Comitê, só para o Comitê
    const todos = await SST.usuariosAtivos();
    const pode = u => tipo === 'comite' ? u.comite || u.papel === 'admin' : u.papel !== 'gestor';
    const atuais = new Set(itens.map(i => i.responsavel));
    const nomeDe = id => { const u = todos.find(x => x.id === id); return u ? (u.nome || u.email) : '—'; };
    const v = await janela({
      titulo: itens.length === 1 ? `Transferir ${itens[0].numero}` : `Transferir ${itens.length} relatórios`,
      botao: 'Transferir',
      campos: [
        { k: 'novo', rot: 'Novo responsável', tipo: 'select', ob: true, inteiro: true,
          op: [['', 'Escolha…'], ...todos.filter(u => pode(u) && !(atuais.size === 1 && atuais.has(u.id))).map(u => [u.id, (u.nome || u.email) + (u.papel === 'admin' ? ' (Administrador)' : '')])] },
        { k: 'motivo', rot: 'Motivo (fica no histórico)', inteiro: true, attrs: 'maxlength="200" placeholder="Ex.: técnico mudou de unidade, férias"' }
      ],
      html: `<p style="font-size:12.5px;color:var(--cinza);margin:4px 0 0">Hoje com: <b>${esc([...atuais].map(nomeDe).join(', '))}</b>. O novo responsável passa a ver e editar${tipo === 'relatorio' ? ' (o 5 Porquês ligado à NIAT vai junto)' : ''}; quem transferiu deixa de ver, a menos que seja Administrador.</p>`
    });
    if (!v) return null;
    const { error } = tipo !== 'relatorio'
      ? await SST.sb.rpc('transferir_inspecao', { p_id: itens[0].id, p_novo: v.novo, p_motivo: v.motivo })
      : await SST.sb.rpc('transferir_relatorios', { p_ids: itens.map(i => i.id), p_novo: v.novo, p_motivo: v.motivo });
    if (error) { SST.toast(SST.traduzErro(error), 'erro', 6000); return null; }
    SST.toast(`Transferido para ${nomeDe(v.novo)}.`, 'ok', 4000);
    return { novo: v.novo, nome: nomeDe(v.novo) };
  }

  // Botão "Transferir" nos formulários de NIAT e 5 Porquês
  async function botaoTransferir(btn, registro, perfil, antesDe) {
    if (!registro.id) { btn.hidden = true; return; }
    const { data } = await SST.sb.from('relatorios').select('id,numero,tipo,responsavel,niat_id').eq('id', registro.id).maybeSingle();
    if (!data) { btn.hidden = true; return; }
    const pode = perfil.papel === 'admin' || data.responsavel === perfil.id;
    btn.hidden = !pode;
    const filho = data.tipo === '5pq' && data.niat_id;
    btn.disabled = !!filho;
    btn.title = filho ? 'Este 5 Porquês segue a NIAT de origem. Transfira a NIAT.' : 'Passar este relatório para outro responsável';
    btn.onclick = async () => {
      if (antesDe && !(await antesDe())) return;
      const r = await transferir([data], 'relatorio');
      if (!r) return;
      if (perfil.papel !== 'admin') { setTimeout(() => location.href = 'relatorios.html', 1200); return; }
      // a transferência grava o relatório: recarrega para seguir na versão atual
      setTimeout(() => location.reload(), 1200);
    };
  }

  return { transferir, botaoTransferir, abas, janela, mascaraData, diasAte, somarDias, mesAno, isoMesAno, prazo, csv, baixar, norm, cpfValido, fmtCpf, buscaSugestao, quadroAssinatura };
})();
