import { SaasCatalogError } from "./publication";

/**
 * Escopo que o servidor já autorizou.
 *
 * Não construa isto com `organizationId` vindo do corpo da requisição.
 * O chamador carrega a organização pela sessão (ou, nesta etapa, pelo
 * teste) e só então chama `fromLoadedRow`.
 */
export class AuthorizedOrganizationScope {
  private constructor(readonly organizationId: string) {}

  static fromLoadedRow(row: { id: string }): AuthorizedOrganizationScope {
    if (typeof row.id !== "string" || row.id.length < 8) {
      throw new SaasCatalogError(
        "SCOPE_MISMATCH",
        "organização autorizada ausente",
      );
    }
    return new AuthorizedOrganizationScope(row.id);
  }
}
