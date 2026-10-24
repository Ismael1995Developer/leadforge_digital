/**
 * De qual tenant é a notificação que ESTE usuário pode ler.
 *
 * A resposta vem do servidor, nunca da requisição — e é PROVADA, não só lida.
 * `getCurrentTenantId()` devolve o que o JWT afirma. O token é emitido pelo
 * servidor, mas envelhece: quem perdeu o vínculo com um tenant continua com a
 * claim dele até a sessão expirar. Sem conferência no banco, essa pessoa
 * seguiria lendo, por horas, as notificações daquele tenant. É a mesma
 * disciplina que a hotfix financeira fixou para dinheiro (`FinanceScope`), e a
 * mesma função (`assertTenantMembership`) faz a prova aqui.
 *
 * Uma exceção, e ela é estreita: o usuário LEGADO. Existem usuários sem
 * nenhum `TenantMembership` (o vínculo é posterior aos primeiros cadastros), e
 * eles sempre operaram no tenant padrão — o monitor de atividade, por exemplo,
 * grava as notificações deles nele. Exigir vínculo de todos os deixaria essas
 * pessoas mudas, uma regressão silenciosa. Por isso o tenant padrão passa
 * quando, e só quando, a pessoa NUNCA teve vínculo com tenant nenhum:
 *
 * - quem é membro de outro tenant e traz a claim do padrão é um token velho ou
 *   forjado, e recebe 403;
 * - quem teve o vínculo REVOGADO também recebe 403. Contar só os vínculos
 *   ativos trataria uma pessoa desligada como "legado" e devolveria o acesso
 *   que a revogação tirou.
 */

import { ForbiddenError } from "@backend/lib/api";
import { prisma } from "@backend/lib/prisma";
import { assertTenantMembership } from "@backend/lib/tenant/assert-membership";
import { getCurrentTenantId } from "@backend/lib/tenant/context";
import { getDefaultTenantId } from "@backend/lib/tenant/default";

export async function resolveNotificationTenantId(user: {
  id: string;
}): Promise<string> {
  const tenantId = await getCurrentTenantId();

  try {
    // `master: false` de propósito: notificação é PESSOAL. Mesmo um Master só
    // lê as do tenant a que a própria sessão pertence.
    return await assertTenantMembership({ user, tenantId, master: false });
  } catch (error) {
    if (!(error instanceof ForbiddenError)) throw error;
    if (tenantId !== getDefaultTenantId()) throw error;

    // Qualquer vínculo, ativo ou não: o legado é quem NUNCA teve um.
    const vinculos = await prisma.tenantMembership.count({
      where: { userId: user.id },
    });
    if (vinculos === 0) return tenantId; // usuário legado
    throw error;
  }
}
