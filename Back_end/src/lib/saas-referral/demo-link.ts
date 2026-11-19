/**
 * Uso do link pessoal de demonstração pela rota pública
 * `/afiliados/demo/[token]` (Feature-047.4). Mesmo padrão de `click.ts`: a
 * rota do Next chama o domínio, que é quem fala com o banco.
 */
import { prisma } from "@backend/lib/prisma";
import { enterAffiliateDemo, type DemoEntryResult } from "./demo";

export function openAffiliateDemoLink(
  token: unknown,
): Promise<DemoEntryResult> {
  return enterAffiliateDemo(prisma, { token });
}
