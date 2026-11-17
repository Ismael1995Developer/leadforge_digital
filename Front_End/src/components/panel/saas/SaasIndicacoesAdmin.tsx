"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import type { AdminReferralDTO } from "@backend/lib/saas-referral/status";

const campo =
  "w-full rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm";

const brl = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );

/**
 * Indicações e afiliados (Feature-021.6). A comissão do afiliado é só
 * REGISTRADA a pagar: o pagamento acontece fora do sistema.
 */
export function SaasIndicacoesAdmin() {
  const [items, setItems] = useState<AdminReferralDTO[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", percent: "10" });
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/indicacoes");
      if (!res.ok) throw new Error("api");
      setItems(((await res.json()) as { items: AdminReferralDTO[] }).items);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar as indicações.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    setErro(null);
    try {
      const res = await fetch("/api/painel/saas/indicacoes/afiliados", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          commissionBps: Math.round(Number(form.percent) * 100),
        }),
      });
      if (!res.ok) throw new Error("api");
      setForm({ name: "", email: "", percent: "10" });
      await carregar();
    } catch {
      setErro("Não foi possível criar o afiliado. Confira os campos.");
    } finally {
      setOcupado(false);
    }
  };

  const alternar = async (i: AdminReferralDTO) => {
    try {
      const res = await fetch(`/api/painel/saas/indicacoes/${i.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !i.active }),
      });
      if (!res.ok) throw new Error("api");
      await carregar();
    } catch {
      setErro("Não foi possível alterar o código.");
    }
  };

  return (
    <section aria-labelledby="indic-titulo" className="space-y-4">
      <h2 id="indic-titulo" className="text-lg font-semibold">
        Indicações e afiliados
      </h2>
      <form onSubmit={criar} className="grid gap-3 sm:grid-cols-4">
        <div>
          <label htmlFor="af-nome" className="mb-1 block text-sm">
            Nome do afiliado
          </label>
          <input
            id="af-nome"
            className={campo}
            value={form.name}
            minLength={2}
            maxLength={120}
            required
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="af-email" className="mb-1 block text-sm">
            E-mail
          </label>
          <input
            id="af-email"
            type="email"
            className={campo}
            value={form.email}
            required
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="af-pct" className="mb-1 block text-sm">
            Comissão (%)
          </label>
          <input
            id="af-pct"
            type="number"
            min={0.01}
            max={50}
            step={0.01}
            className={campo}
            value={form.percent}
            required
            onChange={(e) => setForm({ ...form, percent: e.target.value })}
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" size="sm" disabled={ocupado}>
            Criar afiliado
          </Button>
        </div>
      </form>

      {erro && (
        <p role="alert" className="text-sm text-orange-200">
          {erro}
        </p>
      )}
      {items === null && !erro && (
        <p role="status" className="text-sm">
          Carregando…
        </p>
      )}
      {items && items.length === 0 && (
        <p role="status" className="text-sm text-navy-100/70">
          Nenhum código ainda. Os dos clientes aparecem quando eles abrem a tela
          de Indicações.
        </p>
      )}
      {items && items.length > 0 && (
        <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {items.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {i.label}{" "}
                  <Badge
                    variant={i.kind === "AFFILIATE" ? "info" : "default"}
                    size="sm"
                  >
                    {i.kind === "AFFILIATE" ? "Afiliado" : "Cliente"}
                  </Badge>{" "}
                  {!i.active && (
                    <Badge variant="warning" size="sm">
                      Desativado
                    </Badge>
                  )}
                </p>
                <p className="text-xs text-navy-100/60">
                  Código {i.code} · {i.clicks30d} acesso(s) em 30 dias ·{" "}
                  {i.referred} indicado(s) · {i.eligible} em carência ·{" "}
                  {i.converted} aprovado(s)
                  {i.canceled > 0 ? ` · ${i.canceled} cancelado(s)` : ""}
                  {i.rejected > 0 ? ` · ${i.rejected} recusado(s)` : ""}
                  {i.kind === "AFFILIATE" && i.commissionBps
                    ? ` · ${(i.commissionBps / 100).toFixed(2)}% · a pagar ${brl(i.commissionPayableCents)}`
                    : ""}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => alternar(i)}
              >
                {i.active ? "Desativar" : "Ativar"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
