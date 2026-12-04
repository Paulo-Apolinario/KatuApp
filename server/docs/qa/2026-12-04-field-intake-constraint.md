# Correção: entrada em campo rejeitada pelo banco migrado

Estado: implementada e validada localmente; implantação e teste na VPS dependem do operador.

## Causa reproduzida

O app concluía coletas pesadas e a API criava a movimentação FIELD_IN. A migração 20261030020000_stock_movement_history continha um CHECK que permitia somente saídas, reserva/liberação e processamento. FIELD_IN era rejeitado com SQLSTATE 23514 / WasteStockMovement_kind_check. A mesma restrição também não incluía as entradas e estornos da triagem (SORTING_IN/SORTING_REVERSAL).

O teste anterior criava o banco a partir de prisma/schema.prisma, que não representa esses CHECKs SQL. Por isso, passou sem reproduzir o banco migrado.

## Correção

- Migração incremental 20261204130000_field_stock_movement_kinds atualiza somente a lista de tipos aceitos, em transação. Mantém os tipos anteriores, quantidade positiva, destinatário obrigatório para saídas e demais regras.
- O runner de intakes aplica os CHECKs antigos, reproduz a falha FIELD_IN antes da migração e depois executa o fluxo com a correção. Tipo desconhecido, quantidade zero e venda sem destinatário continuam rejeitados pelo banco.
- O app distingue erro HTTP 5xx de interrupção da conexão. O payload e o protocolo permanecem preservados para reenvio idêntico nos dois casos, inclusive depois de recarregar a página.
- Erros inesperados da API registram código Prisma e referência da requisição/operação, sem corpo da coleta, nomes de pessoas, endereço, credenciais ou texto bruto do erro do banco.

## Validações executadas

- Tipo FIELD_IN bloqueado antes e aceito depois da migração; validações negativas de tipo, quantidade e destinatário.
- Suite de intakes: autorizações/escopo, conferência, estoque, lotes, triagem, Analytics, rollback e replay concorrente sem duplicação.
- Chromium + app compilado + API/banco descartável: erro HTTP 500 com referência, reenvio idêntico, resposta perdida depois do commit, recarga/replay, apenas uma coleta e um lote por material, três opções de coleta, visualização móvel e desktop.
- TypeScript da API e app; build da API e exportação do app web.

## Implantação e reteste

Na API: git pull, npm ci, prisma:generate, **prisma:deploy**, check, build e restart do serviço. Depois, exportar o app web. Não é necessária nova compilação do painel para esta correção.

Manter a aba e o protocolo existentes. Depois da migração, usar Reenviar o mesmo registro e conferir a coleta/lotes no histórico. Não apagar dados nem registrar outra coleta igual para contornar o erro. Se persistir, usar a referência exibida e os logs da API para investigar a ocorrência da VPS.
