"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CircleDollarSign,
  Clock,
  Copy,
  MousePointerClick,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@frontend/components/ui/Badge";
import { Button } from "@frontend/components/ui/Button";
import { Modal } from "@frontend/components/panel/Modal";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";
import { CurrencyInput } from "@frontend/components/panel/shared/CurrencyField";
import { ReportKpi } from "@frontend/components/panel/relatorios/ReportKpi";
import { currencyToNumber, formatCurrencyValue } from "@backend/lib/currency";
import { describeCampaign } from "@backend/lib/saas-referral/commission";
import type { AffiliateDTO } from "@backend/lib/saas-referral/status";
import { SaasComissoesAfiliados } from "./SaasComissoesAfiliados";

const brl = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );

const campo =
  "w-full rounded-md border border-white/20 bg-white/10 px-3 py-2 text-sm";

/** Produtos com link de afiliado (o código vale para os dois). */
const LINKS = [
  { produto: "erp_juridico", label: "LegisPro" },
  { produto: "leadforge_flow", label: "Flow" },
] as const;

/** Duração da campanha: 1, 3, 12, outro número ou enquanto for cliente. */
type Duracao = "1" | "3" | "12" | "outro" | "sempre";

interface CampanhaForm {
  tipo: "PERCENT" | "FIXED";
  percentual: string;
  fixo: string;
  duracao: Duracao;
  meses: string;
}

const CAMPANHA_PADRAO: CampanhaForm = {
  tipo: "PERCENT",
  percentual: "10",
  fixo: "",
  duracao: "1",
  meses: "6",
};

function campanhaDe(a: AffiliateDTO): CampanhaForm {
  const m = a.commissionMonths;
  const duracao: Duracao =
    m === null
      ? "sempre"
      : m === 1 || m === 3 || m === 12
        ? (String(m) as Duracao)
        : "outro";
  return {
    tipo: a.commissionType,
    percentual: a.commissionBps ? String(a.commissionBps / 100) : "10",
    fixo: a.commissionFixedCents
      ? formatCurrencyValue(a.commissionFixedCents / 100)
      : "",
    duracao,
    meses: m && duracao === "outro" ? String(m) : "6",
  };
}

/** Corpo da API a partir do formulário; `null` = campos inválidos. */
function corpoCampanha(f: CampanhaForm) {
  const meses =
    f.duracao === "sempre"
      ? null
      : f.duracao === "outro"
        ? Number(f.meses)
        : Number(f.duracao);
  if (meses !== null && (!Number.isInteger(meses) || meses < 1 || meses > 120))
    return null;
  if (f.tipo === "PERCENT") {
    const bps = Math.round(Number(f.percentual.replace(",", ".")) * 100);
    if (!Number.isInteger(bps) || bps < 1 || bps > 5000) return null;
    return {
      commissionType: "PERCENT" as const,
      commissionBps: bps,
      commissionFixedCents: null,
      commissionMonths: meses,
    };
  }
  const cents = Math.round(currencyToNumber(f.fixo) * 100);
  if (!Number.isInteger(cents) || cents < 1) return null;
  return {
    commissionType: "FIXED" as const,
    commissionBps: null,
    commissionFixedCents: cents,
    commissionMonths: meses,
  };
}

/** Campos da campanha, com a regra em palavras ao lado (criar e editar). */
function CampanhaCampos({
  id,
  value,
  onChange,
}: {
  id: string;
  value: CampanhaForm;
  onChange: (v: CampanhaForm) => void;
}) {
  const corpo = corpoCampanha(value);
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div>
        <label htmlFor={`${id}-tipo`} className="mb-1 block text-sm">
          Tipo da comissão
        </label>
        <select
          id={`${id}-tipo`}
          className={campo}
          value={value.tipo}
          onChange={(e) =>
            onChange({ ...value, tipo: e.target.value as CampanhaForm["tipo"] })
          }
        >
          <option value="PERCENT" className="bg-navy-950">
            Percentual da mensalidade
          </option>
          <option value="FIXED" className="bg-navy-950">
            Valor fixo por mensalidade
          </option>
        </select>
      </div>
      <div>
        {value.tipo === "PERCENT" ? (
          <>
            <label htmlFor={`${id}-pct`} className="mb-1 block text-sm">
              Percentual (%)
            </label>
            <input
              id={`${id}-pct`}
              type="number"
              min={0.01}
              max={50}
              step={0.01}
              className={campo}
              value={value.percentual}
              onChange={(e) =>
                onChange({ ...value, percentual: e.target.value })
              }
            />
          </>
        ) : (
          <>
            <label htmlFor={`${id}-fixo`} className="mb-1 block text-sm">
              Valor por mensalidade (R$)
            </label>
            <CurrencyInput
              id={`${id}-fixo`}
              value={value.fixo}
              onChange={(v) => onChange({ ...value, fixo: v })}
              placeholder="0,00"
            />
          </>
        )}
      </div>
      <div>
        <label htmlFor={`${id}-dur`} className="mb-1 block text-sm">
          Por quantas mensalidades
        </label>
        <div className="flex gap-2">
          <select
            id={`${id}-dur`}
            className={campo}
            value={value.duracao}
            onChange={(e) =>
              onChange({ ...value, duracao: e.target.value as Duracao })
            }
          >
            <option value="1" className="bg-navy-950">
              Só a 1ª
            </option>
            <option value="3" className="bg-navy-950">
              3 mensalidades
            </option>
            <option value="12" className="bg-navy-950">
              12 mensalidades
            </option>
            <option value="outro" className="bg-navy-950">
              Outro número…
            </option>
            <option value="sempre" className="bg-navy-950">
              Enquanto for cliente
            </option>
          </select>
          {value.duracao === "outro" ? (
            <input
              aria-label="Número de mensalidades"
              type="number"
              min={1}
              max={120}
              className={`${campo} w-24`}
              value={value.meses}
              onChange={(e) => onChange({ ...value, meses: e.target.value })}
            />
          ) : null}
        </div>
      </div>
      <p className="text-xs text-navy-100/60 sm:col-span-3" aria-live="polite">
        {corpo
          ? `Campanha: ${describeCampaign({
              type: corpo.commissionType,
              bps: corpo.commissionBps,
              fixedCents: corpo.commissionFixedCents,
              months: corpo.commissionMonths,
            })}. No plano anual, conta o equivalente mensal de cada mês.`
          : "Confira o valor e o número de mensalidades (1 a 120)."}
      </p>
    </div>
  );
}

/**
 * Aba Afiliação (Feature-047.3): indicadores do programa, afiliados com a
 * campanha, o link pronto e os ganhos; e as comissões a pagar (pagamento
 * manual, fora do sistema).
 */
export function SaasAfiliacaoView() {
  const [items, setItems] = useState<AffiliateDTO[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novo, setNovo] = useState({ name: "", email: "" });
  const [campanha, setCampanha] = useState<CampanhaForm>(CAMPANHA_PADRAO);
  const [ocupado, setOcupado] = useState(false);
  const [editando, setEditando] = useState<AffiliateDTO | null>(null);
  const [campanhaEdit, setCampanhaEdit] =
    useState<CampanhaForm>(CAMPANHA_PADRAO);
  // Feature-047.4: demonstração do LegisPro (link pessoal com validade).
  const [demoDe, setDemoDe] = useState<AffiliateDTO | null>(null);
  const [demoDias, setDemoDias] = useState("30");
  const [demoLink, setDemoLink] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const res = await fetch("/api/painel/saas/indicacoes/afiliados");
      if (!res.ok) throw new Error("api");
      setItems(((await res.json()) as { items: AffiliateDTO[] }).items);
      setErro(null);
    } catch {
      setErro("Não foi possível carregar os afiliados.");
    }
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const totais = useMemo(() => {
    const lista = items ?? [];
    return {
      ativos: lista.filter((a) => a.active).length,
      cliques: lista.reduce((s, a) => s + a.clicks30d, 0),
      cadastros: lista.reduce((s, a) => s + a.referred, 0),
      pagantes: lista.reduce((s, a) => s + a.paying, 0),
      carencia: lista.reduce((s, a) => s + a.accruedCents, 0),
      aPagar: lista.reduce((s, a) => s + a.availableCents, 0),
      pago: lista.reduce((s, a) => s + a.paidCents, 0),
    };
  }, [items]);

  const criar = async (e: React.FormEvent) => {
    e.preventDefault();
    const corpo = corpoCampanha(campanha);
    if (!corpo) {
      setErro("Confira a campanha: valor e número de mensalidades.");
      return;
    }
    setOcupado(true);
    setErro(null);
    try {
      const res = await fetch("/api/painel/saas/indicacoes/afiliados", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...novo, ...corpo }),
      });
      if (!res.ok) throw new Error("api");
      setNovo({ name: "", email: "" });
      setCampanha(CAMPANHA_PADRAO);
      toast.success("Afiliado cadastrado. O link já está na lista.");
      await carregar();
    } catch {
      setErro("Não foi possível cadastrar o afiliado. Confira os campos.");
    } finally {
      setOcupado(false);
    }
  };

  const salvarEdicao = async () => {
    if (!editando) return;
    const corpo = corpoCampanha(campanhaEdit);
    if (!corpo) return;
    setOcupado(true);
    try {
      const res = await fetch(
        `/api/painel/saas/indicacoes/afiliados/${editando.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(corpo),
        },
      );
      if (!res.ok) throw new Error("api");
      setEditando(null);
      toast.success("Campanha atualizada. Vale para as próximas mensalidades.");
      await carregar();
    } catch {
      toast.error("Não foi possível salvar a campanha.");
    } finally {
      setOcupado(false);
    }
  };

  const alternar = async (a: AffiliateDTO) => {
    try {
      const res = await fetch(`/api/painel/saas/indicacoes/${a.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !a.active }),
      });
      if (!res.ok) throw new Error("api");
      await carregar();
    } catch {
      toast.error("Não foi possível alterar o afiliado.");
    }
  };

  const liberarDemo = async () => {
    if (!demoDe) return;
    setOcupado(true);
    try {
      const res = await fetch(
        `/api/painel/saas/indicacoes/afiliados/${demoDe.id}/demo`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ days: Number(demoDias) }),
        },
      );
      if (!res.ok) throw new Error("api");
      const { token } = (await res.json()) as { token: string };
      setDemoLink(`${window.location.origin}/afiliados/demo/${token}`);
      await carregar();
    } catch {
      toast.error("Não foi possível liberar a demonstração.");
    } finally {
      setOcupado(false);
    }
  };

  const revogarDemo = async (a: AffiliateDTO) => {
    if (
      !window.confirm(
        `Revogar a demonstração de ${a.name}? O link dele para de funcionar na hora.`,
      )
    )
      return;
    try {
      const res = await fetch(
        `/api/painel/saas/indicacoes/afiliados/${a.id}/demo`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error("api");
      toast.success("Demonstração revogada.");
      await carregar();
    } catch {
      toast.error("Não foi possível revogar a demonstração.");
    }
  };

  const copiar = async (texto: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o link e copie.");
    }
  };

  const linkDe = (code: string, produto: string) =>
    `${typeof window === "undefined" ? "" : window.location.origin}/assinar?produto=${produto}&ref=${code}`;

  return (
    <div className="space-y-10">
      <section aria-labelledby="afil-ind" className="space-y-3">
        <h2 id="afil-ind" className="text-lg font-semibold">
          Programa de afiliados
        </h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <ReportKpi
            label="Afiliados ativos"
            value={String(totais.ativos)}
            icon={Users}
          />
          <ReportKpi
            label="Acessos ao link (30 dias)"
            value={String(totais.cliques)}
            icon={MousePointerClick}
          />
          <ReportKpi
            label="Cadastros pelo link"
            value={String(totais.cadastros)}
            icon={UserPlus}
          />
          <ReportKpi
            label="Clientes pagantes"
            value={String(totais.pagantes)}
            icon={UserCheck}
          />
          <ReportKpi
            label="Comissão em carência"
            value={brl(totais.carencia)}
            icon={Clock}
          />
          <ReportKpi
            label="Comissão a pagar"
            value={brl(totais.aPagar)}
            icon={Wallet}
            accent="text-amber-300"
          />
          <ReportKpi
            label="Comissão paga"
            value={brl(totais.pago)}
            icon={CircleDollarSign}
            accent="text-emerald-300"
          />
        </div>
      </section>

      <section aria-labelledby="afil-novo" className="space-y-3">
        <h2 id="afil-novo" className="text-lg font-semibold">
          Cadastrar afiliado
        </h2>
        <form
          onSubmit={criar}
          className="space-y-3 rounded-lg border border-white/10 p-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="afil-nome" className="mb-1 block text-sm">
                Nome
              </label>
              <input
                id="afil-nome"
                className={campo}
                value={novo.name}
                minLength={2}
                maxLength={120}
                required
                onChange={(e) => setNovo({ ...novo, name: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="afil-email" className="mb-1 block text-sm">
                E-mail
              </label>
              <input
                id="afil-email"
                type="email"
                className={campo}
                value={novo.email}
                required
                onChange={(e) => setNovo({ ...novo, email: e.target.value })}
              />
            </div>
          </div>
          <CampanhaCampos
            id="afil-camp"
            value={campanha}
            onChange={setCampanha}
          />
          <Button type="submit" size="sm" disabled={ocupado}>
            Cadastrar e gerar link
          </Button>
        </form>
        {erro ? (
          <p role="alert" className="text-sm text-orange-200">
            {erro}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="afil-lista" className="space-y-3">
        <h2 id="afil-lista" className="text-lg font-semibold">
          Afiliados
        </h2>
        {items === null && !erro ? (
          <PanelSkeleton
            variant="list"
            count={3}
            label="Carregando afiliados"
          />
        ) : null}
        {items && items.length === 0 ? (
          <p role="status" className="text-sm text-navy-100/70">
            Nenhum afiliado ainda. Cadastre o primeiro acima: o link sai na
            hora.
          </p>
        ) : null}
        {items && items.length > 0 ? (
          <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
            {items.map((a) => (
              <li key={a.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {a.name}{" "}
                      {!a.active ? (
                        <Badge variant="warning" size="sm">
                          Desativado
                        </Badge>
                      ) : null}
                    </p>
                    <p className="text-xs text-navy-100/60">
                      {a.email} · código {a.code} · {a.campaignLabel}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditando(a);
                        setCampanhaEdit(campanhaDe(a));
                      }}
                    >
                      Editar campanha
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => alternar(a)}
                    >
                      {a.active ? "Desativar" : "Ativar"}
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-navy-100/70">
                  {a.clicks30d} acesso(s) em 30 dias · {a.referred} cadastro(s)
                  · {a.paying} pagante(s) · ganhou{" "}
                  {brl(a.accruedCents + a.availableCents + a.paidCents)} (em
                  carência {brl(a.accruedCents)} · a pagar{" "}
                  {brl(a.availableCents)} · pago {brl(a.paidCents)})
                </p>
                <p className="text-xs text-navy-100/70">
                  {a.demoExpiresAt
                    ? `Demonstração do LegisPro liberada até ${new Date(a.demoExpiresAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`
                    : "Sem acesso de demonstração"}
                </p>
                {a.active ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDemoDe(a);
                        setDemoDias("30");
                        setDemoLink(null);
                      }}
                    >
                      {a.demoExpiresAt
                        ? "Gerar novo link de demo"
                        : "Liberar demo"}
                    </Button>
                    {a.demoExpiresAt ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => revogarDemo(a)}
                      >
                        Revogar demo
                      </Button>
                    ) : null}
                    {LINKS.map((l) => (
                      <Button
                        key={l.produto}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => copiar(linkDe(a.code, l.produto))}
                        aria-label={`Copiar link do ${l.label} de ${a.name}`}
                      >
                        <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        Link {l.label}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <SaasComissoesAfiliados />

      {demoDe ? (
        <Modal
          title={`Demonstração para ${demoDe.name}`}
          onClose={() => setDemoDe(null)}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDemoDe(null)}
              >
                {demoLink ? "Fechar" : "Cancelar"}
              </Button>
              {demoLink ? null : (
                <Button
                  type="button"
                  size="sm"
                  disabled={ocupado}
                  onClick={liberarDemo}
                >
                  Gerar link
                </Button>
              )}
            </div>
          }
        >
          {demoLink ? (
            <div className="space-y-3">
              <p className="text-sm text-navy-100/80">
                Envie este link ao afiliado. Ele entra no escritório de
                demonstração do LegisPro, só para ver (nada pode ser alterado).
                O link aparece <strong>só agora</strong>: copie antes de fechar.
              </p>
              <input
                readOnly
                aria-label="Link de demonstração"
                className={campo}
                value={demoLink}
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => copiar(demoLink)}
              >
                <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Copiar link
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-navy-100/80">
                Todos os afiliados usam a mesma conta de demonstração; o link é
                pessoal e pode ser revogado a qualquer momento.
                {demoDe.demoExpiresAt
                  ? " Gerar um novo link desativa o anterior."
                  : ""}
              </p>
              <label htmlFor="afil-demo-dias" className="block text-sm">
                Validade do link
              </label>
              <select
                id="afil-demo-dias"
                className={campo}
                value={demoDias}
                onChange={(e) => setDemoDias(e.target.value)}
              >
                <option value="7" className="bg-navy-950">
                  7 dias
                </option>
                <option value="30" className="bg-navy-950">
                  30 dias
                </option>
                <option value="90" className="bg-navy-950">
                  90 dias
                </option>
              </select>
            </div>
          )}
        </Modal>
      ) : null}

      {editando ? (
        <Modal
          title={`Campanha de ${editando.name}`}
          onClose={() => setEditando(null)}
          footer={
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditando(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={ocupado || !corpoCampanha(campanhaEdit)}
                onClick={salvarEdicao}
              >
                Salvar campanha
              </Button>
            </div>
          }
        >
          <p className="mb-3 text-sm text-navy-100/70">
            A mudança vale para as mensalidades pagas daqui em diante; as
            comissões já criadas não mudam.
          </p>
          <CampanhaCampos
            id="afil-edit"
            value={campanhaEdit}
            onChange={setCampanhaEdit}
          />
        </Modal>
      ) : null}
    </div>
  );
}
