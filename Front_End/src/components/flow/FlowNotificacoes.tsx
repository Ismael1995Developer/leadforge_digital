"use client";

/**
 * Central de notificações do cliente (Feature-053.3): lista por categoria,
 * lida, ler todas, arquivar e preferências. A tela só mostra o que a API
 * decidiu; quem filtra por preferência e organização é o servidor.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import {
  CATEGORY_LABEL,
  CLIENT_CATEGORIES,
  type ClientCategory,
  type ClientNotificationDTO,
} from "@backend/lib/saas-client-notifications/types";
import type { PreferenceDTO } from "@backend/lib/saas-client-notifications/repository";
import { flowFetch } from "./api";
import { NOTIFICATIONS_CHANGED } from "./FlowNotificationBell";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./FlowStates";

const BASE = "/api/flow/notificacoes";

export function FlowNotificacoes() {
  const [categoria, setCategoria] = useState<ClientCategory | "">("");
  const [arquivadas, setArquivadas] = useState(false);
  const [itens, setItens] = useState<ClientNotificationDTO[] | null>(null);
  const [prefs, setPrefs] = useState<PreferenceDTO[] | null>(null);
  const [erro, setErro] = useState<
    Parameters<typeof ErrorBlock>[0]["error"] | null
  >(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    const q = new URLSearchParams();
    if (categoria) q.set("categoria", categoria);
    if (arquivadas) q.set("arquivadas", "1");
    const res = await flowFetch<{ items: ClientNotificationDTO[] }>(
      `${BASE}?${q.toString()}`,
    );
    if (res.ok) {
      setItens(res.data.items);
      setErro(null);
    } else {
      setErro(res.error);
    }
  }, [categoria, arquivadas]);

  const carregarPrefs = useCallback(async () => {
    const res = await flowFetch<{ items: PreferenceDTO[] }>(
      `${BASE}/preferencias`,
    );
    if (res.ok) setPrefs(res.data.items);
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);
  useEffect(() => {
    void carregarPrefs();
  }, [carregarPrefs]);

  const mudou = async () => {
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    await carregar();
  };

  const acao = async (id: string, a: "ler" | "arquivar") => {
    setOcupado(true);
    const res = await flowFetch(`${BASE}/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ acao: a }),
    });
    if (!res.ok) setErro(res.error);
    else await mudou();
    setOcupado(false);
  };

  const lerTodas = async () => {
    setOcupado(true);
    const res = await flowFetch(`${BASE}/ler-todas`, { method: "POST" });
    if (!res.ok) setErro(res.error);
    else await mudou();
    setOcupado(false);
  };

  const alternar = async (p: PreferenceDTO) => {
    const res = await flowFetch(`${BASE}/preferencias`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: p.category, enabled: !p.enabled }),
    });
    if (!res.ok) setErro(res.error);
    else {
      await carregarPrefs();
      await mudou();
    }
  };

  const pendentes = (itens ?? []).some((n) => !n.readAt);

  return (
    <div className="space-y-8">
      <section aria-labelledby="notif-titulo" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 id="notif-titulo" className="text-xl font-semibold">
            Notificações
          </h1>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={ocupado || !pendentes || arquivadas}
            onClick={() => void lerTodas()}
          >
            Marcar todas como lidas
          </Button>
        </div>

        <div
          role="group"
          aria-label="Filtrar por categoria"
          className="flex flex-wrap gap-2"
        >
          {(["", ...CLIENT_CATEGORIES] as const).map((c) => (
            <button
              key={c || "todas"}
              type="button"
              aria-pressed={categoria === c}
              onClick={() => setCategoria(c)}
              className={`rounded-full border px-3 py-1.5 text-sm focus-visible:outline focus-visible:outline-2 ${
                categoria === c
                  ? "border-primary bg-primary/10 font-semibold"
                  : "border-border text-muted-foreground hover:bg-muted/60"
              }`}
            >
              {c ? CATEGORY_LABEL[c] : "Todas"}
            </button>
          ))}
          <label className="ml-auto flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={arquivadas}
              onChange={(e) => setArquivadas(e.target.checked)}
            />
            Ver arquivadas
          </label>
        </div>

        {erro && <ErrorBlock error={erro} onRetry={() => void carregar()} />}
        {!itens && !erro && <LoadingBlock />}
        {itens && itens.length === 0 && (
          <EmptyBlock
            title={
              arquivadas
                ? "Nenhuma notificação arquivada."
                : "Nenhuma notificação por aqui."
            }
            hint="Avisos da LeadForge sobre o seu plano e o produto aparecem aqui."
          />
        )}
        {itens && itens.length > 0 && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {itens.map((n) => (
              <li
                key={n.id}
                className={`space-y-1 px-4 py-3 ${n.readAt ? "" : "bg-muted/40"}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {!n.readAt && (
                    <span
                      className="h-2 w-2 rounded-full bg-primary"
                      role="img"
                      aria-label="Não lida"
                    />
                  )}
                  <span className="font-medium">{n.title}</span>
                  <span className="rounded-full border border-border px-2 text-xs text-muted-foreground">
                    {CATEGORY_LABEL[n.category]}
                  </span>
                  {n.critical && (
                    <span className="rounded-full bg-destructive/10 px-2 text-xs font-semibold text-destructive">
                      Importante
                    </span>
                  )}
                  <time
                    dateTime={n.createdAt}
                    className="ml-auto text-xs text-muted-foreground"
                  >
                    {new Date(n.createdAt).toLocaleString("pt-BR")}
                  </time>
                </div>
                <p className="text-sm text-muted-foreground">{n.body}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {n.href && (
                    <Link
                      href={n.href}
                      onClick={() => !n.readAt && void acao(n.id, "ler")}
                      className="rounded-md px-2 py-1 text-sm font-medium underline focus-visible:outline focus-visible:outline-2"
                    >
                      Abrir
                    </Link>
                  )}
                  {!n.readAt && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={ocupado}
                      onClick={() => void acao(n.id, "ler")}
                    >
                      Marcar como lida
                    </Button>
                  )}
                  {!n.archivedAt && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={ocupado}
                      onClick={() => void acao(n.id, "arquivar")}
                    >
                      Arquivar
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="pref-titulo" className="space-y-3">
        <h2 id="pref-titulo" className="text-lg font-semibold">
          O que você quer receber
        </h2>
        <p className="text-sm text-muted-foreground">
          Sistema e Financeiro não podem ser desligados. Avisos marcados como
          importantes chegam sempre. Promoções só chegam se você ligar.
        </p>
        {prefs && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {prefs.map((p) => (
              <li
                key={p.category}
                className="flex items-center justify-between gap-3 px-4 py-2"
              >
                <label
                  htmlFor={`pref-${p.category}`}
                  className="text-sm font-medium"
                >
                  {CATEGORY_LABEL[p.category]}
                  {p.locked && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      (sempre ligada)
                    </span>
                  )}
                </label>
                <input
                  id={`pref-${p.category}`}
                  type="checkbox"
                  checked={p.enabled}
                  disabled={p.locked}
                  onChange={() => void alternar(p)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
