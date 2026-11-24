"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Card, CardContent } from "@frontend/components/ui/Card";
import { Input } from "@frontend/components/ui/Input";
import { Label } from "@frontend/components/ui/Label";
import type {
  RemarketingCouponDTO,
  RuleDTO,
} from "@backend/lib/saas-recovery/repository";
import type { RecoveryReport } from "@backend/lib/saas-recovery/report";

const BASE = "/api/painel/saas/experiencia/recuperacao";

const PRODUTOS = [
  { key: "erp_juridico", label: "LegisPro" },
  { key: "leadforge_flow", label: "LeadForge Flow" },
] as const;

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const fieldCls =
  "w-full rounded-lg border border-white/10 bg-navy-950/60 px-3 py-2 text-sm text-white focus:border-orange-400/60 focus:outline-none focus:ring-1 focus:ring-orange-400/40";

const VAZIO = {
  productKey: "erp_juridico",
  reason: "PAYMENT_PENDING",
  delayDays: 0,
  maxAttempts: 2,
  intervalDays: 7,
  channel: "INTERNAL",
  title: "",
  body: "",
  couponCode: "",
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
 * Recuperação de clientes (Feature-057.3): regras por produto e motivo e os
 * resultados. As mensagens vão só pela central do cliente (canal interno); nada
 * sai por e-mail ou mensagem, e nenhuma regra mexe no cancelamento.
 */
export function SaasRecuperacaoAdmin() {
  const [data, setData] = useState<{
    rules: RuleDTO[];
    report: RecoveryReport;
    reasons: Record<string, string>;
    coupons: RemarketingCouponDTO[];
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
      setErro("Não foi possível carregar a recuperação.");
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
      await enviar(`${BASE}/regras`, "POST", {
        productKey: form.productKey,
        reason: form.reason,
        delayDays: form.delayDays,
        maxAttempts: form.maxAttempts,
        intervalDays: form.intervalDays,
        channel: form.channel,
        title: form.title,
        body: form.body,
        couponCode: form.couponCode.trim() || null,
      });
      setForm(VAZIO);
    });

  const alternar = (r: RuleDTO) =>
    executar(() =>
      enviar(`${BASE}/regras/${r.id}`, "PATCH", { active: !r.active }),
    );

  const excluir = (r: RuleDTO) => {
    if (
      !window.confirm(
        "Excluir esta regra? As mensagens já enviadas continuam no histórico.",
      )
    ) {
      return;
    }
    void executar(() => enviar(`${BASE}/regras/${r.id}`, "DELETE"));
  };

  const pronto =
    form.title.trim().length > 0 && form.body.trim().length > 0 && !ocupado;
  const reasons = data?.reasons ?? {};
  // Só cupons marcados como remarketing PARA o motivo escolhido (e o produto).
  const cuponsDoMotivo = (data?.coupons ?? []).filter(
    (c) =>
      c.reason === form.reason &&
      (c.products.length === 0 || c.products.includes(form.productKey)),
  );

  return (
    <section aria-labelledby="rec-titulo" className="space-y-6">
      <div>
        <h2 id="rec-titulo" className="text-lg font-semibold">
          Recuperação
        </h2>
        <p className="text-sm text-navy-100/70">
          Mensagens pela central do cliente quando o teste termina, o pagamento
          atrasa, a assinatura é cancelada, o cliente some ou os primeiros
          passos param. Sem regra criada, nada é enviado. A mensagem nunca
          atrapalha o cancelamento.
        </p>
      </div>
      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}

      {data && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardContent>
              <p className="text-sm text-navy-100/70">Mensagens enviadas</p>
              <p className="text-2xl font-semibold">{data.report.totalSent}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <p className="text-sm text-navy-100/70">Clientes recuperados</p>
              <p className="text-2xl font-semibold">
                {data.report.recoveredOrganizations}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <p className="text-sm text-navy-100/70">
                Receita recuperada ({data.report.revenueWindowDays} dias)
              </p>
              <p className="text-2xl font-semibold">
                {brl(data.report.recoveredRevenueCents)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardContent className="space-y-3">
          <h3 className="font-medium">Nova regra</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="rec-produto">Produto</Label>
              <select
                id="rec-produto"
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
              <Label htmlFor="rec-motivo">Motivo</Label>
              <select
                id="rec-motivo"
                className={fieldCls}
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              >
                {Object.entries(reasons).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-atraso">Esperar (dias)</Label>
              <Input
                id="rec-atraso"
                type="number"
                min={0}
                max={90}
                value={form.delayDays}
                onChange={(e) =>
                  setForm({ ...form, delayDays: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-max">Máximo de mensagens</Label>
              <Input
                id="rec-max"
                type="number"
                min={1}
                max={5}
                value={form.maxAttempts}
                onChange={(e) =>
                  setForm({ ...form, maxAttempts: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-intervalo">
                Intervalo entre mensagens (dias)
              </Label>
              <Input
                id="rec-intervalo"
                type="number"
                min={1}
                max={60}
                value={form.intervalDays}
                onChange={(e) =>
                  setForm({ ...form, intervalDays: Number(e.target.value) })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-canal">Canal</Label>
              <select
                id="rec-canal"
                className={fieldCls}
                value={form.channel}
                onChange={(e) => setForm({ ...form, channel: e.target.value })}
              >
                <option value="INTERNAL">Só na central do cliente</option>
                <option value="INTERNAL_EMAIL">
                  Central + e-mail ao titular
                </option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rec-cupom">Cupom de remarketing (opcional)</Label>
              <select
                id="rec-cupom"
                className={fieldCls}
                value={form.couponCode}
                onChange={(e) =>
                  setForm({ ...form, couponCode: e.target.value })
                }
              >
                <option value="">Sem cupom</option>
                {cuponsDoMotivo.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
              {cuponsDoMotivo.length === 0 && (
                <p className="text-xs text-navy-100/60">
                  Nenhum cupom marcado como remarketing para este motivo. Crie
                  em Planos › Cupons.
                </p>
              )}
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="rec-titulo-campo">Título (até 120)</Label>
            <Input
              id="rec-titulo-campo"
              maxLength={120}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rec-texto">Texto (até 500, só texto simples)</Label>
            <textarea
              id="rec-texto"
              rows={3}
              maxLength={500}
              className={fieldCls}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
          </div>
          <Button type="button" disabled={!pronto} onClick={() => void criar()}>
            Criar regra
          </Button>
        </CardContent>
      </Card>

      {!data && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {data && data.rules.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhuma regra ainda: nenhuma mensagem é enviada.
        </p>
      )}
      {data && data.rules.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {data.rules.map((r) => {
            const line = data.report.byReason.find(
              (x) => x.reason === r.reason,
            );
            return (
              <li key={r.id} className="space-y-1 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {reasons[r.reason] ?? r.reason}
                    </span>
                    <span className="text-xs text-navy-100/60">
                      {PRODUTOS.find((p) => p.key === r.productKey)?.label}
                    </span>
                    {r.channel === "INTERNAL_EMAIL" && (
                      <Badge variant="default">E-mail</Badge>
                    )}
                    <Badge variant={r.active ? "success" : "default"}>
                      {r.active ? "Ativa" : "Pausada"}
                    </Badge>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() => void alternar(r)}
                    >
                      {r.active ? "Pausar" : "Ativar"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado}
                      onClick={() => excluir(r)}
                    >
                      Excluir
                    </Button>
                  </div>
                </div>
                <p className="text-sm">{r.title}</p>
                <p className="text-xs text-navy-100/70">
                  Espera {r.delayDays} dia(s) · até {r.maxAttempts} mensagem(ns)
                  a cada {r.intervalDays} dia(s)
                  {r.couponCode ? ` · cupom ${r.couponCode}` : ""}
                  {line
                    ? ` · ${line.sent} enviada(s), ${line.recovered} recuperada(s)`
                    : ""}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
