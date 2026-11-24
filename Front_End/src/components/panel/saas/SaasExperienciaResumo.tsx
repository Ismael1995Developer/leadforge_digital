"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@frontend/components/ui/Card";
import type { ExperienceOverview } from "@backend/lib/saas-experience/overview";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** "Sem dados" quando não há resposta; nunca um zero inventado. */
export function npsText(nps: number | null): string {
  return nps === null ? "Sem dados" : String(nps);
}

function Block({
  title,
  href,
  children,
}: {
  title: string;
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-1">
        <h3 className="text-sm text-navy-100/70">{title}</h3>
        {children}
        <Link href={href} className="text-xs underline">
          Abrir
        </Link>
      </CardContent>
    </Card>
  );
}

const Unavailable = () => (
  <p className="text-sm text-navy-100/60">Indisponível agora.</p>
);

/**
 * Visão geral da Experiência do Cliente (Feature-057.3): um número de cada
 * frente, vindo pronto do servidor. Um bloco fora do ar não esconde os outros.
 */
export function SaasExperienciaResumo() {
  const [data, setData] = useState<ExperienceOverview | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch("/api/painel/saas/experiencia/resumo")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("api"))))
      .then((j: ExperienceOverview) => vivo && setData(j))
      .catch(() => vivo && setErro(true));
    return () => {
      vivo = false;
    };
  }, []);

  return (
    <section aria-labelledby="xp-titulo" className="space-y-4">
      <div>
        <h2 id="xp-titulo" className="text-lg font-semibold">
          Experiência do Cliente
        </h2>
        <p className="text-sm text-navy-100/70">
          Satisfação, primeiros passos, lista de espera, fidelidade e
          recuperação, num lugar só.
        </p>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          Não foi possível carregar a visão geral.
        </p>
      )}
      {!data && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {data && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Block title="NPS (90 dias)" href="/dashboard/saas/experiencia/nps">
            {data.nps ? (
              <>
                <p className="text-2xl font-semibold">
                  {npsText(data.nps.score)}
                </p>
                <p className="text-xs text-navy-100/60">
                  {data.nps.responses} resposta(s)
                </p>
              </>
            ) : (
              <Unavailable />
            )}
          </Block>
          <Block
            title="Primeiros passos (LegisPro)"
            href="/dashboard/saas/experiencia/onboarding"
          >
            {data.onboarding ? (
              <p className="text-sm">
                {data.onboarding.completed} de {data.onboarding.organizations}{" "}
                concluíram · {data.onboarding.abandoned} abandonaram
              </p>
            ) : (
              <Unavailable />
            )}
          </Block>
          <Block
            title="Lista de espera"
            href="/dashboard/saas/experiencia/lista-espera"
          >
            {data.waitlist ? (
              <p className="text-sm">
                {data.waitlist.subscribed} inscrito(s) · {data.waitlist.invited}{" "}
                convidado(s) · {data.waitlist.converted} virou cliente
              </p>
            ) : (
              <Unavailable />
            )}
          </Block>
          <Block
            title="Fidelidade"
            href="/dashboard/saas/experiencia/fidelidade"
          >
            {data.loyalty ? (
              <p className="text-sm">
                Emitido {brl(data.loyalty.issuedCents)}
                {data.loyalty.returnedCents > 0
                  ? ` · devolvido ${brl(data.loyalty.returnedCents)}`
                  : ""}
              </p>
            ) : (
              <Unavailable />
            )}
          </Block>
          <Block
            title="Recuperação"
            href="/dashboard/saas/experiencia/recuperacao"
          >
            {data.recovery ? (
              <>
                <p className="text-sm">
                  {data.recovery.sent} mensagem(ns) ·{" "}
                  {data.recovery.recoveredOrganizations} cliente(s)
                  recuperado(s)
                </p>
                <p className="text-sm">
                  Receita recuperada{" "}
                  <strong>{brl(data.recovery.recoveredRevenueCents)}</strong>
                </p>
              </>
            ) : (
              <Unavailable />
            )}
          </Block>
        </div>
      )}
    </section>
  );
}
