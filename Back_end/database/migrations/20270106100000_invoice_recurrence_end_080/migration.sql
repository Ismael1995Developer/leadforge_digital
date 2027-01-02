-- Feature-080: fim de série recorrente. Só acrescenta duas colunas opcionais,
-- sem default e sem backfill: toda série existente segue sem fim.
ALTER TABLE "Invoice" ADD COLUMN "recurrenceEndDate" TIMESTAMP(3),
ADD COLUMN "recurrenceMaxOccurrences" INTEGER;
