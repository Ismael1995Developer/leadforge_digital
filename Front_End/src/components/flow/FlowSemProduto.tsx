import Link from "next/link";

import { buttonVariants } from "@frontend/components/ui/Button";
import type { OrganizationWithoutFlow } from "@backend/lib/saas-quota/account";

/**
 * Aviso do `/flow` quando a organização não tem o Flow (Bug-050). Não
 * redireciona: a casa do tenant é `/flow`, e mandar para outro lugar formaria
 * laço. Com o LegisPro, o titular recebe o caminho que já existe; a entrada
 * emite link de uso único, por isso `prefetch={false}`, e só aceita o titular.
 */
export function FlowSemProduto({
  org,
  support,
}: {
  org: OrganizationWithoutFlow;
  /** Master em modo suporte: só lê, não entra como o cliente. */
  support: boolean;
}) {
  const podeEntrar = org.hasLegispro && org.isOwner && !support;
  return (
    <main className="mx-auto max-w-md px-6 py-12">
      <h1 className="text-xl font-semibold">
        {org.hasLegispro
          ? "Seu plano é do LegisPro"
          : "Esta organização não tem um plano ativo"}
      </h1>
      <p className="mt-2 text-muted-foreground">
        {org.hasLegispro
          ? podeEntrar
            ? "Esta organização usa o LegisPro, não o LeadForge Flow. Abra o escritório por aqui."
            : "Esta organização usa o LegisPro, não o LeadForge Flow. Entre pelo LegisPro com o seu acesso ou fale com o titular da conta."
          : "Nenhum produto está liberado para ela agora. Fale com o titular da conta ou com o nosso suporte."}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        {podeEntrar ? (
          <>
            <Link
              href="/api/saas/legispro/entrar"
              prefetch={false}
              className={buttonVariants({ variant: "primaryContrast" })}
            >
              Abrir LegisPro
            </Link>
            <Link
              href="/conta/plano?produto=erp_juridico"
              className="underline"
            >
              Ver plano
            </Link>
          </>
        ) : null}
        {support ? null : (
          <Link href="/api/auth/signout" prefetch={false} className="underline">
            Sair
          </Link>
        )}
      </div>
    </main>
  );
}
