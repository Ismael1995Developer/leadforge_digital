"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import type { ProgramDTO } from "@backend/lib/saas-loyalty/repository";
import type { LoyaltyResults } from "@backend/lib/saas-loyalty/views";

const BASE = "/api/painel/saas/fidelidade";

const PRODUTOS = [
  { key: "erp_juridico", label: "LegisPro" },
  { key: "leadforge_flow", label: "LeadForge Flow" },
] as const;
const MARCO = {
  CONSECUTIVE_MONTHS: "meses pagos em dia, seguidos",
  PAID_RENEWALS: "renovações pagas",
} as const;
const RECOMPENSA = {
  CREDIT_FIXED: "crédito fixo",
  CREDIT_PERCENT: "desconto (crédito percentual)",
  SEATS: "assentos",
} as const;
const STATUS = {
  ACTIVE: { label: "Ativo", variant: "success" },
  PAUSED: { label: "Pausado", variant: "warning" },
  ENDED: { label: "Encerrado", variant: "default" },
} as const;

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Texto de uma recompensa; o valor vem do programa, não de cálculo da tela. */
export function rewardText(p: Pick<ProgramDTO, "rewardType" | "rewardAmount">) {
  if (p.rewardType === "CREDIT_FIXED") return brl(p.rewardAmount);
  if (p.rewardType === "CREDIT_PERCENT") {
    return `${(p.rewardAmount / 100).toLocaleString("pt-BR")}% da cobrança do marco`;
  }
  return `${p.rewardAmount} assento(s)`;
}

const VAZIO = {
  productKey: "erp_juridico",
  name: "",
  packages: [] as string[],
  milestoneType: "PAID_RENEWALS",
  milestoneValue: 6,
  rewardType: "CREDIT_FIXED",
  /** Em reais no campo; vira centavos ao enviar. */
  rewardInput: "10",
  graceDays: 7,
  expiresAfterDays: "",
  maxPerOrganization: 1,
};

async function enviar(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? "Não foi possível concluir.");
  }
}

/**
 * Fidelidade (Feature-056.3): programas por produto e plano, com marcos por
 * tempo de assinatura (nunca por indicação). Ativar, pausar e encerrar; ver o
 * que foi emitido, revertido e expirado. Quem decide e paga é o servidor: a
 * tela só configura e mostra.
 */
export function SaasFidelidadeAdmin() {
  const [data, setData] = useState<{
    programs: ProgramDTO[];
    results: LoyaltyResults["programs"];
  } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState(VAZIO);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch(BASE);
      if (!res.ok) throw new Error("api");
      setData(await res.json());
      setErro(null);
    } catch {
      setErro("Não foi possível carregar os programas.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const executar = async (fn: () => Promise<void>) => {
    setOcupado(true);
    try {
      await fn();
      setErro(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível concluir.");
    } finally {
      setOcupado(false);
    }
  };

  const criar = () =>
    executar(async () => {
      const valor = Number(form.rewardInput.replace(",", "."));
      const rewardAmount =
        form.rewardType === "CREDIT_FIXED"
          ? Math.round(valor * 100)
          : form.rewardType === "CREDIT_PERCENT"
            ? Math.round(valor * 100) // % → pontos-base
            : Math.round(valor);
      await enviar(BASE, "POST", {
        productKey: form.productKey,
        name: form.name,
        packages: form.packages,
        milestoneType: form.milestoneType,
        milestoneValue: form.milestoneValue,
        rewardType: form.rewardType,
        rewardAmount,
        ...(form.rewardType === "SEATS" ? { rewardMonths: 12 } : {}),
        graceDays: form.graceDays,
        expiresAfterDays: form.expiresAfterDays
          ? Number(form.expiresAfterDays)
          : null,
        maxPerOrganization: form.maxPerOrganization,
      });
      setForm(VAZIO);
    });

  const mudar = (id: string, status: string) =>
    executar(() => enviar(`${BASE}/${id}/status`, "PATCH", { status }));

  const pronto =
    form.name.trim().length >= 2 &&
    Number(form.rewardInput.replace(",", ".")) > 0 &&
    !ocupado;
  const resultOf = (id: string) =>
    data?.results.find((r) => r.programId === id);

  return (
    <section aria-labelledby="fid-titulo" className="space-y-6">
      <div>
        <h2 id="fid-titulo" className="text-lg font-semibold">
          Fidelidade
        </h2>
        <p className="text-sm text-navy-100/70">
          Recompensa por tempo de assinatura. Só conta pagamento confirmado; o
          marco espera a carência e só vira crédito se a cobrança continuar
          paga. Indicação tem programa próprio (Crescimento).
        </p>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}

      <Card>
        <CardContent className="space-y-3">
          <h3 className="font-medium">Novo programa</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="fid-produto">Produto</Label>
              <select
                id="fid-produto"
                className={fieldCls}
                value={form.productKey}
                onChange={(e) =>
                  setForm({ ...form, productKey: e.target.value })
                }
              >
                {PRODUTOS.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-nome">Nome do programa</Label>
              <Input
                id="fid-nome"
                maxLength={80}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-marco">Marco</Label>
              <select
                id="fid-marco"
                className={fieldCls}
                value={form.milestoneType}
                onChange={(e) =>
                  setForm({ ...form, milestoneType: e.target.value })
                }
              >
                {Object.entries(MARCO).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-n">A cada quantos (1 a 60)</Label>
              <Input
                id="fid-n"
                type="number"
                min={1}
                max={60}
                value={form.milestoneValue}
                onChange={(e) =>
                  setForm({ ...form, milestoneValue: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-recompensa">Recompensa</Label>
              <select
                id="fid-recompensa"
                className={fieldCls}
                value={form.rewardType}
                onChange={(e) =>
                  setForm({ ...form, rewardType: e.target.value })
                }
              >
                {Object.entries(RECOMPENSA).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-valor">
                {form.rewardType === "CREDIT_FIXED"
                  ? "Valor (R$)"
                  : form.rewardType === "CREDIT_PERCENT"
                    ? "Percentual (até 50)"
                    : "Assentos"}
              </Label>
              <Input
                id="fid-valor"
                value={form.rewardInput}
                onChange={(e) =>
                  setForm({ ...form, rewardInput: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-carencia">Carência (dias)</Label>
              <Input
                id="fid-carencia"
                type="number"
                min={0}
                max={60}
                value={form.graceDays}
                onChange={(e) =>
                  setForm({ ...form, graceDays: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-validade">
                Validade do crédito (dias; vazio = não expira)
              </Label>
              <Input
                id="fid-validade"
                type="number"
                min={1}
                value={form.expiresAfterDays}
                onChange={(e) =>
                  setForm({ ...form, expiresAfterDays: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fid-max">Marcos por organização</Label>
              <Input
                id="fid-max"
                type="number"
                min={1}
                max={24}
                value={form.maxPerOrganization}
                onChange={(e) =>
                  setForm({
                    ...form,
                    maxPerOrganization: Number(e.target.value),
                  })
                }
              />
            </div>
          </div>
          <fieldset className="space-y-1">
            <legend className="text-sm">
              Planos (nenhum marcado = todos os pagos)
            </legend>
            <div className="flex gap-4">
              {["plus", "premium"].map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.packages.includes(p)}
                    onChange={() =>
                      setForm({
                        ...form,
                        packages: form.packages.includes(p)
                          ? form.packages.filter((x) => x !== p)
                          : [...form.packages, p],
                      })
                    }
                  />
                  {p === "plus" ? "Plus" : "Premium"}
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="button" disabled={!pronto} onClick={() => void criar()}>
            Criar programa
          </Button>
        </CardContent>
      </Card>

      {!data && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {data && data.programs.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum programa ainda: ninguém recebe nada até você criar um.
        </p>
      )}
      {data && data.programs.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {data.programs.map((p) => {
            const r = resultOf(p.id);
            return (
              <li key={p.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    <Badge variant={STATUS[p.status].variant}>
                      {STATUS[p.status].label}
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    {p.status === "ACTIVE" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={ocupado}
                        onClick={() => void mudar(p.id, "PAUSED")}
                      >
                        Pausar
                      </Button>
                    )}
                    {p.status === "PAUSED" && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={ocupado}
                        onClick={() => void mudar(p.id, "ACTIVE")}
                      >
                        Ativar
                      </Button>
                    )}
                    {p.status !== "ENDED" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={ocupado}
                        onClick={() => void mudar(p.id, "ENDED")}
                      >
                        Encerrar
                      </Button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-navy-100/70">
                  {PRODUTOS.find((x) => x.key === p.productKey)?.label} · a cada{" "}
                  {p.milestoneValue} {MARCO[p.milestoneType]} · {rewardText(p)}{" "}
                  · carência {p.graceDays} dia(s)
                  {p.expiresAfterDays
                    ? ` · validade ${p.expiresAfterDays} dia(s)`
                    : ""}{" "}
                  · até {p.maxPerOrganization} por organização ·{" "}
                  {p.packages.length
                    ? p.packages.join(", ")
                    : "todos os planos pagos"}
                </p>
                {r ? (
                  <p className="text-xs">
                    {r.enrolled} vinculado(s) · {r.eligible} aguardando ·{" "}
                    {r.approved} aprovado(s) · {r.reversed} revertido(s) ·{" "}
                    {r.expired} expirado(s) · {r.canceled} cancelado(s) ·
                    emitido {brl(r.issuedCents)}
                    {r.returnedCents > 0
                      ? ` (devolvido ${brl(r.returnedCents)})`
                      : ""}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
