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
 * `DEFAULT_TENANT_ID` está definido, mas em branco. É erro de configuração, e
 * não há como saber que tenant a pessoa quis: por isso NENHUM é escolhido.
 */
export class DefaultTenantConfigError extends Error {
  constructor() {
    super(
      "DEFAULT_TENANT_ID está definido, mas vazio. Informe o tenant padrão ou " +
        "remova a variável — nenhum outro tenant é escolhido em seu lugar.",
    );
    this.name = "DefaultTenantConfigError";
  }
}

/**
 * Compatibilidade de rollout: instalações existentes viram o tenant
 * DEFAULT_TENANT_ID. O valor fica centralizado aqui; regras de negócio não
 * podem voltar a declarar "leadforge" localmente — e nada fora deste arquivo lê
 * a variável (há um teste que garante).
 *
 * - variável AUSENTE: o padrão histórico, `leadforge` (instalação de um tenant só);
 * - variável com valor: o valor, sem espaços nas pontas;
 * - variável DEFINIDA e em branco: lança. Antes, `""` caía em `leadforge` aqui e
 *   virava `tenantId: ""` no token em `auth.ts` — dois destinos para o mesmo
 *   erro, ambos silenciosos. `handleApiError` responde 500 e registra o erro.
 */
export function getDefaultTenantId(): string {
  const raw = process.env.DEFAULT_TENANT_ID;
  if (raw === undefined) return "leadforge";
  const id = raw.trim();
  if (!id) throw new DefaultTenantConfigError();
  return id;
}
