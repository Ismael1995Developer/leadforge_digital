"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePackageLabels } from "@frontend/components/panel/saas/usePackageLabels";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import type {
  AdminAgreementDTO,
  AdminAgreementList,
} from "@backend/lib/saas-agreements/admin";
import {
  AGREEMENT_CATEGORIES,
  CATEGORY_LABEL,
  DISPLAY_STATUSES,
  STATUS_LABEL,
} from "@backend/lib/saas-agreements/profile";
import { formatSaoPaulo } from "../dates";
import {
  ADESOES_EVENT,
  CONVENIOS_URL,
  fieldCls,
  labelCls,
  trialWarning,
} from "./api";
import { ConvenioAcoes, ConvenioStatus } from "./ConvenioAcoes";
import { ConvenioFormModal } from "./ConvenioFormModal";
import { describeRules, matchesSearch } from "./convenio-form";

export const CONVENIOS_PATH = "/dashboard/saas/crescimento/convenios";

/** Convênios (Feature-078/079): lista com busca e filtros, e o cadastro. */
export function SaasConveniosSection() {
  const packageLabels = usePackageLabels() as Record<string, string>;
  const [list, setList] = useState<AdminAgreementList | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<AdminAgreementDTO | "new" | null>(
    null,
  );
  const [done, setDone] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch(CONVENIOS_URL, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("api");
        setList((await res.json()) as AdminAgreementList);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, [reload]);

  // Aprovar ou rejeitar uma adesão muda as contagens daqui.
  useEffect(() => {
    const again = () => setReload((n) => n + 1);
    window.addEventListener(ADESOES_EVENT, again);
    return () => window.removeEventListener(ADESOES_EVENT, again);
  }, []);

  const finish = (text: string) => {
    setEditing(null);
    setMessage(null);
    setDone(text);
    // Recarrega esta lista e os resultados.
    window.dispatchEvent(new Event(ADESOES_EVENT));
  };
  const edit = (row: AdminAgreementDTO | "new") => {
    setDone(null);
    setMessage(null);
    setEditing(row);
  };

  const shown = (list?.items ?? []).filter(
    (row) =>
      matchesSearch(row, search) &&
      (!category || row.profile.category === category) &&
      (!status || row.displayStatus === status),
  );

  return (
    <section aria-labelledby="convenios-titulo" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="convenios-titulo" className="text-base font-semibold">
            Convênios do LegisPro
          </h2>
          <p className="max-w-3xl text-sm text-navy-100/70">
            Cadastre parceiros como caixas de assistência e associações. O
            cliente usa o código no link do teste (dias grátis) ou no campo de
            cupom ao assinar (desconto).
          </p>
        </div>
        <Button type="button" onClick={() => edit("new")}>
          Novo convênio
        </Button>
      </div>

      {done ? (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-orange-200">
          {message}
        </p>
      ) : null}

      {list && list.items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="cv-busca" className={labelCls}>
              Buscar
            </label>
            <input
              id="cv-busca"
              type="search"
              className={fieldCls}
              placeholder="Nome ou código"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="cv-filtro-categoria" className={labelCls}>
              Categoria
            </label>
            <select
              id="cv-filtro-categoria"
              className={fieldCls}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">Todas</option>
              {AGREEMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="cv-filtro-situacao" className={labelCls}>
              Situação
            </label>
            <select
              id="cv-filtro-situacao"
              className={fieldCls}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">Todas</option>
              {DISPLAY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      {failed ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-orange-200">
            Não foi possível carregar os convênios.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : !list ? (
        <div aria-busy="true" aria-live="polite">
          <Skeleton className="h-16 w-full bg-white/10" />
          <span className="sr-only">Carregando convênios</span>
        </div>
      ) : shown.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          {list.items.length === 0
            ? "Nenhum convênio ainda."
            : "Nenhum convênio com estes filtros."}
        </p>
      ) : (
        <ul className="space-y-3">
          {shown.map((row) => {
            const days = row.rules.find((r) => r.type === "trial")?.days;
            const warning =
              days && row.displayStatus === "ACTIVE"
                ? trialWarning(list.trial, days)
                : null;
            return (
              <li key={row.id}>
                <Card className="border-white/10 bg-white/5 motion-safe:transition-colors hover:border-white/20">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">
                        <Link
                          href={`${CONVENIOS_PATH}/${row.id}`}
                          className="hover:underline"
                        >
                          {row.partnerName}
                        </Link>{" "}
                        <span className="font-mono text-sm text-navy-100/70">
                          {row.code}
                        </span>
                      </h3>
                      <ConvenioStatus status={row.displayStatus} />
                    </div>
                    <p className="text-sm text-navy-100/80">
                      {describeRules(row, packageLabels).join(" · ")}
                    </p>
                    <p className="text-xs text-navy-100/60">
                      {row.profile.category
                        ? `${CATEGORY_LABEL[row.profile.category]} · `
                        : ""}
                      Aprovadas: {row.counts.approved} · Em análise:{" "}
                      {row.counts.pending}
                      {row.usageLimit !== null
                        ? ` · limite de ${row.usageLimit}`
                        : ""}
                      {row.validUntil
                        ? ` · vencimento em ${formatSaoPaulo(row.validUntil)}`
                        : ""}
                    </p>
                    {warning ? (
                      <p role="status" className="text-sm text-amber-200">
                        {warning}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`${CONVENIOS_PATH}/${row.id}`}
                        className="px-2 text-sm underline"
                      >
                        Abrir
                      </Link>
                      <ConvenioAcoes
                        row={row}
                        onEdit={() => edit(row)}
                        onDone={finish}
                        onError={(text) => {
                          setDone(null);
                          setMessage(text);
                        }}
                      />
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {editing ? (
        <ConvenioFormModal
          row={editing === "new" ? null : editing}
          trial={list?.trial}
          onClose={() => setEditing(null)}
          onSaved={finish}
        />
      ) : null}
    </section>
  );
}
