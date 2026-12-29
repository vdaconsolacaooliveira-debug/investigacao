# iSafe — Gestão de SST

Registro de investigações de acidentes (NIAT, FOR 005-001) e análises dos 5 Porquês (FOR 005-002), com login, banco de dados e numeração por unidade.

**Endereço:** https://vdaconsolacaooliveira-debug.github.io/investigacao/

## Como funciona

| Página | O que faz |
|---|---|
| `index.html` | Login, cadastro, recuperação de senha e menu inicial |
| `niat.html` | Formulário NIAT (FOR 005-001) |
| `cincoporques.html` | Formulário 5 Porquês (FOR 005-002), ligado a uma NIAT |
| `relatorios.html` | Lista com pesquisa, filtros e exportação CSV |
| `painel.html` | Painel de acompanhamento: indicadores, gráficos, situação por técnico, por relatório e por executor, lista de ações com status, relatório em PDF |
| `acoes-investigacoes.html` | Ações das investigações: quem cobrar e lista com mudança de situação (planilha e PDF) |
| `relatorio-geral.html` | Relatório geral das investigações: indicadores, gráficos, lista de ações com mudança de situação e visão por investigação (planilha e PDF) |
| `acoes-prevencao.html` | Ações da prevenção: quem cobrar, gráficos e lista das ações das inspeções de NR e de combate a incêndio |
| `relatorio-prevencao.html` | Relatório geral da prevenção: indicadores, gráficos, lista de ações e visão por inspeção (planilha e PDF) |
| `comite.html` | Comitê de Segurança: reuniões e membros |
| `reuniao.html` | Uma reunião do Comitê: pauta, decisão de cada assunto e as ações que saíram dele |
| `acoes-gestao.html` | Ações dos gestores, com a origem de cada uma (investigação, prevenção ou Comitê) |
| `relatorio-gestao.html` | Relatório geral da gestão: indicadores, gráficos, lista e visão por gestor (planilha e PDF) |
| `acoes-painel.html` | Painel de Ações: quem está devendo, o quê e em que etapa, em blocos de 5 Porquês, NIAT, Inspeções e Gestão. Sem lista: cada gráfico abre o documento ou o relatório geral filtrado (`js/painel-visual.js`) |
| `treinamentos.html` | Treinamentos: tela reservada, só com o aviso "Em Breve" |
| `usuarios.html` | Aprovação e gestão de usuários (só Administrador) |
| `historico.html` | Histórico de alterações: quem alterou o quê e quando (só Administrador) |
| `configuracoes.html` | Edição das listas da NIAT (Categoria, Parte do corpo, Tipo de lesão, Tipo de contato) e da lista do Diagrama de Ishikawa (só Administrador) |

- **Banco:** Supabase (plano gratuito), projeto `sst-db`, região São Paulo.
- **Numeração:** `NIAT-FSF-001/2026` e `5PQ-FSF-001/2026` — contagem própria por tipo, unidade e ano. Se o campo Nº ficar em branco, o número é gerado ao salvar. O número pode ser digitado ou alterado; se seguir o padrão, a contagem da unidade continua a partir do maior número usado (ex.: lançar o 028 faz o próximo automático ser 029). Números repetidos são bloqueados e toda troca fica no histórico.
- **NIAT → 5 Porquês:** na NIAT, o botão "Gerar 5 Porquês" cria o relatório filho já ligado à NIAT (pai), com unidade, data, envolvido, descrição e classificação. Cada NIAT tem no máximo um 5 Porquês, e a ligação não pode ser trocada depois.
- **Lista do Ishikawa:** fica no banco (tabelas `ishikawa_grupos` e `ishikawa_itens`). Só o Administrador altera. Cada relatório guarda o texto do que foi marcado, então mudanças na lista não alteram relatórios já salvos — itens que saíram da lista aparecem em itálico no relatório antigo.
- **Responsável:** quem vê e edita o relatório. O Administrador pode criar uma NIAT ou um 5 Porquês e escolher o responsável; o 5 Porquês filho sempre acompanha o responsável da NIAT pai.
- **Histórico:** o banco registra automaticamente (tabela `auditoria`) toda criação, alteração e exclusão de relatórios, usuários, lista do Ishikawa e unidades, campo a campo, com antes → depois. Ninguém consegue gravar ou apagar o histórico pela tela; só o Administrador consulta.
- **Etapa:** o técnico escolhe em que etapa o relatório está — Em investigação, Aguardando / pausada (com motivo), Plano de ação em execução, Concluída ou Cancelada (com motivo). O sistema guarda desde quando ele está na etapa; o painel mostra há quantos dias.
- **Funcionários:** `funcionarios.html` lê a relação do sistema de folha (.xls com uma lista por empregador), mostra a conferência e grava por `importar_funcionarios` na tabela `colaboradores`, a mesma do EPI e do eSocial. A leitura fica em `js/funcionarios.js` e roda no navegador; `js/vendor/xlsx.core.min.js` é o SheetJS 0.18.5 (Apache 2.0). Nunca coloque a planilha real neste repositório.
- **Nomes em lista:** quem faz a ação, o técnico de segurança e o gerente local são escolhidos em lista suspensa (`js/nomes.js`). Quem tem usuário aparece com o nome do cadastro em Usuários (gatilhos `nome_do_usuario` e `propagar_nome*`); os demais são cadastrados na própria tela. Em Configurações > Nomes, ele corrige um nome em todos os relatórios e unifica grafias diferentes (`unificar_nomes`).
- **Ações:** as ações do 5 Porquês aparecem sozinhas no plano de ação da NIAT, com a origem indicada, e não precisam ser digitadas de novo. É a mesma ação nos dois lugares: mudar em um muda no outro. Cada ação conta uma vez, onde nasceu (regra em `js/acoes.js`, usada por todas as telas). Várias ações numeradas numa célula do 5 Porquês viram uma linha por ação ao salvar. Cada ação tem prazo e status — Pendente, Em andamento, Concluída ou Cancelada. A ação fica **Atrasada** automaticamente quando o prazo passa sem conclusão. A data de conclusão é registrada sozinha.
- **Acesso:** o primeiro cadastro vira Administrador. Os demais entram pendentes até o Administrador aprovar.
  - Administrador: vê e edita todos os relatórios, exclui relatórios, gerencia usuários.
  - Padrão: vê e edita só os relatórios dos quais é responsável (os que criou e os que o Administrador designou para ele).
  - Gestor: vê só a Gestão de Segurança, com as ações atribuídas a ele. Não abre investigações, EPI nem inspeções da Prevenção.
  - Comitê de Segurança: marcação à parte, em Usuários, que vale para qualquer papel. Libera as reuniões do Comitê e a criação de ações, e inclui a pessoa na lista de gestores.
- **Ações dos gestores:** a ação continua no documento de origem. `acoes_gestor` só liga uma ação de NIAT ou 5 Porquês a um gestor; `acoes_comite` guarda as criadas pelo Comitê. A função `acoes_gestao()` junta tudo e entrega a cada gestor só as dele.
- **Reuniões do Comitê:** `comite_reunioes` e `comite_assuntos` guardam a pauta e a decisão; as ações ficam em `acoes_comite`, ligadas ao assunto. O banco só mostra a pauta e a decisão ao Administrador e aos membros do Comitê. Quem executa uma ação sem ser membro vê só a ação, e nenhuma lista, painel, planilha ou PDF de ações leva o assunto. O Comitê não tem mais checklist próprio: inspeções ficam em Prevenção.
- **Edição ao mesmo tempo:** se um relatório ou inspeção mudou depois que você o abriu, o sistema avisa antes de salvar e deixa escolher entre voltar, abrir a versão atual ou salvar por cima.
- **Cópia de segurança:** o plano gratuito do Supabase não faz cópia automática. Em Configurações, o Administrador baixa um .zip com dados e fotos.
- **Higiene Ocupacional:** reúne o eSocial S-2240. Os colaboradores, as funções e os CAs continuam cadastrados em Prevenção > EPI.
- **Inspeções de NR:** o usuário escolhe a norma e o checklist abre pronto; norma com mais de um checklist (como a NR-31) pergunta o tema.
- **Instrumentos de combate a incêndio** (`extintores.html`): inspeção por instrumento, com o cadastro de extintores, a recarga e as etiquetas. O endereço das etiquetas é `extintor.html?id=...` e não pode mudar.
- **Biblioteca de checklists** (Configurações): inclui os checklists prontos de `dados/checklists-padrao.json` e desativa, sem apagar, os antigos da mesma norma. O campo `codigo` impede incluir duas vezes.
- **Checklists:** cada item tem tipo de resposta (conformidade, texto, número, data, escolha única, múltipla escolha ou foto), foto opcional ou obrigatória, seção e referência da norma. Item obrigatório sem resposta ou sem foto impede finalizar a inspeção. A inspeção guarda uma cópia dos itens; mudar o checklist não altera as já feitas. Regras em `js/checklist.js`.
- **Fotos:** reduzidas no navegador (máx. 1600 px) e guardadas no Storage do Supabase, visíveis só para quem pode abrir o relatório.

## Siglas das unidades

| Sigla | Unidade |
|---|---|
| ESC | Escritório Central |
| LOG | Estacionamento/Logística |
| FBR | Faz. Bom Retiro |
| FCH | Faz. Chuá |
| FSF | Faz. Saco São Francisco |
| FST | Faz. Saco Tapera |
| FSJ | Faz. São João |
| GBR | Granja Bom Retiro |
| GSF | Granja Saco São Francisco |
| GSJ | Granja São João |
| GCH | Granjas Chuá |

As unidades ficam na tabela `unidades` do banco. Para incluir uma nova, basta inserir a linha (sigla de 3 letras).

## Arquivos técnicos

- `supabase/migrations/` — todas as alterações do banco, em ordem. Rodadas num projeto vazio, recriam a estrutura completa.
- `sql/` — scripts originais da estrutura base e da multiempresa, mantidos como referência.
- `js/config.js` — endereço e chave pública do banco. Em `localhost`, usa o banco de testes (`sst-testes`); no site publicado, o real (`sst-db`).
- `js/backup.js` — cópia de segurança em .zip (dados e fotos), em Configurações.
- `js/vendor/supabase.js` — biblioteca do Supabase (v2.119.0), incluída no repositório.
