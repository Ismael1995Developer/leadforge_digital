"use client";

import { useEffect, useState } from "react";
import { Modal } from "@frontend/components/panel/Modal";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Skeleton } from "@frontend/components/ui/Skeleton";
import type {
  AdminRedemptionDTO,
  RedemptionCheck,
} from "@backend/lib/saas-agreements/admin";
import { formatSaoPaulo } from "../dates";
import { ADESOES_EVENT, CONVENIOS_URL, fieldCls, labelCls, send } from "./api";

const URL_BASE = `${CONVENIOS_URL}/adesoes`;
const FILTERS = [
  ["pending", "Em análise"],
  ["approved", "Aprovadas"],
  ["rejected", "Rejeitadas"],
  ["", "Todas"],
] as const;

type Action = "aprovar" | "rejeitar" | "desativar" | "reativar";
const TITLE: Record<Action, string> = {
  aprovar: "Conferir e aprovar",
  rejeitar: "Rejeitar adesão",
  desativar: "Desativar o desconto",
  reativar: "Reativar o desconto",
};
const EFFECT: Record<Exclude<Action, "aprovar">, string> = {
  rejeitar:
    "O cliente fica sem o desconto e a OAB ou o CPF volta a poder ser usado. Os dias grátis já concedidos não mudam.",
  desativar:
    "O desconto para na próxima cobrança. O período desativado não conta nos meses do convênio.",
  reativar: "O desconto volta a valer na próxima cobrança.",
};

function badge(row: AdminRedemptionDTO) {
  if (row.status === "pending") return { label: "Em análise", v: "warning" };
  if (row.status === "rejected") return { label: "Rejeitada", v: "default" };
  return row.benefitActive
    ? { label: "Aprovada", v: "success" }
    : { label: "Desconto desativado", v: "warning" };
}

/**
 * Adesões dos convênios (Feature-078). O número da OAB e o CPF não são
 * guardados em texto: o Master consulta o cadastro oficial pelo nome, digita o
 * que achou e o servidor diz se confere.
 */
export function SaasAdesoesSection({ convenioId }: { convenioId?: string }) {
  // Na página do convênio, a lista é o histórico: começa com todas.
  const [filter, setFilter] = useState<string>(convenioId ? "" : "pending");
  const [items, setItems] = useState<AdminRedemptionDTO[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState<{
    row: AdminRedemptionDTO;
    action: Action;
  } | null>(null);
  const [oab, setOab] = useState("");
  const [cpf, setCpf] = useState("");
  const [reason, setReason] = useState("");
  const [check, setCheck] = useState<RedemptionCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setItems(null);
    setFailed(false);
    const query = new URLSearchParams({
      ...(filter ? { status: filter } : {}),
      ...(convenioId ? { convenio: convenioId } : {}),
    });
    fetch(`${URL_BASE}?${query}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error("api");
        setItems(((await res.json()) as { items: AdminRedemptionDTO[] }).items);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, [filter, convenioId, reload]);

  function start(row: AdminRedemptionDTO, action: Action) {
    setOab("");
    setCpf("");
    setReason("");
    setCheck(null);
    setError(null);
    setDone(null);
    setOpen({ row, action });
  }

  const identity = () => ({
    ...(open?.row.checks.oab ? { oab } : {}),
    ...(open?.row.checks.cpf ? { cpf } : {}),
  });
  const canCheck =
    open !== null &&
    (!open.row.checks.oab || oab.trim() !== "") &&
    (!open.row.checks.cpf || cpf.trim() !== "");
  const nothingToCheck =
    open !== null && !open.row.checks.oab && !open.row.checks.cpf;

  async function compare() {
    if (!open) return;
    setBusy(true);
    setError(null);
    const res = await send<RedemptionCheck>(
      `${URL_BASE}/${open.row.id}/conferir`,
      "POST",
      identity(),
    );
    setBusy(false);
    if ("error" in res) setError(res.error);
    else setCheck(res.data);
  }

  async function confirm() {
    if (!open) return;
    setBusy(true);
    setError(null);
    const url = `${URL_BASE}/${open.row.id}`;
    const res = await (open.action === "aprovar"
      ? send(`${url}/aprovar`, "POST", identity())
      : open.action === "rejeitar"
        ? send(`${url}/rejeitar`, "POST", { reason })
        : send(`${url}/beneficio`, "POST", {
            active: open.action === "reativar",
            reason,
          }));
    setBusy(false);
    if ("error" in res) {
      setError(res.error);
      return;
    }
    setOpen(null);
    setDone("Adesão atualizada.");
    setReload((n) => n + 1);
    window.dispatchEvent(new Event(ADESOES_EVENT));
  }

  const ready =
    open?.action === "aprovar"
      ? nothingToCheck || check?.matches === true
      : reason.trim().length >= 5;

  return (
    <section aria-labelledby="adesoes-titulo" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="adesoes-titulo" className="text-base font-semibold">
          Adesões
        </h2>
        <div>
          <label htmlFor="ad-filtro" className={labelCls}>
            Situação
          </label>
          <select
            id="ad-filtro"
            className={fieldCls}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            {FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {done ? (
        <p role="status" className="text-sm text-emerald-300">
          {done}
        </p>
      ) : null}
      {failed ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-orange-200">
            Não foi possível carregar as adesões.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => setReload((n) => n + 1)}
          >
            Tentar de novo
          </Button>
        </div>
      ) : !items ? (
        <div aria-busy="true" aria-live="polite">
          <Skeleton className="h-16 w-full bg-white/10" />
          <span className="sr-only">Carregando adesões</span>
        </div>
      ) : items.length === 0 ? (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma adesão nesta situação.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((row) => {
            const b = badge(row);
            return (
              <li key={row.id}>
                <Card className="border-white/10 bg-white/5">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold">
                        {row.holderName ?? row.organizationName}
                      </h3>
                      <Badge
                        variant={b.v as "success" | "warning" | "default"}
                        size="sm"
                      >
                        {b.label}
                      </Badge>
                    </div>
                    <p className="break-words text-sm text-navy-100/80">
                      {[
                        row.agreementCode,
                        row.email,
                        row.oabUf ? `OAB/${row.oabUf}` : null,
                        row.organizationName,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="text-xs text-navy-100/60">
                      {row.source === "trial"
                        ? "Pelo teste"
                        : "Pela assinatura"}{" "}
                      em {formatSaoPaulo(row.createdAt)}
                      {row.discount ? ` · ${row.discount}` : " · sem desconto"}
                      {row.reviewReason ? ` · Motivo: ${row.reviewReason}` : ""}
                    </p>
                    {row.status !== "rejected" ? (
                      <div className="flex flex-wrap gap-2">
                        {row.status === "pending" ? (
                          <Button
                            type="button"
                            onClick={() => start(row, "aprovar")}
                          >
                            Conferir e aprovar
                          </Button>
                        ) : row.discount ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              start(
                                row,
                                row.benefitActive ? "desativar" : "reativar",
                              )
                            }
                          >
                            {row.benefitActive
                              ? "Desativar desconto"
                              : "Reativar desconto"}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          className="text-red-300"
                          onClick={() => start(row, "rejeitar")}
                        >
                          Rejeitar
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {open ? (
        <Modal
          title={TITLE[open.action]}
          onClose={() => (busy ? undefined : setOpen(null))}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setOpen(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={busy || !ready}
                onClick={() => void confirm()}
              >
                {busy ? "Aguarde…" : "Confirmar"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              <strong>
                {open.row.holderName ?? open.row.organizationName}
              </strong>
              {open.row.oabUf ? ` · OAB/${open.row.oabUf}` : ""}
              {open.row.email ? ` · ${open.row.email}` : ""}
            </p>
            {open.action === "aprovar" ? (
              nothingToCheck ? (
                <p className="text-navy-100/80">
                  Este convênio não pede OAB nem CPF: confira pelo nome e pelo
                  e-mail.
                </p>
              ) : (
                <>
                  <p className="text-navy-100/80">
                    Procure a pessoa pelo nome no cadastro oficial e digite aqui
                    o que encontrou. O sistema diz se é o mesmo que ela
                    informou.
                  </p>
                  {open.row.checks.oab ? (
                    <div>
                      <label htmlFor="ad-oab" className={labelCls}>
                        Número da OAB no cadastro oficial
                      </label>
                      <input
                        id="ad-oab"
                        className={fieldCls}
                        autoComplete="off"
                        maxLength={20}
                        value={oab}
                        onChange={(e) => {
                          setOab(e.target.value);
                          setCheck(null);
                        }}
                      />
                    </div>
                  ) : null}
                  {open.row.checks.cpf ? (
                    <div>
                      <label htmlFor="ad-cpf" className={labelCls}>
                        CPF
                      </label>
                      <input
                        id="ad-cpf"
                        className={fieldCls}
                        autoComplete="off"
                        maxLength={20}
                        value={cpf}
                        onChange={(e) => {
                          setCpf(e.target.value);
                          setCheck(null);
                        }}
                      />
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || !canCheck}
                    onClick={() => void compare()}
                  >
                    Conferir
                  </Button>
                  {check ? (
                    check.matches ? (
                      <p role="status" className="text-emerald-300">
                        Confere com o que o cliente informou.
                      </p>
                    ) : (
                      <p role="alert" className="text-orange-200">
                        Não confere:{" "}
                        {[
                          check.oab === false ? "OAB" : null,
                          check.cpf === false ? "CPF" : null,
                        ]
                          .filter(Boolean)
                          .join(" e ")}
                        .
                      </p>
                    )
                  ) : null}
                </>
              )
            ) : (
              <>
                <p className="text-navy-100/80">{EFFECT[open.action]}</p>
                <div>
                  <label htmlFor="ad-motivo" className={labelCls}>
                    Motivo (fica na trilha; o cliente não vê)
                  </label>
                  <textarea
                    id="ad-motivo"
                    className={fieldCls}
                    rows={3}
                    maxLength={300}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </div>
              </>
            )}
            {error ? (
              <p role="alert" className="text-orange-200">
                {error}
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
