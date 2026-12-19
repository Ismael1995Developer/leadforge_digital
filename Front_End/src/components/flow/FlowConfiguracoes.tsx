"use client";

/**
 * Perfil e segurança do cliente SaaS (Feature-017.6): reaproveita o
 * `SegurancaCard` do cadastro (2FA e códigos de reserva), sem cópia. O cartão
 * usa as cores do painel escuro; sobre o fundo do Flow ele ganha o mesmo
 * contêiner escuro que o cadastro usa (Bug-019).
 */

import { MetodosAcessoCard } from "@/components/panel/conta/MetodosAcessoCard";
import { SegurancaCard } from "@/components/panel/conta/SegurancaCard";
import {
  securityReauth,
  showAccessMethods,
} from "@/components/panel/conta/metodos-acesso-view";
import type { AccessMethodsView } from "@backend/lib/auth/social/account";
import type { FlowSecurityDTO } from "@backend/lib/saas-quota/account";

const RETURN_TO = "/flow/configuracoes";

export function FlowConfiguracoes({
  security,
  methods = null,
  notice = null,
}: {
  security: FlowSecurityDTO;
  methods?: AccessMethodsView | null;
  notice?: string | null;
}) {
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
          reauth={securityReauth(methods, RETURN_TO)}
        />
      </div>
      {showAccessMethods(methods) && (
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
