-- Feature-005: capacidade de ver a consolidação financeira da empresa,
-- concedida pelo dono a um agente de IA no espaço hub. Só acrescenta um valor
-- ao enum: nenhuma concessão existente muda, e sem concessão nova ninguém
-- ganha acesso.
ALTER TYPE "FinanceGrantCapability" ADD VALUE 'CONSOLIDATED';
