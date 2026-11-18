"use client";

import { useEffect, useState } from "react";
import { maskCpfCnpj } from "@backend/lib/shared/masks";
import {
  CLIENT_PERSON_TYPES,
  CLIENT_PERSON_TYPE_LABELS,
  type ClientPersonType,
} from "@backend/lib/clientes/types";
import {
  CONTRACT_DURATIONS,
  CONTRACT_DURATION_LABELS,
  type ContractDTO,
} from "@backend/lib/contratos/types";

interface ProposalOption {
  id: string;
  title: string;
  clientId: string | null;
  clientName?: string | null;
  total: number;
  billingPlanVersion?: number | null;
  contractTermMonths?: number | null;
  recurringCadenceMonths?: number | null;
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const inputCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white placeholder:text-navy-100/30 focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";
const labelCls = "mb-1 block text-xs font-medium text-navy-100/60";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function ContractForm({
  onSuccess,
  onCancel,
}: {
  onSuccess: (contract: ContractDTO) => void;
  onCancel: () => void;
}) {
  const [proposals, setProposals] = useState<ProposalOption[]>([]);
  const [proposalId, setProposalId] = useState("");
  const [duration, setDuration] = useState("MONTHLY");
  const [autoRenew, setAutoRenew] = useState(true);
  const [renewalAdjustmentPct, setRenewalAdjustmentPct] = useState("");
  const [startDate, setStartDate] = useState(todayStr());
  const [clientId, setClientId] = useState<string | null>(null);
  const [personType, setPersonType] = useState<ClientPersonType | "">("");
  const [cpfCnpj, setCpfCnpj] = useState("");
  const [clientHasDoc, setClientHasDoc] = useState(false);
  const [loadingClient, setLoadingClient] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/painel/propostas?status=ACCEPTED&pageSize=100")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.proposals && setProposals(j.proposals))
      .catch(() => {});
  }, []);

  const selected = proposals.find((p) => p.id === proposalId);

  useEffect(() => {
    if (selected?.billingPlanVersion !== 2) return;
    const recurrenceByMonths: Record<number, string> = {
      1: "MONTHLY",
      3: "QUARTERLY",
      6: "SEMIANNUAL",
      12: "YEARLY",
    };
    setDuration(recurrenceByMonths[selected.recurringCadenceMonths ?? 1]);
  }, [selected?.billingPlanVersion, selected?.recurringCadenceMonths]);

  useEffect(() => {
    if (!selected?.clientId) {
      setClientId(null);
      setPersonType("");
      setCpfCnpj("");
      setClientHasDoc(false);
      return;
    }
    setLoadingClient(true);
    setClientId(selected.clientId);
    fetch(`/api/painel/clientes/${selected.clientId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.client) return;
        const pt = j.client.personType ?? "";
        const doc = j.client.cpfCnpj ? maskCpfCnpj(j.client.cpfCnpj) : "";
        setPersonType(pt);
        setCpfCnpj(doc);
        setClientHasDoc(!!pt && !!doc);
      })
      .finally(() => setLoadingClient(false));
  }, [selected?.clientId]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!proposalId) {
      setError("Selecione uma proposta aceita");
      return;
    }
    if (!clientId) {
      setError("Essa proposta não tem cliente vinculado");
      return;
    }
    if (!personType || !cpfCnpj) {
      setError("Preencha o tipo de pessoa e o CPF/CNPJ do cliente");
      return;
    }
    setSubmitting(true);
    try {
      if (!clientHasDoc) {
        const patchRes = await fetch(`/api/painel/clientes/${clientId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ personType, cpfCnpj }),
        });
        if (!patchRes.ok) {
          const pj = await patchRes.json().catch(() => ({}));
          throw new Error(
            pj.error || pj.issues?.[0]?.message || "Erro ao salvar CPF/CNPJ",
          );
        }
      }
      const res = await fetch("/api/painel/contratos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposalId,
          duration,
          autoRenew,
          startDate,
          renewalAdjustmentPct: renewalAdjustmentPct || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Erro ao gerar contrato");
      onSuccess(json.contract);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao gerar contrato");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className={labelCls} htmlFor="proposalId">
          Proposta aceita *
        </label>
        <select
          id="proposalId"
          className={inputCls}
          value={proposalId}
          onChange={(e) => setProposalId(e.target.value)}
        >
          <option value="" className="bg-navy-950">
            Selecione uma proposta...
          </option>
          {proposals.map((p) => (
            <option key={p.id} value={p.id} className="bg-navy-950">
              {p.title}
              {p.clientName ? ` — ${p.clientName}` : ""} ({brl.format(p.total)})
            </option>
          ))}
        </select>
        {proposals.length === 0 && (
          <p className="mt-1 text-xs text-navy-100/40">
            Nenhuma proposta aceita encontrada. Aceite uma proposta antes de
            gerar o contrato.
          </p>
        )}
      </div>

      {selected && (
        <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <p className="text-xs text-navy-100/50">
            Cliente:{" "}
            <span className="font-medium text-white">
              {selected.clientName || "—"}
            </span>
          </p>
          {loadingClient && (
            <p className="mt-1 text-xs text-navy-100/40">
              Carregando dados do cliente...
            </p>
          )}
        </div>
      )}

      {clientHasDoc ? (
        <div className="rounded-lg border border-white/10 bg-navy-950/40 p-3">
          <p className="text-xs text-navy-100/50">
            {personType === "PJ" ? "CNPJ" : "CPF"}:{" "}
            <span className="font-medium text-white">{cpfCnpj}</span>
            <span className="ml-2 text-navy-100/30">
              ({CLIENT_PERSON_TYPE_LABELS[personType as ClientPersonType]})
            </span>
          </p>
        </div>
      ) : (
        <>
          <div>
            <label className={labelCls}>Tipo de pessoa (do cliente)</label>
            <div className="inline-flex rounded-lg border border-white/10 bg-navy-950/40 p-1">
              {CLIENT_PERSON_TYPES.map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setPersonType(pt)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    personType === pt
                      ? "bg-blue-500 text-white"
                      : "text-navy-100/60 hover:text-white"
                  }`}
                >
                  {CLIENT_PERSON_TYPE_LABELS[pt]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className={labelCls} htmlFor="cpfCnpj">
              {personType === "PJ" ? "CNPJ" : "CPF"}
            </label>
            <input
              id="cpfCnpj"
              className={inputCls}
              placeholder={
                personType === "PJ" ? "00.000.000/0000-00" : "000.000.000-00"
              }
              inputMode="numeric"
              value={cpfCnpj}
              onChange={(e) => setCpfCnpj(maskCpfCnpj(e.target.value))}
            />
            <p className="mt-1 text-[11px] text-navy-100/40">
              Salvo no cadastro do cliente e reaproveitado em contratos futuros.
            </p>
          </div>
        </>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="duration">
            Vigência
          </label>
          {selected?.billingPlanVersion === 2 ? (
            <div
              id="duration"
              className="rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white"
            >
              {selected.contractTermMonths} meses
              <span className="ml-2 text-xs text-navy-100/45">
                (definida na proposta v2)
              </span>
            </div>
          ) : (
            <select
              id="duration"
              className={inputCls}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            >
              {CONTRACT_DURATIONS.map((d) => (
                <option key={d} value={d} className="bg-navy-950">
                  {CONTRACT_DURATION_LABELS[d]}
                </option>
              ))}
            </select>
          )}
        </div>
        <div>
          <label className={labelCls} htmlFor="startDate">
            Início
          </label>
          <input
            id="startDate"
            type="date"
            className={inputCls}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm text-navy-100/70">
        <input
          type="checkbox"
          checked={autoRenew}
          onChange={(e) => setAutoRenew(e.target.checked)}
          className="h-4 w-4 rounded border-white/20 bg-navy-950/60"
        />
        Renovar automaticamente ao final da vigência
      </label>

      {autoRenew && (
        <div>
          <label className={labelCls} htmlFor="renewalAdjustmentPct">
            Reajuste na renovação (%)
          </label>
          <input
            id="renewalAdjustmentPct"
            className={inputCls}
            placeholder="Ex.: 10 (opcional, sem reajuste se vazio)"
            inputMode="decimal"
            value={renewalAdjustmentPct}
            onChange={(e) => setRenewalAdjustmentPct(e.target.value)}
          />
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm font-medium text-navy-100/60 transition-colors hover:text-white"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-gradient-to-r from-orange-500 to-orange-400 px-5 py-2 text-sm font-semibold text-white shadow-lg transition-transform hover:scale-[1.03] disabled:opacity-50"
        >
          {submitting ? "Gerando..." : "Gerar contrato"}
        </button>
      </div>
    </form>
  );
}
