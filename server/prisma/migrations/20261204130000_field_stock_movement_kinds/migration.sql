BEGIN;

-- Keep the database allowlist aligned with audited incoming stock operations.
-- Do not remove quantity, recipient, tenant or audit protections.
ALTER TABLE "WasteStockMovement"
  DROP CONSTRAINT IF EXISTS "WasteStockMovement_kind_check";
ALTER TABLE "WasteStockMovement"
  ADD CONSTRAINT "WasteStockMovement_kind_check"
  CHECK ("kind" IN (
    'SALE', 'DONATION', 'DIRECT_DESTINATION', 'DISPOSAL',
    'RESERVE', 'RELEASE', 'PROCESSING',
    'SORTING_IN', 'SORTING_REVERSAL', 'FIELD_IN'
  ));

COMMIT;
