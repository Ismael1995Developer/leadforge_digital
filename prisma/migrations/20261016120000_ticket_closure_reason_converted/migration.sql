-- Chamado encerrado por conversão em projeto (M3). Aditiva.
-- Rollback: o código deixa de gravar/ler o valor; o valor de enum permanece
-- (Postgres não remove valor de enum sem recriar o tipo).
ALTER TYPE "TicketClosureReason" ADD VALUE 'CONVERTED_TO_PROJECT';
