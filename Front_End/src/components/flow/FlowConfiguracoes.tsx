"use client";

/**
 * Perfil e segurança do cliente SaaS (Feature-017.6): reaproveita o
 * `SegurancaCard` do cadastro (2FA e códigos de reserva), sem cópia. O cartão
 * usa as cores do painel escuro; sobre o fundo do Flow ele ganha o mesmo
 * contêiner escuro que o cadastro usa (Bug-019).
 */

import { MetodosAcessoCard } from "@/components/panel/conta/MetodosAcessoCard";
import { SegurancaCard } from "@/components/panel/conta/SegurancaCard";
import type { AccessMethodsView } from "@backend/lib/auth/social/account";
import type { FlowSecurityDTO } from "@backend/lib/saas-quota/account";

const RETURN_TO = "/flow/configuracoes";

/**
 * Feature-076.6: o cartão de métodos de acesso só aparece quando há algo a
 * fazer com provedor externo (provedor ligado para vincular, provedor já
 * vinculado, ou conta sem senha). Com os provedores desligados e a conta só
 * com senha, a tela fica como antes.
 */
function showMethods(m: AccessMethodsView | null): m is AccessMethodsView {
  return (
    !!m &&
    m.eligible &&
    (m.linkable.length > 0 || m.identities.length > 0 || !m.hasPassword)
  );
}

export function FlowConfiguracoes({
  security,
  methods = null,
  notice = null,
}: {
  security: FlowSecurityDTO;
  methods?: AccessMethodsView | null;
  notice?: string | null;
}) {
  const reauthIdentity = methods?.identities.find((i) => i.providerEnabled);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Configurações</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Conta: <span className="text-foreground">{security.email}</span>
        </p>
      </div>
      <div className="max-w-lg rounded-2xl bg-navy-950">
        <SegurancaCard
          email={security.email}
          enabled={security.twoFactorEnabled}
          backupCount={security.backupCodesRemaining}
          hasPassword={methods?.hasPassword ?? true}
          reauth={
            reauthIdentity
              ? {
                  provider: reauthIdentity.provider,
                  label: reauthIdentity.label,
                  done: methods?.reauthenticated ?? false,
                  returnTo: RETURN_TO,
                }
              : null
          }
        />
      </div>
      {showMethods(methods) && (
        <div className="max-w-lg rounded-2xl bg-navy-950">
          <MetodosAcessoCard
            methods={methods}
            notice={notice}
            returnTo={RETURN_TO}
          />
        </div>
      )}
    </div>
  );
}
