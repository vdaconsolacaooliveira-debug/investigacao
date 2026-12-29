/* =====================================================================
   Funcionários: leitura da relação que sai do sistema de folha e busca do nome nos formulários.
   A relação é um arquivo só com várias listas, uma por empregador:
     Cód. Empresa: 2 | Razão Social Empresa: ...      ← começo de cada lista
     160 | NOME | CBO | nº e série da CTPS | nascimento | admissão | cargo
     (o resto do cargo, quando não coube na linha de cima)
     Registros impressos: 32                          ← fim da lista, usado para conferir
   O cabeçalho da página pode se repetir em qualquer ponto; as colunas são achadas pelo título.
   ===================================================================== */
window.FUNC = (function () {
  const norm = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const limpo = t => String(t ?? '').replace(/\s+/g, ' ').trim();
  const COLUNAS = [['codigo', /^cod\.?$|^codigo$|^matricula$/], ['nome', /^nome/], ['cbo', /^cbo$/], ['ctps', /^numero$|^ctps$/], ['serie', /^serie$/],
    ['nascimento', /nascimento$/], ['admissao', /admissao$/], ['cargo', /cargo$|^funcao$/]];
  const valorTxt = v => typeof v === 'number' ? String(Number.isInteger(v) ? v : +v.toFixed(6)) : limpo(v);
  function data(v) {
    if (v === '' || v == null) return '';
    let d, m, a;
    if (typeof v === 'number') { const x = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5); [d, m, a] = [x.getUTCDate(), x.getUTCMonth() + 1, x.getUTCFullYear()]; }
    else { const r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(limpo(v)); if (!r) return null; [d, m, a] = r.slice(1).map(Number); }
    const x = new Date(Date.UTC(a, m - 1, d));
    if (a < 1900 || a > 2100 || x.getUTCMonth() !== m - 1 || x.getUTCDate() !== d) return null;
    return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // linhas da planilha → { empregadores: [{codigo, nome, lidos, impressos}], pessoas, emissao, totalImpresso, avisos }
  function interpretar(linhas) {
    const r = { empregadores: [], pessoas: [], emissao: '', totalImpresso: null, avisos: [] };
    let col = null, atual = null, fechado = false, ultima = null; const cabecalhoPagina = new Set();
    linhas.forEach((l, i) => {
      const cel = (l || []).map((v, j) => ({ j, v })).filter(c => limpo(c.v) !== '');
      if (!cel.length) return;
      const n = cel.map(c => norm(c.v)), num = i + 1;
      const em = n.map(t => /emissao:? ?(\d{2})\/(\d{2})\/(\d{4})/.exec(t)).find(Boolean); if (em) r.emissao = `${em[3]}-${em[2]}-${em[1]}`;

      // título das colunas (aparece no começo e pode se repetir a cada página)
      const tit = COLUNAS.map(([k, re]) => [k, cel[n.findIndex(t => re.test(t))]]).filter(x => x[1]);
      if (tit.some(x => x[0] === 'codigo') && tit.some(x => x[0] === 'nome')) {
        const pos = Object.fromEntries(tit.map(([k, c]) => [k, c.j])), ord = cel.map(c => c.j);
        col = Object.fromEntries(Object.entries(pos).map(([k, j]) => [k, [j, (ord.find(x => x > j) ?? Infinity) - 1]])); return;
      }
      if (n[0].startsWith('cod. empresa') || n[0].startsWith('cod empresa')) {
        const iR = n.findIndex(t => t.startsWith('razao social'));
        const junto = /empresa:? *(\d+)/.exec(n[0]), codigo = junto ? junto[1] : valorTxt((cel[1] || {}).v), nome = iR < 0 ? '' : limpo(String(cel[iR].v).split(':').slice(1).join(':')) || limpo((cel[iR + 1] || {}).v);
        if (!codigo || iR === 1 && !junto) { r.avisos.push({ num, txt: 'Início de lista sem o código da empresa.' }); atual = null; return; }
        atual = r.empregadores.find(e => e.codigo === codigo);
        if (!atual) r.empregadores.push(atual = { codigo, nome, lidos: 0, impressos: null });
        fechado = false; ultima = null; return;
      }
      if (n[0].startsWith('registros impressos')) {
        const t = Number(/(\d+)$/.exec(n[0])?.[1] ?? (cel[1] || {}).v);
        if (atual && !fechado) { atual.impressos = (atual.impressos || 0) + t; fechado = true; } else r.totalImpresso = t;
        ultima = null; return;
      }
      if (!col) { cel.forEach(c => cabecalhoPagina.add(norm(c.v))); return; }
      if (n.every(t => cabecalhoPagina.has(t) || /^pagina\b|^emissao\b/.test(t))) return;

      const pega = k => { const f = col[k]; const c = f && cel.find(x => x.j >= f[0] && x.j <= f[1]); return c ? c.v : ''; };
      const codigo = valorTxt(pega('codigo')), nome = limpo(pega('nome'));
      if (codigo && nome) {
        if (!atual) { r.avisos.push({ num, txt: `“${nome}” está antes do nome da empresa e não foi lido.` }); return; }
        const p = { linha: num, empregador: atual.codigo, codigo, nome, cbo: valorTxt(pega('cbo')), ctps: valorTxt(pega('ctps')), serie: valorTxt(pega('serie')),
          nascimento: data(pega('nascimento')), admissao: data(pega('admissao')), cargo: limpo(pega('cargo')) };
        ['nascimento', 'admissao'].forEach(k => { if (p[k] === null) { r.avisos.push({ num, txt: `${nome}: data de ${k === 'admissao' ? 'admissão' : 'nascimento'} inválida (“${limpo(pega(k))}”).` }); p[k] = ''; } });
        r.pessoas.push(p); atual.lidos++; ultima = p; return;
      }
      // continuação: texto só na coluna do nome ou do cargo, logo abaixo da pessoa
      const cont = { nome: limpo(pega('nome')), cargo: limpo(pega('cargo')) };
      if (!codigo && ultima && cel.length === (cont.nome ? 1 : 0) + (cont.cargo ? 1 : 0)) { ['nome', 'cargo'].forEach(k => { if (cont[k]) ultima[k] = limpo(ultima[k] + ' ' + cont[k]); }); return; }
      r.avisos.push({ num, txt: `Linha não reconhecida: ${cel.map(c => limpo(c.v)).join(' | ').slice(0, 120)}` });
    });
    r.empregadores.filter(e => e.impressos !== null && e.impressos !== e.lidos).forEach(e => r.avisos.push({ grave: true, txt: `${e.nome}: o arquivo diz ${e.impressos} registros, mas foram lidos ${e.lidos}.` }));
    r.empregadores.filter(e => e.impressos === null).forEach(e => r.avisos.push({ grave: true, txt: `${e.nome}: a lista não tem o total no fim. O arquivo pode estar cortado.` }));
    if (r.totalImpresso !== null && r.totalImpresso !== r.pessoas.length) r.avisos.push({ grave: true, txt: `O total do arquivo é ${r.totalImpresso}, mas foram lidos ${r.pessoas.length}.` });
    const vistos = {}; r.pessoas.forEach(p => { const k = p.empregador + '|' + p.codigo; if (vistos[k]) r.avisos.push({ grave: true, impede: true, num: p.linha, txt: `Código ${p.codigo} repetido no mesmo empregador: ${vistos[k]} e ${p.nome}.` }); vistos[k] = p.nome; });
    return r;
  }

  function abrir(arquivo) {
    return new Promise((res, rej) => {
      const w = new Worker('js/leitor-planilha.js?v=20261229p'), fim = (f, x) => { clearTimeout(t); w.terminate(); f(x); };
      const t = setTimeout(() => fim(rej, new Error('A leitura demorou demais. Confira se é a planilha certa.')), 60000);
      w.onerror = () => fim(rej, new Error('Não consegui abrir este arquivo.'));
      w.onmessage = e => e.data.erro ? fim(rej, new Error(e.data.erro)) : fim(res, e.data.abas);
      arquivo.arrayBuffer().then(b => w.postMessage(b, [b]), () => fim(rej, new Error('Não consegui ler o arquivo.')));
    });
  }
  async function ler(arquivo) {
    const lidas = (await abrir(arquivo)).map(a => interpretar(a.linhas)), r = lidas.sort((a, b) => b.pessoas.length - a.pessoas.length)[0];
    if (!r || !r.pessoas.length) throw new Error('Não encontrei funcionários neste arquivo. Ele precisa ter as colunas “Cód.” e “Nome do Funcionário” e o começo de cada lista com “Cód. Empresa”.');
    return r;
  }

  // Unidade do iSafe que parece ser a do empregador ("FAZ.S.S.FRANCISCO" → Faz. Saco São Francisco), ou ''
  function sugerirUnidade(nome, unidades) {
    const pal = t => norm(t).replace(/\bfaz(enda)?s?\b\.?/g, ' fazenda ').replace(/\bgranjas?\b/g, ' granja ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(x => x && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(x));
    const e = pal(nome), c = unidades.map(u => ({ u, p: pal(u.nome) })).filter(({ p }) => {
      if (!['fazenda', 'granja'].includes(p[0]) || !e.includes(p[0])) return false;
      const alvo = p.slice(1), resto = e.slice(e.lastIndexOf(p[0]) + 1);
      return resto.length === alvo.length && alvo.every((x, i) => resto[i] === x || (resto[i].length === 1 && x[0] === resto[i]));
    });
    return c.length === 1 ? c[0].u.sigla : '';
  }

  // ── Busca do funcionário nos formulários ──
  let _lista = null;
  function lista() {
    return _lista = _lista || Promise.all([SST.todasLinhas(() => SST.sb.from('colaboradores').select('id,nome,matricula,unidade,admissao,funcao_id').eq('ativo', true)), SST.todasLinhas(() => SST.sb.from('funcoes').select('id,nome'))])
      .then(([c, f]) => { if (c.error || f.error) throw c.error || f.error; const m = Object.fromEntries(f.data.map(x => [x.id, x.nome])); return c.data.map(x => ({ ...x, funcao: m[x.funcao_id] || '' })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')); })
      .catch(() => { _lista = null; return []; });
  }
  // Lista suspensa que filtra enquanto se digita. Quem não é funcionário (terceiro, visitante) continua podendo ser digitado.
  async function ligar(campo, aoEscolher) {
    const l = await lista(); if (!l.length) return;
    const un = Object.fromEntries((await SST.unidades()).map(u => [u.sigla, u.nome]));
    MOD.buscaSugestao(campo, () => l.map(p => ({ id: p.id, t: p.nome, s: [p.matricula && 'Reg. ' + p.matricula, p.funcao, un[p.unidade]].filter(Boolean).join(' · '), p })), i => aoEscolher(i.p), { livre: true });
  }
  // Tempo entre a admissão e a data da ocorrência: "2 anos e 3 meses"
  function tempo(admissao, ate) {
    if (!admissao || !ate || ate < admissao) return '';
    const [a, b] = [admissao, ate].map(x => x.split('-').map(Number)); let m = (b[0] - a[0]) * 12 + b[1] - a[1] - (b[2] < a[2] ? 1 : 0);
    if (m < 1) { const d = Math.round((Date.parse(ate) - Date.parse(admissao)) / 864e5); return d === 1 ? '1 dia' : d + ' dias'; }
    const y = Math.floor(m / 12); m %= 12;
    return [y && (y === 1 ? '1 ano' : y + ' anos'), m && (m === 1 ? '1 mês' : m + ' meses')].filter(Boolean).join(' e ');
  }
  // "NISAIR MARIA DE SOUZA" → "Nisair Maria de Souza"
  const titulo = t => limpo(t).toLowerCase().replace(/(^|\s)(\S+)/g, (_, e, p) => e + (/^(da|de|do|das|dos|e)$/.test(p) ? p : p[0].toUpperCase() + p.slice(1)));
  return { interpretar, ler, sugerirUnidade, lista, ligar, tempo, titulo, norm };
})();
