import { requireMasterAdmin } from "@backend/lib/auth-guard";
import { ObservabilidadeView } from "@frontend/components/panel/configuracoes/observabilidade/ObservabilidadeView";

export const dynamic = "force-dynamic";

/**
 * Tela de Observabilidade (Fase 7.7) — exclusiva de Administrador Master.
 * `requireMasterAdmin()` LANÇA (`UnauthorizedError`/`ForbiddenError`) pra
 * quem não é master — não tentamos renderizar uma tela de "sem permissão"
 * aqui; mesmo padrão de `dashboard/marca/page.tsx` com `requireAdmin()`.
 * Isso é a autoridade de verdade: esconder o ícone em Configurações (ver
 * `ConfiguracoesGrid`) é só UX, não controle de acesso — quem digitar a URL
 * direto esbarra neste `await` do mesmo jeito.
 */
export default async function ObservabilidadePage() {
  await requireMasterAdmin();
  return <ObservabilidadeView />;
}
