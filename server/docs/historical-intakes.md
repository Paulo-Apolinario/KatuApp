# Coletas anteriores com materiais ainda não cadastrados

## Escopo

Registro individual de anotações antigas de materiais já coletados, separados e pesados, fisicamente na cooperativa e ainda fora do sistema. Não usar para material já registrado, vendido ou destinado. Para essas situações é necessária conciliação específica, sem criar saldo novamente.

Painel: Coleta de Resíduo → Entradas e coletas avulsas → Registrar coleta anterior. Perfil COOPERATIVE, sempre limitado à cooperativa da sessão.

## Dados e datas

POST /material-intakes/historical exige operationId UUID, collectionDate anterior a hoje, receivedDate entre a coleta e hoje, materiais do catálogo ativo com quantidades positivas de até três casas decimais, justificativa e confirmedUnregistered:true. Horário da coleta é opcional. Gerador é opcional se a origem for identificada por nome. Referência da anotação, equipe textual, local de armazenamento e observações auxiliam a rastreabilidade.

Os dias são interpretados em America/Fortaleza. Sem horário, collectedAt usa 00:00 local apenas como representação técnica da data, e historicalCollectionTime:null sinaliza a precisão de dia. O painel e o PDF da coleta mostram “sem horário informado”. receivedDate também tem precisão de dia. createdAt, completedAt, conferência e auditorias permanecem na data real de lançamento. Não se atribui ao usuário atual o papel de catador ou recebedor original: fieldCompletedByUserId e receivedByUserId ficam vazios; registeredByUserId/Name e completedByUserId identificam quem lançou e concluiu agora. Equipe textual não gera produção individual.

## Transação e estoque

Reutiliza a conclusão transacional das coletas da cooperativa, com contexto interno HISTORICAL_PANEL, inacessível no schema da rota comum. Cria a coleta concluída, materiais, entradas, conferência versão 1, destinações STOCK, um lote por material e movimentações HISTORICAL_IN com autor e saldos antes/depois. receivedAt/lot.receivedAt/movementDate seguem a data de entrada informada; data da coleta preservada separadamente. Origem, referência e justificativa são exibidas no painel e nos detalhes. Litros e unidades não compõem massa em kg; totais do gerador são aplicados uma única vez.

A migração 20261204150000_historical_stock_entries amplia a lista SQL de tipos permitidos, preservando regras de quantidade e destinatário. Aplicar com prisma:deploy antes de usar o botão.

## Duplicidade e falhas

UUID/hash e bloqueio da cooperativa protegem reenvios e concorrência. Mesmo protocolo com dados alterados é rejeitado. Antes de inserir, compara registros não cancelados da mesma origem, dia e combinação exata de materiais/quantidades. Caso encontre, retorna HISTORICAL_SIMILAR_FOUND com até cinco referências da própria cooperativa e não grava nada. Outra retirada legítima e semelhante pode ser registrada após justificativa explícita (mínimo dez caracteres); IDs semelhantes e justificativa ficam na auditoria. Essa comparação é um alerta de semelhança, não uma prova universal de duplicidade.

O painel guarda payload e rascunho em sessionStorage por usuário antes do POST. Resposta perdida preserva o protocolo; a tela reabre no reload e permite reenvio exato. Não é fila offline. Fechar a aba/limpar armazenamento pode perder a pendência: consultar o histórico antes de registrar de novo. Erro de qualquer material reverte a transação inteira.

## Relatórios

A coleta participa do período original nos relatórios por collectedAt. Analytics de recebimentos usa receivedDate original; volume não é deslocado para o dia da digitação. Relatórios reemitidos podem incorporar lançamentos tardios, mas documentos/snapshots já emitidos não são alterados. O registro da criação e conferência continua no dia do lançamento.

## Validação e publicação

Incluído no runner server/tests/cooperative-intakes/run.mjs, que reproduz as restrições SQL do banco migrado e aplica as migrações de movimentações. historical.integration.ts cobre datas inválidas/futuras, horário opcional/exato, estoque/kg/litros, autoria real, quantidade/unidade/tenant/role, replay concorrente, alerta e exceção justificada, histórico e Analytics no período original. O fluxo do app de campo é preservado pelos testes de intakes existentes.

Chromium/painel/API reais: definir KATUA_HISTORICAL_BROWSER com o caminho de Katua_Web/frontend/tests/historical-intake.browser.mjs no comando do runner, com KATUA_VALIDATION_TOOLS apontando para o pacote de ferramentas PGlite/pglite-socket/Playwright/@sparticuz/chromium. Usa somente banco descartável. Cobre formulário, revisão, resposta perdida após commit, reload/replay sem lote duplicado, lista/detalhe retroativo, alerta de semelhança e mobile/desktop.

Publicação: API com prisma:deploy/check/build/restart, depois build do painel. Não exige exportar o app web nem alterar APK. Estado de implantação na VPS depende do operador; testes locais não substituem validação operacional da cooperativa.
