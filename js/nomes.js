/* =====================================================================
   Nomes em lista suspensa: quem faz a ação, gerente local e técnico de segurança.
   Quem tem usuário no iSafe aparece com o nome do cadastro de Usuários, sem precisar entrar na lista.
   Quem faz a ação = usuários ativos + técnicos + gestores + lista "Responsáveis pelas ações".
   O mesmo nome nunca é digitado duas vezes, então não surgem grafias diferentes da mesma pessoa.
   Nome novo entra pela própria tela e fica gravado. Corrigir, tirar e unificar é com o Administrador, em Configurações.
   ===================================================================== */
window.NOMES = (function () {
  const { sb, esc } = SST;
  const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.\s]+/g, ' ').trim();
  const limpo = t => String(t || '').replace(/\s+/g, ' ').trim();
  const partes = t => [...new Set(String(t || '').split(/\s*[/,;+\n]\s*|\s+e\s+/i).map(x => limpo(x.replace(/^\s*(-|\d+\s*[.)-])\s*/, ''))).filter(Boolean))];
  let L = { responsavel: [], gerente: [], tecnico: [] };

  async function carregar() {
    const [o, t, g, u] = await Promise.all([
      sb.from('opcoes_lista').select('lista,texto').eq('ativo', true).in('lista', ['responsavel', 'gerente']),
      sb.from('tecnicos').select('nome').eq('ativo', true),
      sb.from('gestores').select('nome').eq('ativo', true),
      sb.from('equipe').select('nome').eq('situacao', 'ativo')
    ]);
    const e = [o, t, g, u].find(x => x.error); if (e) throw e.error;
    const de = k => o.data.filter(x => x.lista === k).map(x => x.texto), nomes = x => x.data.map(y => limpo(y.nome)).filter(Boolean);
    const unir = l => [...new Map(l.reverse().map(n => [norm(n), n])).values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    L = { responsavel: unir([...de('responsavel'), ...nomes(g), ...nomes(t), ...nomes(u)]), gerente: unir(de('gerente')), tecnico: unir(nomes(t)) };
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
  // Ao cadastrar nome, sugere os funcionários, para sair completo e com a grafia certa
  async function sugerirFuncionarios(d) {
    if (!window.FUNC) return; const l = await FUNC.lista(); if (!l.length || !d.isConnected) return;
    const dl = document.createElement('datalist'); dl.id = 'dl-func'; dl.innerHTML = l.map(p => `<option value="${esc(FUNC.titulo(p.nome))}">${esc(p.funcao)}</option>`).join('');
    d.appendChild(dl); d.querySelector('#j-nome').setAttribute('list', 'dl-func');
  }
  async function incluir(k, sugestao = '') {
    const v = await MOD.janela({ titulo: k === 'gerente' ? 'Cadastrar gerente' : 'Cadastrar responsável', botao: 'Cadastrar', aoAbrir: sugerirFuncionarios, valores: { nome: sugestao },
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
  // Gestor novo pela própria tela (inspeções e plano dos gestores). Devolve o cadastro criado, ou null
  async function novoGestor(gestores) {
    const nomes = gestores.filter(g => g.ativo).map(g => g.nome);
    const v = await MOD.janela({ titulo: 'Cadastrar responsável', botao: 'Cadastrar', aoAbrir: sugerirFuncionarios,
      campos: [{ k: 'nome', rot: 'Nome completo da pessoa, ou o setor', ob: true, inteiro: true, attrs: 'maxlength="80"' }, { k: 'cargo', rot: 'Cargo / área', inteiro: true, attrs: 'maxlength="80"' }],
      validar: x => { const n = limpo(x.nome), ja = nomes.find(y => norm(y) === norm(n)), s = ja ? '' : parecido(n, nomes);
        if (partes(n).length > 1) return 'Cadastre um nome de cada vez, sem barra, vírgula ou “e”.';
        if (ja) return `“${ja}” já está na lista.`;
        return s && !confirm(`Já existe “${s}” na lista. “${n}” é outra pessoa?\n\nOK cadastra o nome novo. Cancelar volta.`) ? `Se for a mesma pessoa, escolha “${s}” na lista.` : ''; } });
    if (!v) return null;
    const { data, error } = await sb.from('gestores').insert({ nome: limpo(v.nome), cargo: limpo(v.cargo) }).select().single();
    if (error) { SST.toast(SST.traduzErro(error), 'erro'); return null; }
    gestores.push(data); gestores.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return data;
  }

  const opcoes = (k, fora = []) => L[k].filter(n => !fora.includes(n)).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
    + (k === 'tecnico' ? '' : '<option value="+">+ Cadastrar nome novo…</option>');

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
  // Seletor de gestor dentro de uma janela, com "+ Cadastrar nome novo…": cadastra e já deixa escolhido em todos os seletores abertos
  function gestorNaJanela(lista) {
    function aoCadastrar(d) {
      d.addEventListener('focusin', e => { if (e.target.matches('select')) e.target.dataset.antes = e.target.value; });
      d.addEventListener('change', async e => {
        const s = e.target; if (!s.matches('select') || s.value !== '+') return;
        s.value = s.dataset.antes && s.dataset.antes !== '+' ? s.dataset.antes : '';
        const g = await novoGestor(lista()); if (!g) return;
        d.querySelectorAll('select').forEach(x => { const m = [...x.options].find(o => o.value === '+'); if (m) m.before(new Option(g.nome, g.id)); });
        s.value = g.id; s.dataset.antes = g.id;
      });
    }
    return { NOVO: [['+', '+ Cadastrar nome novo…']], aoCadastrar };
  }
  return { carregar, preparar, por, campo, ler, partes, parecido, problema, incluir, novoGestor, gestorNaJanela, norm, limpo, get listas() { return L; } };
})();
