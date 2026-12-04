# Registro direto de coletas no app web da cooperativa

Acesso: Gestão em campo → Registrar coleta em campo (`/coleta-cooperativa`). Exclusivo do perfil COOPERATIVE da cooperativa autenticada. APKs não foram alterados.

## Operação

1. Selecionar gerador cadastrado ou pessoa/local sem cadastro. Gerador pode ser encontrado pelo nome/local; seus dados de origem são resolvidos novamente no servidor. O endereço de um gerador pode ser complementado, mas não bloqueia o registro se não estiver disponível. Endereço avulso exige ao menos cinco caracteres.
2. Informar data/hora da coleta e, opcionalmente, identificação textual da equipe. A equipe informada não atribui produção individual.
3. Selecionar materiais do catálogo da própria cooperativa e informar quantidades, se conhecidas. Descrição livre pode ser usada com ou sem catálogo. Quantidades são opcionais; não há conversão de litros para kg.
4. Revisar e registrar. A coleta entra em COLLECTED, com data de execução, origem, autoria e protocolo, diretamente no histórico/listas. Não gera Schedule nem ExtraCollectionOrder e não depende de aprovação no painel.
5. Na chegada física à sede, confirmar o recebimento pelo app. A ação muda a coleta para RECEIVED e é repetível sem duplicação.
6. Conferir as quantidades e continuar triagem/encaminhamento no fluxo existente do painel. Quantidade informada em campo não equivale a conferência e não cria estoque ou lote.

## Integridade

- `POST /material-intakes` reutiliza o fluxo existente com `performedByCooperative:true`. Campos novos: `collectedAt`, `fieldMaterials:[{wasteTypeId,quantity?}]`, `origin.team`.
- Materiais sem quantidade são gravados com quantity 0 e reportedQuantity null, com indicação de pesagem pendente. O valor 1 usado internamente para validar metadados não é persistido.
- O servidor resolve nomes, unidades e categorias do catálogo ativo da própria cooperativa. Material estrangeiro/inativo, duplicado, quantidade zero/negativa ou com mais de três casas são rejeitados. Datas futuras além de cinco minutos são rejeitadas.
- Valores informados em kg/t compõem a massa executada e o total do gerador uma única vez. A conferência posterior usa o fluxo existente de revisão, preservando o valor informado e aplicando eventual diferença. Litros/unidades não são contados como massa.
- Nenhum lote ou movimento de estoque é criado pelo registro em campo. Entrada material continua sem conferência (`quantityReviewVersion=0`). Não se pode registrar pesagem inicial novamente para materiais já informados; usa-se a conferência existente após recebimento.
- Protocolo UUID e hash são verificados em transação. Reenvio idêntico retorna a mesma coleta; dados diferentes com o mesmo protocolo geram conflito.
- O app guarda o corpo enviado em sessionStorage, separado por usuário, antes da requisição. Uma resposta perdida pode ser consultada/repetida pelo mesmo protocolo após recarregar a aba. Não é uma fila offline: é necessária conexão para confirmação. Ao fechar a aba ou limpar o armazenamento, sessionStorage pode ser perdido; conferir o histórico antes de registrar outra coleta.
- A requisição é vinculada ao proprietário da sessão; trocar a conta não permite reenviar a operação de outro usuário. A tela é reiniciada por ID do usuário.
- Histórico próprio, paginado, usando `GET /material-intakes?performedByCooperative=true&page=1`. Entregas diretas e coletas comuns não se misturam nessa listagem.

## Validação

`npm run check` na raiz e no server; `npm run build` no server; `npm run export:web` na raiz.

API: na pasta server, `KATUA_VALIDATION_TOOLS=/caminho/node_modules node tests/cooperative-intakes/run.mjs`.

API + app compilado + Chromium: adicionar `KATUA_FIELD_PICKUP_BROWSER=/caminho/KatuApp/server/tests/cooperative-intakes/field-pickup.browser.mjs` ao comando anterior. Ferramentas de validação: PGlite, pglite-socket, Playwright e @sparticuz/chromium.

Os testes usam banco descartável. Cobrem registro de campo sem aprovação, origem/tenant, data, catálogo opcional, descrição sem pesagem, materiais desconhecidos, quantidades inválidas, kg/litros, reenvio, recarga após resposta perdida, chegada repetida, conferência posterior, total do gerador sem duplicação, histórico e tela desktop/móvel sem erros JavaScript.

Não há nova migração nesta entrega. Publicar API antes de exportar o app web. Nenhuma mudança no painel React/Vite nesta entrega.


## Continuidade no painel da cooperativa

- Entradas e coletas avulsas identifica o executor cooperativa, autor, equipe e data da coleta e oferece filtro exclusivo. A quantidade deixada em branco aparece como “Quantidade a conferir”.
- Resíduos coletados também oferece filtro “Coletas pela cooperativa”, preserva a origem e distingue valores preliminares de saldos conferidos. O recebimento pode ser confirmado no painel ou no app.
- Materiais por tipo: confirmar chegada → conferir quantidades → encaminhar ao estoque (cria lote) ou a outra movimentação. Nenhum lote é criado pelo simples registro em campo.
- Bag misturada: para coleta sem materiais/peso/conferência registrados, selecionar a mesma coleta em Triagem e bags; a chegada pode já estar confirmada. O seletor mostra o código da coleta. A triagem cria lotes apenas pelos materiais efetivamente separados.
- A conversão para bag mantém o mesmo collectionId e os metadados de campo. Ela continua no histórico do app e no filtro do painel. As operações comuns de pesagem/destinação ficam substituídas pelo acesso à triagem para proteger o livro de movimentações da bag.
- Coleta já pesada por tipo não pode ser convertida em bag: não registrar o mesmo material novamente.

Validação local: testes de API em PostgreSQL descartável (PGlite), recebimento, conferência, destino em litros, replay de destino/bag, isolamento de cooperativas, triagem e criação de lotes; navegador Chromium com painel e API reais; build da API e painel; ESLint dos componentes alterados e testes de unidades. O teste visual adicional está em Katua_Web/frontend/tests/cooperative-field-panel.browser.mjs e pode ser acionado pelo runner de intakes com KATUA_PANEL_CONTINUATION_BROWSER apontando para ele e KATUA_VALIDATION_TOOLS apontando para as dependências locais de validação. Nenhuma migração de banco é necessária nesta continuidade.
