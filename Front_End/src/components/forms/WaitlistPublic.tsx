"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { WaitlistForm } from "@/components/forms/WaitlistForm";
import type { PublicWaitlistDTO } from "@backend/lib/saas-waitlist/repository";

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error" }
  | { kind: "ready"; list: PublicWaitlistDTO };

/**
 * Página pública da lista de espera (Feature-055.2). Lê o DTO mínimo pela rota
 * pública (nunca o banco), então a página não precisa de acesso ao servidor e
 * mostra só o que o visitante pode ver. Inscrição e descadastro: `WaitlistForm`.
 */
export function WaitlistPublic({
  slug,
  mode,
}: {
  slug: string;
  mode: "subscribe" | "unsubscribe";
}) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let alive = true;
    fetch(`/api/public/saas/lista-espera/${encodeURIComponent(slug)}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!alive) return;
        if (res.status === 404) return setState({ kind: "missing" });
        if (!res.ok) return setState({ kind: "error" });
        setState({
          kind: "ready",
          list: (await res.json()) as PublicWaitlistDTO,
        });
      })
      .catch(() => alive && setState({ kind: "error" }));
    return () => {
      alive = false;
    };
  }, [slug]);

  if (state.kind === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Carregando…
      </p>
    );
  }
  if (state.kind === "missing") {
    return (
      <p role="status" className="rounded-lg border border-border p-4">
        Esta lista não foi encontrada.
      </p>
    );
  }
  if (state.kind === "error") {
    return (
      <p role="alert" className="rounded-lg border border-border p-4">
        Não foi possível carregar a página agora. Tente de novo em instantes.
      </p>
    );
  }

  const { list } = state;
  if (mode === "unsubscribe") {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Sair da lista de espera</h1>
        <p className="text-muted-foreground">
          Informe o e-mail usado na inscrição. Removemos o seu nome e o seu
          interesse e não enviaremos mais avisos sobre esta lista.
        </p>
        <WaitlistForm slug={slug} list={list} mode="unsubscribe" />
        <p className="text-sm">
          <Link href={`/lista-espera/${slug}`} className="underline">
            Voltar
          </Link>
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{list.title}</h1>
        <p className="text-muted-foreground">{list.description}</p>
      </header>
      <WaitlistForm slug={slug} list={list} />
      <p className="text-sm text-muted-foreground">
        Quer sair da lista?{" "}
        <Link href={`/lista-espera/${slug}/sair`} className="underline">
          Remover meu e-mail
        </Link>
        .
      </p>
    </div>
  );
}
