# Alterações do banco (migrações)

Cópia fiel do histórico de migrações do Supabase (`sst-db`), na ordem em que foram aplicadas.
Rodadas em sequência em um projeto Supabase vazio, recriam a estrutura completa do banco.

- Única diferença em relação ao original: em `20261207195325_tecnicos_e_replicacao.sql` os nomes dos técnicos são fictícios, porque este repositório é público.
- `20261218120119_multiempresa.sql` é o mesmo conteúdo de `sql/02_multiempresa.sql`, sem parte dos comentários.
- Toda alteração nova de banco entra aqui primeiro, é testada no projeto `sst-testes` e só depois vai para o `sst-db`.
- Nunca colocar aqui dados reais de pessoas, senhas ou chaves secretas.
