# Coletas em campo pelo administrador da cooperativa

Web: `/coleta-cooperativa`, menu Gestão em campo → Registrar coleta em campo. Perfil COOPERATIVE e somente a cooperativa da sessão. APKs não foram alterados.

## Operação atual

1. Escolher a condição do material:
   - **Pesada e separada**: selecionar materiais do catálogo e preencher todas as quantidades positivas (até três casas decimais). Na revisão, confirmar identificação e pesagem. Concluir coleta e gerar lotes executa todo o processo no app.
   - **Sem pesagem completa**: registrar os materiais conhecidos, quantidades opcionais e/ou descrição. A sede continua a pesagem e conferência; nenhum lote é criado nesta etapa.
   - **Bag misturada**: descrever as bags, sem lançar materiais separados ou pesos por tipo. A sede seleciona esta mesma coleta em Triagem e bags e registra bruto/tara e os materiais separados que gerarão os lotes.
2. Selecionar gerador cadastrado ou informar pessoa/local sem cadastro. O servidor resolve os dados do gerador. Endereço complementar é opcional para gerador cadastrado; para local avulso exige cinco caracteres.
3. Informar data/hora da retirada, equipe textual opcional, descrição e observações. A equipe textual não distribui produção individual.
4. Revisar e confirmar. O resultado mostra lotes gerados ou motivo da pendência. Não há botão de confirmar chegada no app web.

## Integridade

`POST /material-intakes`: `performedByCooperative:true`, `processingMode: COMPLETE | PENDING_WEIGHT | MIXED_BAG`, `fieldConfirmed:true` obrigatório para COMPLETE, `collectedAt`, `fieldMaterials:[{wasteTypeId,quantity?}]`, `origin.team`.

COMPLETE executa em uma única transação: coleta/material/entrada, conferência versão 1, destinação STOCK com evento de auditoria e movimentação FIELD_IN com autor/saldos anterior e posterior, um lote disponível por material e status COMPLETED. O gerador é creditado uma única vez. Litros/unidades/m³ permanecem em suas unidades e não somam massa em kg; toneladas seguem a conversão existente.

A aceitação pelo administrador **em campo** é registrada automaticamente em receivedAt/receivedByUserId com `receiptLocation:FIELD`. Isso mantém relatórios e Analytics atualizados; não representa chegada à sede e não exige nova ação de recebimento. Autor, data de execução, conclusão, conferência e lotes ficam vinculados. Metadados `completedInField`, `entrySource:COOPERATIVE_FIELD_APP`, `stockPostedAt` e `fieldStockLots` identificam a operação. O lote registra a origem e o local como registro em campo; o local físico pode ser complementado depois.

PENDING_WEIGHT e MIXED_BAG ficam COLLECTED e não geram lotes. Motivos WEIGHING/MIXED_BAG aparecem no painel. Quantidade não informada usa quantity 0/reportedQuantity null e aparece como “Quantidade a conferir”. A conversão elegível para bag conserva collectionId e metadados, inclusive depois da chegada registrada pela sede. Coleta já pesada por tipo não pode ser recebida outra vez como bag.

O servidor valida catálogo ativo, cooperativa, unidades compatíveis, quantidades, duplicidades e data não futura além de cinco minutos. Erro em qualquer material desfaz a operação inteira, incluindo lotes e totais. Bloqueios de cooperativa/catálogo e UUID+hash protegem contra duplicação em reenvios concorrentes; protocolo com dados alterados é rejeitado. Não se cria Schedule ou ExtraCollectionOrder. Clientes antigos sem processingMode mantêm o comportamento anterior, sem transformar retroativamente registros em estoque.

O app guarda o payload em sessionStorage por usuário antes do envio. Resposta perdida permite reenvio idêntico após recarga sem duplicar coleta/lotes. É necessária conexão; não é fila offline. Ao fechar a aba ou limpar armazenamento, conferir o histórico antes de cadastrar novamente. Troca de usuário não permite reenviar operação de outra sessão. Payload antigo pendente é preservado, sem conversão automática para COMPLETE.

## Painel

Entradas e coletas avulsas e Resíduos coletados têm filtros, autoria, datas e situação “Concluída no app · estoque atualizado” ou pendência de sede. Coletas concluídas dão acesso aos lotes e não pedem nova chegada/conferência. Estoque e Movimentações identificam a entrada pelo app.

Para pesagem pendente: receber/conferir/encaminhar pela sede. Para bag: abrir Triagem e bags e selecionar a coleta existente pelo código. A triagem forma os lotes somente pelo material separado.

## Validação e publicação

Aplicar a migração `20261204130000_field_stock_movement_kinds` com `npm run prisma:deploy` antes de reiniciar a API. Ela atualiza a restrição SQL das movimentações para aceitar FIELD_IN, SORTING_IN e SORTING_REVERSAL e preserva os tipos anteriores e as proteções de quantidade/destinatário. Publicar API e app web; o painel permanece compatível. `npm run check` na raiz/server; `npm run build` no server/painel; `npm run export:web` na raiz.

Na pasta server: `KATUA_VALIDATION_TOOLS=/pasta/das/ferramentas node tests/cooperative-intakes/run.mjs`. Ferramentas: pacote com PGlite, pglite-socket, Playwright e @sparticuz/chromium. API + app compilado: adicionar `KATUA_FIELD_PICKUP_BROWSER=/caminho/KatuApp/server/tests/cooperative-intakes/field-pickup.browser.mjs`. Painel + API: em execução separada, adicionar `KATUA_PANEL_CONTINUATION_BROWSER=/caminho/Katua_Web/frontend/tests/cooperative-field-panel.browser.mjs`. Compatibilidade visual: tests/cooperative-intakes/browser.mjs com KATUA_PANEL_DIST apontando para o build local do painel. Os testes usam banco descartável.

Cobertura: conclusão atômica/estoque/litros/kg/auditoria/Analytics, autorização/escopo, catálogo/unidade/quantidade inválidos, rollback após lote parcial, reenvio idêntico e concorrente/recarga, três condições do material, vínculo com bag, origem, visualização móvel/desktop e ausência de novas tarefas de chegada/conferência para coletas concluídas.


### Correção da incompatibilidade com banco migrado

A exportação Prisma do esquema não contém os CHECKs definidos manualmente em migrações. A versão inicial dos testes, baseada nessa exportação, não reproduziu WasteStockMovement_kind_check, que bloqueava FIELD_IN em bancos migrados. O runner agora instala os CHECKs originais, comprova a rejeição antes da correção e aplica a nova migração antes dos testes completos. Também verifica a rejeição de tipo desconhecido, quantidade zero e venda sem destinatário após a migração.

Erros 5xx agora registram código Prisma, identificação da requisição/operação e nome conhecido de restrição, sem registrar o corpo da coleta nem dados pessoais. A tela distingue erro HTTP do servidor de interrupção da conexão, mantendo o mesmo protocolo nos dois casos. O operador deve aplicar a migração e reenviar o protocolo existente; não precisa registrar outra coleta igual.
