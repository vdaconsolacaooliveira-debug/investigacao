/* =====================================================================
   Nomes em lista suspensa: quem faz a ação, gerente local e técnico de segurança.
   Quem faz a ação = lista "Responsáveis pelas ações" (Configurações) + técnicos + gestores ativos.
   O mesmo nome nunca é digitado duas vezes, então não surgem grafias diferentes da mesma pessoa.
   Só o Administrador inclui nome novo, aqui mesmo na lista ou em Configurações.
   ===================================================================== */
window.NOMES = (function () {
  const { sb, esc } = SST;
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.\s]+/g, ' ').trim();
  const limpo = t => String(t || '').replace(/\s+/g, ' ').trim();
  const partes = t => [...new Set(String(t || '').split(/\s*[/,;+\n]\s*|\s+e\s+/i).map(x => limpo(x.replace(/^\s*(-|\d+\s*[.)-])\s*/, ''))).filter(Boolean))];
  let L = { responsavel: [], gerente: [], tecnico: [] }, admin = false;

  async function carregar(ehAdmin) {
    admin = !!ehAdmin;
    const [o, t, g] = await Promise.all([
      sb.from('opcoes_lista').select('lista,texto').eq('ativo', true).in('lista', ['responsavel', 'gerente']),
      sb.from('tecnicos').select('nome').eq('ativo', true),
      sb.from('gestores').select('nome').eq('ativo', true)
    ]);
    const e = [o, t, g].find(x => x.error); if (e) throw e.error;
    const de = k => o.data.filter(x => x.lista === k).map(x => x.texto), nomes = x => x.data.map(y => limpo(y.nome));
    const unir = l => [...new Map(l.reverse().map(n => [norm(n), n])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    L = { responsavel: unir([...de('responsavel'), ...nomes(t), ...nomes(g)]), gerente: unir(de('gerente')), tecnico: unir(nomes(t)) };
    return L;
  }

  // Distância de edição, para perceber "Elizâgela" quando já existe "Elizangela"
  function distancia(a, b) {
    let l = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(n[j - 1] + 1, l[j] + 1, l[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); l = n; }
    return l[b.length];
  }
  // Nome da lista que parece ser a mesma pessoa, ou '' se não há um só candidato
  function parecido(nome, lista) {
    const a = norm(nome), p = a.split(' ')[0];
    const acha = f => { const c = lista.filter(x => f(norm(x))); return c.length === 1 ? c[0] : ''; };
    return acha(b => b === a) || acha(b => b.startsWith(a + ' ') || a.startsWith(b + ' ')) || acha(b => a.length > 4 && distancia(a, b) <= 2)
      || acha(b => p.length > 4 && distancia(p, b.split(' ')[0]) <= 1 && (a === p || !b.includes(' ')))
      || acha(b => { const x = a.split(' '), y = b.split(' '); return x.length > 1 && y.length > 1 && x[0].length > 3 && distancia(x[0], y[0]) <= 1 && x.slice(1).some(z => z.length > 3 && y.slice(1).includes(z)); });
  }
  // Motivo para não aceitar o nome, ou ''
  function problema(nome, k) {
    if (!nome) return 'Escreva o nome.';
    if (k === 'responsavel' && partes(nome).length > 1) return 'Inclua um nome de cada vez, sem barra, vírgula ou “e”.';
    const ja = L[k].find(x => norm(x) === norm(nome));
    return ja ? `“${ja}” já está na lista.` : '';
  }
  async function incluir(k, sugestao = '') {
    const v = await MOD.janela({ titulo: k === 'gerente' ? 'Incluir gerente na lista' : 'Incluir na lista de responsáveis', botao: 'Incluir', valores: { nome: sugestao },
      campos: [{ k: 'nome', rot: k === 'gerente' ? 'Nome completo' : 'Nome completo da pessoa, ou o setor', ob: true, inteiro: true, attrs: 'maxlength="80"' }],
      validar: x => { const n = limpo(x.nome), p = problema(n, k); if (p) return p;
        const s = parecido(n, L[k]); return s && !confirm(`Já existe “${s}” na lista. “${n}” é outra pessoa?\n\nOK inclui o nome novo. Cancelar volta.`) ? `Se for a mesma pessoa, escolha “${s}” na lista.` : ''; } });
    if (!v) return '';
    const texto = limpo(v.nome);
    const { error } = await sb.from('opcoes_lista').insert({ lista: k, texto, ordem: 0 });
    if (error) { SST.toast(SST.traduzErro(error), 'erro'); return ''; }
    L[k] = [...L[k], texto].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return texto;
  }

  const opcoes = (k, fora = []) => L[k].filter(n => !fora.includes(n)).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
    + (k === 'tecnico' ? '' : admin ? '<option value="+">+ Incluir nome novo…</option>' : '<option value="" disabled>Falta alguém? Peça ao Administrador</option>');

  // Campo com um nome só: <select data-f="gerente">
  function preparar(sel, k) {
    const atual = sel.value;
    sel.innerHTML = '<option value=""></option>' + opcoes(k);
    por(sel, atual);
    if (sel.dataset.pronto) return; sel.dataset.pronto = '1';
    let antes = sel.value; sel.addEventListener('focus', () => { antes = sel.value; });
    sel.addEventListener('change', async e => {
      if (sel.value !== '+') { antes = sel.value; return; }
      e.stopImmediatePropagation(); sel.value = antes;
      const n = await incluir(k); if (!n) return;
      preparar(sel, k); por(sel, n); antes = n; sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, true);
  }
  function por(sel, valor) { valor = limpo(valor); const igual = [...sel.options].find(o => o.value && o.value !== '+' && norm(o.value) === norm(valor)); if (!igual) SST.garantirOpcao(sel, valor); sel.value = igual ? igual.value : valor; }

  // Campo que aceita mais de um nome: etiquetas + lista. O valor fica em el.dataset.nomes, no formato "A / B"
  function campo(el, valor) {
    const k = 'responsavel';
    el.classList.add('nomes'); el.contentEditable = 'false';
    const desenhar = ns => {
      el.dataset.nomes = ns.join(' / ');
      el.innerHTML = ns.map((n, i) => `<span class="nome${L[k].includes(n) ? '' : ' fora'}" ${L[k].includes(n) ? '' : 'title="Este nome não está na lista"'}>${esc(n)}<button type="button" data-tira="${i}" aria-label="Tirar ${esc(n)}">${SST.ic('x', 11)}</button></span>`).join('')
        + `<select aria-label="Responsável pela ação"><option value="">${ns.length ? '+ outro' : 'Escolher…'}</option>${opcoes(k, ns)}</select>`;
      const mudar = l => { desenhar(l); el.dispatchEvent(new Event('change', { bubbles: true })); };
      el.querySelectorAll('[data-tira]').forEach(b => b.onclick = () => mudar(ns.filter((_, i) => i !== +b.dataset.tira)));
      const s = el.querySelector('select');
      s.onchange = async e => { e.stopPropagation(); let n = s.value; if (n === '+') { s.value = ''; n = await incluir(k); } if (n) mudar([...new Set([...ns, n])]); };
    };
    desenhar(partes(valor).map(n => L[k].find(x => norm(x) === norm(n)) || n));
  }
  const ler = el => el.dataset.nomes || '';
  return { carregar, preparar, por, campo, ler, partes, parecido, problema, incluir, norm, limpo, get listas() { return L; } };
})();
