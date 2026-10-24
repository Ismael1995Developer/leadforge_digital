-- Vínculo Cliente LeadForge -> Projeto Bolten (PR 2 da integração). Só
-- acrescenta o valor ao enum; nenhum dado existente é alterado. O índice que
-- usa o valor fica na migration seguinte: o Postgres não deixa usar um valor
-- novo de enum na mesma transação em que ele foi criado.
ALTER TYPE "IntegrationPlatform" ADD VALUE IF NOT EXISTS 'BOLTEN';
