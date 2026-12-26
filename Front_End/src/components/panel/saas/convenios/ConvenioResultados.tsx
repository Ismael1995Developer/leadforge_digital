"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Bar, Stat } from "@frontend/components/panel/shared/Stat";
import { Button } from "@frontend/components/ui/Button";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import {
  AGREEMENT_CATEGORIES,
  CATEGORY_LABEL,
  DISPLAY_STATUSES,
  STATUS_LABEL,
} from "@backend/lib/saas-agreements/profile";
import type { AgreementResultsDTO } from "@backend/lib/saas-agreements/results";
import { ADESOES_EVENT, CONVENIOS_URL, fieldCls, labelCls } from "./api";
import { ConvenioStatus } from "./ConvenioAcoes";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (ratio: number | null) =>
  ratio === null
    ? "—"
    : `${(ratio * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

const PERIODS = [
  ["", "Todo o período"],
  ["30", "Últimos 30 dias"],
  ["90", "Últimos 90 dias"],
  ["365", "Últimos 12 meses"],
] as const;

/**
 * Indicadores dos convênios (Feature-079). Os números vêm prontos do servidor;
 * o período é o da adesão. Com `convenioId`, mostra só aquele convênio.
 */
export function ConvenioResultados({ convenioId }: { convenioId?: string }) {
  const [filters, setFilters] = useState({
    dias: "",
    convenio: convenioId ?? "",
    categoria: "",
    situacao: "",
  });
  const [data, setData] = useState<AgreementResultsDTO | null>(null);
  /** Convênios vistos sem filtro, para o seletor de instituição. */
  const [names, setNames] = useState<[string, string][]>([]);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);

  const query = new URLSearchParams(
    Object.entries(filters).filter(([, v]) => v !== ""),
  ).toString();

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch(`${CONVENIOS_URL}/resultados?${query}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("api");
        const body = (await res.json()) as AgreementResultsDTO;
        setData(body);
        if (query === "") {
          setNames(
            body.rows
              .map((r): [string, string] => [r.id, r.partnerName])
              .sort((a, b) => a[1].localeCompare(b[1], "pt-BR")),
          );
        }
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, [query, reload]);

  useEffect(() => {
    const again = () => setReload((n) => n + 1);
    window.addEventListener(ADESOES_EVENT, again);
    return () => window.removeEventListener(ADESOES_EVENT, again);
  }, []);

  const select = (
    key: keyof typeof filters,
    label: string,
    options: readonly (readonly [string, string])[],
  ) => (
    <div>
      <label htmlFor={`cr-${key}`} className={labelCls}>
        {label}
      </label>
      <select
        id={`cr-${key}`}
        className={fieldCls}
        value={filters[key]}
        onChange={(e) => setFilters((f) => ({ ...f, [key]: e.target.value }))}
      >
        {options.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );

  const t = data?.totals;
  const best = Math.max(1, ...(data?.rows ?? []).map((r) => r.paying));
  return (
    <section aria-labelledby="cr-titulo" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="cr-titulo" className="text-base font-semibold">
            Resultados
          </h2>
          <p className="text-sm text-navy-100/70">
            Situação atual de quem aderiu no período escolhido.
          </p>
        </div>
        <div className="flex gap-4 text-sm">
          {(["csv", "xlsx"] as const).map((format) => (
            <a
              key={format}
              className="underline"
              href={`${CONVENIOS_URL}/exportar?${query ? `${query}&` : ""}formato=${format}`}
            >
              {format === "csv" ? "Exportar CSV" : "Exportar Excel"}
            </a>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {select("dias", "Período da adesão", PERIODS)}
        {convenioId ? null : (
          <>
            {select("convenio", "Instituição", [["", "Todas"], ...names])}
            {select("categoria", "Categoria", [
              ["", "Todas"],
              ...AGREEMENT_CATEGORIES.map(
                (c) => [c, CATEGORY_LABEL[c]] as const,
              ),
            ])}
            {select("situacao", "Situação do convênio", [
              ["", "Todas"],
              ...DISPLAY_STATUSES.map((s) => [s, STATUS_LABEL[s]] as const),
            ])}
          </>
        )}
      </div>

      {failed ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os resultados.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : !data || !t ? (
        <div aria-busy="true" aria-live="polite">
          <Skeleton className="h-24 w-full bg-white/10" />
          <span className="sr-only">Carregando resultados</span>
        </div>
      ) : (
        <>
          {data.truncated ? (
            <p role="alert" className="text-sm text-orange-200">
              Há adesões demais para somar de uma vez: os números estão
              incompletos. Escolha um período menor ou um convênio.
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {convenioId ? null : (
              <>
                <Stat
                  label="Convênios ativos"
                  value={String(data.active)}
                  hint="agora, sem filtro"
                />
                <Stat
                  label="Em negociação"
                  value={String(data.negotiating)}
                  hint="agora, sem filtro"
                />
              </>
            )}
            <Stat
              label="Cadastros pelo teste"
              value={String(t.signups)}
              hint={`mais ${t.checkoutJoins} adesão(ões) ao assinar`}
            />
            <Stat label="Em teste grátis" value={String(t.onTrial)} />
            <Stat label="Assinaturas pagantes" value={String(t.paying)} />
            <Stat
              label="Conversão"
              value={pct(t.conversion)}
              hint={`${t.converted} já pagaram alguma vez`}
            />
            <Stat
              label="Cancelamentos"
              value={String(t.canceled)}
              hint="pagaram e não têm mais assinatura"
            />
            <Stat
              label="Receita recorrente por mês"
              value={brl(t.mrrCents)}
              hint="já com o desconto; anual dividido por 12"
            />
            <Stat
              label="Descontos concedidos"
              value={brl(t.discountCents)}
              hint="em cobranças pagas"
            />
          </div>
          {!convenioId && data.rows.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Melhor desempenho</h3>
              <ol className="divide-y divide-white/10 rounded-lg border border-white/10 text-sm">
                {data.rows.slice(0, 10).map((r) => (
                  <li key={r.id} className="space-y-1 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <Link
                          href={`/dashboard/saas/crescimento/convenios/${r.id}`}
                          className="font-medium hover:underline"
                        >
                          {r.partnerName}
                        </Link>
                        <ConvenioStatus status={r.displayStatus} />
                      </span>
                      <span className="text-navy-100/70">
                        {r.paying} pagante(s) · {brl(r.mrrCents)}/mês ·
                        conversão {pct(r.conversion)}
                      </span>
                    </div>
                    <Bar value={r.paying} max={best} />
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
