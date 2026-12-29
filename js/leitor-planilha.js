/* Lê a planilha fora da tela (Web Worker): o arquivo não sai do computador e, se vier corrompido, não trava a página.
   Recebe o conteúdo do arquivo e devolve as linhas de cada aba. */
importScripts('vendor/xlsx.core.min.js');
onmessage = e => {
  try {
    const wb = XLSX.read(new Uint8Array(e.data), { type: 'array', cellFormula: false, cellHTML: false });
    postMessage({ abas: wb.SheetNames.map(n => ({ nome: n, linhas: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }) })) });
  } catch (x) { postMessage({ erro: 'Não consegui abrir este arquivo. Use a planilha (.xls ou .xlsx) como ela sai do sistema.' }); }
};
