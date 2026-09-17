/**
 * Tenant padrão da instalação — arquivo-folha, sem dependência nenhuma.
 *
 * Mora fora de `context.ts` porque aquele módulo carrega Prisma e NextAuth, e
 * 38 suítes o dublam com `vi.mock`. Quem só precisa do NOME do tenant padrão
 * (as portas de sistema de Financeiro e Precifica) passava a depender de um
 * mock alheio estar completo — e quebrava quando não estava, por um motivo
 * que não tinha nada a ver com o teste.
 *
 * `context.ts` reexporta daqui, então nada que já importava de lá muda.
 */

/**
 * Compatibilidade de rollout: instalações existentes viram o tenant
 * DEFAULT_TENANT_ID. O valor fica centralizado aqui; regras de negócio não
 * podem voltar a declarar "leadforge" localmente.
 */
export function getDefaultTenantId(): string {
  return process.env.DEFAULT_TENANT_ID?.trim() || "leadforge";
}
