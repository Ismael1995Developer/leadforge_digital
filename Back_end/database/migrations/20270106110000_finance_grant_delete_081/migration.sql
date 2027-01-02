-- Feature-081: nova capacidade de concessão do Financeiro. Só cria o valor do
-- enum; NÃO concede nada a ninguém. Quem concede é o dono da conta, no painel.
ALTER TYPE "FinanceGrantCapability" ADD VALUE 'DELETE';
