/**
 * Dono dos anúncios do SaaS (Feature-019.6): a agência, tenant `leadforge`,
 * espaço `marketing`. Os anúncios são um comunicado da agência aos clientes;
 * o cliente nunca escreve nem lê o dono: só recebe o que o servidor seleciona
 * para a organização da sessão. Este é o único arquivo com o tenant fixo; a
 * exceção correspondente no teste de arquitetura cita o teste de integração
 * que prova o caminho (`announcements.integration.test.ts`).
 */
export const ANNOUNCEMENT_OWNER = {
  tenantId: "leadforge",
  space: "marketing",
} as const;
