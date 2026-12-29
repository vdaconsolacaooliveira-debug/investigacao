// Conexão com o banco (Supabase). As chaves abaixo são PÚBLICAS por natureza:
// o acesso aos dados é controlado pelas regras do banco (login + papel do usuário).
// Aberta no computador de desenvolvimento (localhost), a plataforma usa o banco de
// testes (sst-testes), com dados fictícios. No endereço publicado, usa o banco real.
window.SST_CONFIG = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? {
      teste: true,
      url: 'https://fbvfdjrsluwfvwtqxmdt.supabase.co',
      chave: 'sb_publishable_Xs1VBgkLPcog361pIyjIMg_QeAg9W8j'
    }
  : {
      url: 'https://oxlvrypxcwuobpamounb.supabase.co',
      chave: 'sb_publishable_IppckX2j8cIgSsJH7xSbDw_rNEIg4W9'
    };
