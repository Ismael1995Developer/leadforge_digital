"use client";

import { useState } from "react";

import { MetodosAcessoCard } from "@/components/panel/conta/MetodosAcessoCard";
import { SegurancaCard } from "@/components/panel/conta/SegurancaCard";
import {
  securityReauth,
  showAccessMethods,
} from "@/components/panel/conta/metodos-acesso-view";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { ProgressBar } from "@/components/panel/shared/ProgressBar";
import type { AccessMethodsView } from "@backend/lib/auth/social/account";
import type { SignupHome } from "@backend/lib/saas-signup/view";

/** Feature-076.7: volta do provedor para esta mesma tela. */
const RETURN_TO = "/cadastro/painel";

function formatEnds(value: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(value));
}

export function CadastroPainel({
  initial,
  email,
  methods = null,
  notice = null,
}: {
  initial: SignupHome;
  email: string;
  /** Feature-076.7: métodos de acesso (senha e provedores) da conta. */
  methods?: AccessMethodsView | null;
  /** Texto do `?social=…` da volta do provedor, já validado no servidor. */
  notice?: string | null;
}) {
  const [home, setHome] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<"defer" | "provision" | null>(null);

  const act = async (action: "defer" | "provision") => {
    setLoading(action);
    setError(null);
    try {
      const res = await fetch("/api/auth/cadastro/concluir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        deferred?: boolean;
        endsAt?: string;
        organizationName?: string;
        /** Legispro: caminho da contratação (sempre relativo ao próprio site). */
        next?: string;
      };
      if (!res.ok) {
        setError(json.error ?? "Não foi possível continuar.");
        return;
      }
      if (json.deferred) {
        setHome((current) => ({ ...current, deferred: true }));
        return;
      }
      // Só caminho relativo do próprio site (nunca "//host" nem URL completa).
      if (json.next && /^\/(?!\/)/.test(json.next)) {
        window.location.assign(json.next);
        return;
      }
      setHome((current) => ({
        ...current,
        provisioned: true,
        endsAt: json.endsAt ?? null,
        promotionApplies: Boolean(json.endsAt),
        organizationName: json.organizationName ?? current.organizationName,
      }));
    } catch {
      setError("Não foi possível continuar.");
    } finally {
      setLoading(null);
    }
  };

  const step = home.emailVerified ? 4 : 3;
  // Legispro (Feature-032.3): mesmo trial do Flow; só o nome do produto muda.
  const isLegispro = home.productKey === "erp_juridico";

  return (
    <main className="min-h-screen bg-background px-4 py-8 text-foreground">
      <div className="mx-auto w-full max-w-lg space-y-4">
        <Card>
          <CardHeader className="space-y-4">
            <p className="text-sm text-muted-foreground">Etapa {step} de 4</p>
            <ol className="flex flex-wrap gap-2">
              {["Organização", "Acesso", "E-mail", "Segurança"].map(
                (label, index) => {
                  const current = index + 1 === step;
                  return (
                    <li key={label} aria-current={current ? "step" : undefined}>
                      <Badge variant={current ? "secondary" : "default"}>
                        {label}
                      </Badge>
                    </li>
                  );
                },
              )}
            </ol>
            <ProgressBar
              percent={(step / 4) * 100}
              label="Progresso do cadastro"
              valueText={`Etapa ${step} de 4`}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            <h1 className="text-xl font-semibold">{home.organizationName}</h1>
            <div className="flex flex-wrap gap-2">
              <Badge>{isLegispro ? "Legispro" : "Free"}</Badge>
              {home.promotionApplies ? (
                <Badge variant="warning">Benefício até a data abaixo</Badge>
              ) : null}
              <Badge variant="success">Sem cobrança</Badge>
            </div>

            {!home.emailVerified ? (
              <p className="text-sm">
                Confirme o e-mail antes de continuar. A organização ainda não
                existe.
              </p>
            ) : (
              <>
                {/* O SegurancaCard usa as cores do painel escuro; sobre o
                    fundo claro daqui o título sumia (Bug-019). */}
                <div className="rounded-2xl bg-navy-950">
                  <SegurancaCard
                    email={email}
                    enabled={home.twoFactorEnabled}
                    backupCount={home.backupCodesRemaining}
                    hasPassword={methods?.hasPassword ?? true}
                    reauth={securityReauth(methods, RETURN_TO)}
                    // Bug-020: sem isto o painel só via o 2FA ao recarregar.
                    onEnabledChange={(on) =>
                      setHome((current) => ({
                        ...current,
                        twoFactorEnabled: on,
                      }))
                    }
                  />
                </div>
                {showAccessMethods(methods) ? (
                  <div className="rounded-2xl bg-navy-950">
                    <MetodosAcessoCard
                      methods={methods}
                      notice={notice}
                      returnTo={RETURN_TO}
                    />
                  </div>
                ) : null}
                {!home.twoFactorEnabled && !home.deferred ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={loading !== null}
                    onClick={() => void act("defer")}
                  >
                    {loading === "defer" ? "Salvando…" : "Adiar uma vez"}
                  </Button>
                ) : null}
                {home.deferred ? (
                  <p className="text-sm">
                    A verificação em duas etapas foi adiada uma vez. Isso não
                    inicia o período de teste.
                  </p>
                ) : null}
                {(home.twoFactorEnabled || home.deferred) &&
                !home.provisioned ? (
                  <Button
                    type="button"
                    variant="primaryContrast"
                    disabled={loading !== null}
                    onClick={() => void act("provision")}
                  >
                    {loading === "provision" ? "Criando…" : "Criar organização"}
                  </Button>
                ) : null}
              </>
            )}

            {error ? (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            ) : null}

            {home.provisioned && !home.endsAt ? (
              <p className="text-sm">
                Organização criada. Este produto não tem período de teste: o uso
                começa depois da contratação de um plano.
              </p>
            ) : null}
            {home.endsAt && home.promotionApplies ? (
              <p className="text-sm">
                Organização criada. Seu período de teste começou e não gera
                cobrança. O benefício vai até {formatEnds(home.endsAt)}.
              </p>
            ) : null}
            {home.endsAt && !home.promotionApplies ? (
              <p className="text-sm">
                A promoção terminou em {formatEnds(home.endsAt)}. A conta Free
                continua, sem cobrança.
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">Serviços da agência</h2>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul aria-label="Serviços contratados" className="min-h-8" />
            <p className="text-sm text-muted-foreground">
              Serviço da agência não faz parte do Free nem do período de teste.
            </p>
            <a
              href="/hub"
              className="inline-flex text-sm font-medium text-orange-700 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Abrir o Hub de projetos
            </a>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
