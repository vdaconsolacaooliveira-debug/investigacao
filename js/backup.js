/* Cópia de segurança da empresa atual: dados (JSON) e fotos num arquivo .zip.
   Só leitura. Usado em Configurações (Administrador). */
window.BACKUP = (function () {
  // tabela → coluna(s) de ordenação (as leituras são em páginas de 1000 linhas)
  const TABELAS = {
    relatorios: 'id', acoes_replicadas: 'id', inspecoes: 'id', auditoria: 'id', unidades: 'sigla', tecnicos: 'id',
    tecnico_unidades: 'tecnico_id,unidade', gestores: 'id', acoes_comite: 'id', comite_reunioes: 'id', comite_assuntos: 'id', acoes_gestor: 'relatorio_id,chave', checklist_modelos: 'id', checklist_itens: 'id',
    ishikawa_grupos: 'id', ishikawa_itens: 'id', opcoes_lista: 'id', extintores: 'id', extintor_eventos: 'id',
    colaboradores: 'id', empregadores: 'codigo', colaborador_ctps: 'colaborador_id', funcoes: 'id', funcao_riscos: 'id', funcao_epis: 'funcao_id,epi_id', epis: 'id', epi_movimentos: 'id',
    entregas_epi: 'id', devolucoes_epi: 'id', configuracao: 'chave', equipe: 'id'
  };
  const PASTAS = ['fotos', 'inspecoes', 'epi'];

  async function lerTabela(t, ordem) {
    const linhas = [];
    for (let i = 0; ; i += 1000) {
      let q = SST.sb.from(t).select('*').range(i, i + 999);
      ordem.split(',').forEach(c => { q = q.order(c); });
      const { data, error } = await q;
      if (error) throw new Error(`${t}: ${error.message}`);
      linhas.push(...data);
      if (data.length < 1000) return linhas;
    }
  }
  async function listar(balde, pasta) {
    const arquivos = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await SST.sb.storage.from(balde).list(pasta, { limit: 1000, offset: i });
      if (error) throw new Error(`${balde}: ${error.message}`);
      for (const x of data) {
        const caminho = pasta ? pasta + '/' + x.name : x.name;
        if (x.id) arquivos.push(caminho); else arquivos.push(...await listar(balde, caminho));
      }
      if (data.length < 1000) return arquivos;
    }
  }

  // Se qualquer tabela ou arquivo falhar, a cópia inteira falha: melhor que uma cópia incompleta sem aviso.
  async function gerar(aoAndar) {
    const zip = new JSZip(), resumo = [];
    for (const [t, ordem] of Object.entries(TABELAS)) {
      aoAndar('Lendo ' + t + '…');
      const l = await lerTabela(t, ordem);
      zip.file(`dados/${t}.json`, JSON.stringify(l, null, 1));
      resumo.push(`${t}: ${l.length} registro(s)`);
    }
    let fotos = 0;
    for (const b of PASTAS) {
      const arquivos = await listar(b, '');
      for (const [i, c] of arquivos.entries()) {
        aoAndar(`Baixando arquivos de "${b}": ${i + 1} de ${arquivos.length}…`);
        const { data, error } = await SST.sb.storage.from(b).download(c);
        if (error) throw new Error(`${b}/${c}: ${error.message}`);
        zip.file(`arquivos/${b}/${c}`, data);
      }
      fotos += arquivos.length;
      resumo.push(`arquivos em ${b}: ${arquivos.length}`);
    }
    zip.file('LEIA-ME.txt', ['Cópia de segurança do iSafe', 'Gerada em ' + SST.dataHoraBR(new Date().toISOString()),
      'Contém dados pessoais: guarde em local restrito.', 'Não inclui senhas.', '', ...resumo].join('\r\n'));
    aoAndar('Montando o arquivo…');
    return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), registros: resumo, fotos };
  }
  return { gerar };
})();
