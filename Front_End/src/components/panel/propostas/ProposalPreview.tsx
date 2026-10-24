"use client";

import {
  ArrowUpRight,
  Award,
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Facebook,
  Instagram,
  Mail,
  MapPin,
  MessageCircle,
  Settings2,
  Target,
  UsersRound,
} from "lucide-react";
import Image from "next/image";
import { splitProposalAmounts } from "@backend/lib/propostas/status";
import { activePixDiscountBps } from "@backend/lib/propostas/commercial-terms";
import { formatBps } from "@backend/lib/propostas/commercial-display";
import { applyDiscountBps } from "@backend/lib/propostas/payment-methods";
import {
  isRecurringProposalItem,
  proposalItemLineTotal,
  type ProposalDTO,
  type ProposalDeliverable,
} from "@backend/lib/propostas/types";
import type { CompanyInfoDTO } from "@backend/lib/empresa/types";
import { projects } from "@website/content/projects";
import { validateProposalBillingPlanState } from "@backend/lib/propostas/billing-plan";
import { CommercialPlan } from "@frontend/components/propostas/CommercialPlan";

export interface StrategicClient {
  id: string;
  companyName: string;
  segment: string | null;
  website: string | null;
  instagram: string | null;
  facebook: string | null;
  hasCaseImage: boolean;
}

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

const recurrenceLabel: Record<string, string> = {
  MONTHLY: "mensal",
  BIWEEKLY: "quinzenal",
  QUARTERLY: "trimestral",
  SEMIANNUAL: "semestral",
  YEARLY: "anual",
};

const defaultDeliverables: ProposalDeliverable[] = [
  {
    title: "Planejamento estratégico",
    description: "Direcionamento mensal com foco nas prioridades do negócio.",
  },
  {
    title: "Execução organizada",
    description: "Ações coordenadas para gerar consistência e evolução.",
  },
  {
    title: "Acompanhamento de resultados",
    description: "Leitura das métricas e ajustes para melhorar o desempenho.",
  },
  {
    title: "Suporte próximo",
    description: "Comunicação clara para manter o projeto avançando.",
  },
];

const publishedCases = projects.filter(
  (p) => p.demo && p.status !== "em-desenvolvimento",
);

export function ProposalPreview({
  proposal,
  company,
  strategicClients,
  clientLogoUrl,
}: {
  proposal: ProposalDTO;
  company: CompanyInfoDTO;
  strategicClients?: StrategicClient[];
  /** Marca parceira. A LeadForge permanece sempre como marca principal. */
  clientLogoUrl?: string | null;
}) {
  const items = proposal.items;
  // Item único (o caso mais comum) mantém a capa/card exatamente como antes;
  // várias linhas (Fase 9) trocam pro layout de lista + resumo mais abaixo.
  const singleItem = items.length === 1 ? items[0] : null;
  const allDeliverables = items.flatMap((i) => i.deliverables ?? []);
  const includedAddons = items
    .flatMap((item) => item.includedAddons ?? [])
    .filter(
      (addon, index, all) =>
        all.findIndex(
          (candidate) => candidate.featureKey === addon.featureKey,
        ) === index,
    );
  const deliverables = allDeliverables.length
    ? allDeliverables
    : defaultDeliverables;
  const solutionName = singleItem?.name ?? proposal.title;
  const description =
    singleItem?.description ??
    "Uma solução estruturada para fortalecer a presença digital, organizar processos e criar novas oportunidades para o negócio.";
  const validUntil = proposal.validUntil
    ? dateLabel(proposal.validUntil)
    : "7 dias";
  const issueDate = dateLabel(proposal.createdAt);
  const number = `LF-${proposal.createdAt.slice(0, 4)}-${proposal.id.slice(-4).toUpperCase()}`;
  const amounts = splitProposalAmounts(items, proposal.discount ?? 0);
  const billingPlan =
    proposal.billingPlanVersion === 2
      ? validateProposalBillingPlanState({
          billingPlanVersion: proposal.billingPlanVersion,
          contractTermMonths: proposal.contractTermMonths,
          recurringCadenceMonths: proposal.recurringCadenceMonths,
          setupInstallmentCount: proposal.setupInstallmentCount,
          setupInstallmentCadenceMonths: proposal.setupInstallmentCadenceMonths,
          commercialTermsSnapshot: proposal.commercialTermsSnapshot,
          items: proposal.items,
          discountPercent: proposal.discount,
        })
      : null;
  const initialTotal = amounts.recurringNet + amounts.setupNet;
  // Linha "Pix: R$ x (n% off)" só com o desconto Pix EXPLICITAMENTE ativo no
  // snapshot comercial (nunca por padrão; proposta v1 não tem desconto).
  const pixBps = activePixDiscountBps(proposal.commercialTermsSnapshot);
  const pixPrice = (total: number) =>
    applyDiscountBps(Math.round(total * 100), pixBps) / 100;
  const cadence = proposal.billingCadence
    ? (recurrenceLabel[proposal.billingCadence] ?? "personalizada")
    : singleItem?.recurrence
      ? (recurrenceLabel[singleItem.recurrence] ?? "personalizada")
      : "mensal";
  const isRecurring = amounts.hasRecurring;
  const clientName = proposal.clientName?.trim() || null;
  const displayedDeliverables = deliverables.slice(0, 6);
  const remainingDeliverables =
    deliverables.length - displayedDeliverables.length;

  const showCases = publishedCases.length > 0;
  const showStrategic = strategicClients && strategicClients.length > 0;

  return (
    <div className="proposal-print-area mx-auto max-w-[1120px] space-y-7">
      {/* ─── CAPA ─── */}
      <section className="proposal-page proposal-cover relative isolate overflow-hidden rounded-[28px] bg-[#031a38] text-white shadow-2xl shadow-black/20 print:rounded-none print:shadow-none">
        <div className="absolute inset-y-0 right-0 w-[53%] bg-[radial-gradient(circle_at_66%_30%,rgba(32,112,255,.42),transparent_26%),linear-gradient(125deg,rgba(4,31,68,.1),rgba(0,0,0,.48))]" />
        <div className="absolute right-[5%] top-[13%] h-[42%] w-[43%] rotate-[-8deg] rounded-xl border border-blue-300/20 bg-[#061d3f]/90 p-5 shadow-2xl shadow-black/70">
          <div className="mb-4 flex items-center justify-between text-[7px] text-blue-200/50">
            <span>LEADFORGE ANALYTICS</span>
            <span>ATUALIZADO AGORA</span>
          </div>
          <div className="grid h-[73%] grid-cols-5 items-end gap-2 border-b border-blue-300/20 pb-3">
            {[36, 60, 44, 76, 56].map((height, index) => (
              <span
                key={index}
                style={{ height: `${height}%` }}
                className="rounded-t bg-gradient-to-t from-blue-700 to-cyan-400/90"
              />
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <span className="h-2 flex-1 rounded bg-blue-400/50" />
            <span className="h-2 w-1/3 rounded bg-orange-400/80" />
          </div>
        </div>
        <div className="absolute -bottom-20 -right-16 h-64 w-64 rotate-[-30deg] rounded-[38%] border-[28px] border-blue-500/80" />
        <div className="absolute inset-0 bg-[linear-gradient(105deg,#031a38_0%,#031a38_40%,transparent_67%)]" />

        <div className="proposal-cover-content relative flex min-h-[760px] flex-col p-7 sm:p-10 lg:p-12">
          <div className="flex items-center gap-3">
            <Image
              src="/logo-leadforge.png"
              alt="LeadForge Digital"
              width={250}
              height={70}
              className="h-12 w-auto object-contain sm:h-14"
              priority
            />
            <span className="border-l border-white/20 pl-3 text-[10px] font-semibold uppercase tracking-[0.28em] text-blue-200/80">
              Digital
            </span>
            {clientLogoUrl && (
              <span className="ml-2 flex items-center gap-2 border-l border-white/20 pl-4">
                <span className="text-[9px] uppercase tracking-[0.14em] text-blue-100/60">
                  em parceria com
                </span>
                {/* Logo vem da rota pública validada (PNG/JPG/WebP). */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={clientLogoUrl}
                  alt={clientName ? `Logo de ${clientName}` : "Logo do cliente"}
                  className="max-h-10 max-w-32 rounded bg-white/95 p-1 object-contain"
                />
              </span>
            )}
          </div>

          <div className="proposal-cover-intro mt-16 max-w-[570px] sm:mt-24">
            <div className="mb-5 h-1 w-16 bg-orange-500" />
            <p className="text-sm font-semibold uppercase tracking-[0.12em] text-blue-400">
              Proposta comercial
            </p>
            <h1 className="mt-3 text-4xl font-bold leading-[1.03] sm:text-6xl">
              {solutionName}
              <span className="block text-blue-500">
                para crescer com estratégia.
              </span>
            </h1>
            <p className="mt-6 max-w-[490px] text-base leading-7 text-blue-50/85 sm:text-lg">
              {description}
            </p>
          </div>

          <div className="proposal-cover-footer mt-auto grid gap-5 pt-14 sm:grid-cols-[1fr_270px]">
            <div className="proposal-metrics grid grid-cols-2 gap-5 sm:grid-cols-4">
              {[
                [Target, "Foco em resultados"],
                [Settings2, "Tecnologia e automação"],
                [UsersRound, "Parceria transparente"],
                [BarChart3, "Crescimento sustentável"],
              ].map(([Icon, label]) => {
                const MetricIcon = Icon as typeof Target;
                return (
                  <div
                    key={label as string}
                    className="border-l border-white/20 pl-3"
                  >
                    <MetricIcon className="h-6 w-6 text-orange-400" />
                    <p className="mt-3 text-xs font-semibold uppercase leading-4 text-white">
                      {label as string}
                    </p>
                  </div>
                );
              })}
            </div>
            <div className="rounded-2xl border border-white/10 bg-[#061d3f]/80 p-5 backdrop-blur-sm">
              <p className="border-b border-blue-400/50 pb-3 text-xs font-semibold text-blue-200">
                {number}
              </p>
              <div className="mt-4 space-y-3 text-xs">
                {/* Só o vínculo que vale para o documento: o CLIENTE. O
                    Negócio (CRM) é dado interno — não aparece aqui (o
                    documento é client-facing e não deve mostrar os dois). */}
                <InfoLine
                  icon={Building2}
                  label={clientName ? "Cliente vinculado" : "Cliente"}
                  value={clientName ?? "Nenhum cliente vinculado"}
                />
                <InfoLine icon={CalendarDays} label="Data" value={issueDate} />
                <InfoLine icon={Clock3} label="Validade" value={validUntil} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ─── DETALHES (solução + processo) ─── */}
      <section className="proposal-page proposal-details break-after-page overflow-hidden rounded-[28px] bg-white text-navy-950 shadow-2xl shadow-black/15 print:rounded-none print:shadow-none">
        <div className="proposal-details-grid grid min-h-[760px] lg:grid-cols-[1.16fr_.84fr]">
          <div className="proposal-details-content p-7 sm:p-10 lg:p-12">
            <div className="flex items-center justify-between border-b border-slate-200 pb-5">
              <Image
                src="/logo-leadforge.png"
                alt="LeadForge Digital"
                width={250}
                height={70}
                className="h-10 w-auto object-contain"
              />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-600">
                Solução recomendada
              </span>
            </div>
            <h2 className="mt-8 max-w-xl text-3xl font-bold leading-tight text-navy-950 sm:text-4xl">
              Mais estratégia. Mais organização.{" "}
              <span className="text-blue-600">Mais resultados.</span>
            </h2>
            {clientName ? (
              <p className="proposal-client-caption mt-3 text-sm font-semibold text-blue-700">
                Proposta preparada para {clientName}
              </p>
            ) : null}
            <p className="mt-4 max-w-xl text-sm leading-7 text-slate-600">
              A LeadForge Digital une marketing, tecnologia e processos para
              transformar objetivos comerciais em uma operação digital clara,
              mensurável e sustentável.
            </p>

            <div className="mt-8 rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 to-white p-5 sm:p-6">
              <p className="text-xs font-bold uppercase tracking-wide text-blue-600">
                {singleItem ? "Nossa solução recomendada" : "Serviços inclusos"}
              </p>
              <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-[220px] flex-1">
                  {singleItem ? (
                    <>
                      <h3 className="text-2xl font-bold text-blue-700">
                        {solutionName}
                      </h3>
                      <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">
                        {description}
                      </p>
                    </>
                  ) : (
                    <>
                      <h3 className="text-2xl font-bold text-blue-700">
                        {proposal.title}
                      </h3>
                      <ul className="mt-3 space-y-2">
                        {items.map((item, idx) => (
                          <li
                            key={`${item.kind}-${item.refId}-${idx}`}
                            className="flex items-center justify-between gap-3 text-sm"
                          >
                            <span className="text-slate-700">
                              {item.name}
                              {(item.quantity ?? 1) > 1
                                ? ` ×${item.quantity}`
                                : ""}
                            </span>
                            <span className="whitespace-nowrap font-semibold text-slate-900">
                              {brl.format(proposalItemLineTotal(item))}
                              <span className="ml-1 text-[10px] font-normal uppercase text-slate-400">
                                {isRecurringProposalItem(item)
                                  ? "/mês"
                                  : "avulso"}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {includedAddons.length > 0 && (
                    <div className="mt-4 border-t border-blue-100 pt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                        Inclui
                      </p>
                      <ul className="mt-2 space-y-1 text-sm text-slate-600">
                        {includedAddons.map((addon) => (
                          <li key={addon.featureKey}>
                            ✓ {addon.commercialName}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                <div className="rounded-xl bg-navy-950 px-5 py-4 text-white">
                  {singleItem ? (
                    <>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-200">
                        {isRecurring
                          ? `Investimento ${cadence}`
                          : "Investimento único"}
                      </p>
                      {proposal.discount && proposal.discount > 0 ? (
                        <>
                          <p className="mt-1 text-sm text-blue-100/50 line-through">
                            {brl.format(singleItem.price)}
                          </p>
                          <p className="text-2xl font-bold text-white">
                            {brl.format(proposal.total)}
                          </p>
                          <p className="mt-0.5 text-xs font-semibold text-emerald-300">
                            -{proposal.discount}% de desconto
                          </p>
                        </>
                      ) : (
                        <p className="mt-1 text-2xl font-bold text-white">
                          {brl.format(proposal.total)}
                        </p>
                      )}
                      {singleItem.setupPrice ? (
                        <p className="mt-1 text-xs text-blue-100/70">
                          Implantação: {brl.format(singleItem.setupPrice)}
                        </p>
                      ) : null}
                      {pixBps > 0 ? (
                        <p className="mt-2 rounded-md bg-emerald-500/20 px-2 py-1 text-[10px] font-semibold text-emerald-300">
                          Pix: {brl.format(pixPrice(proposal.total))} (
                          {formatBps(pixBps)} off)
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-200">
                        Resumo do investimento
                      </p>
                      {amounts.recurringNet > 0 && (
                        <p className="mt-1.5 text-sm text-blue-50/85">
                          Recorrente{" "}
                          <span className="font-bold text-white">
                            {brl.format(amounts.recurringNet)}/mês
                          </span>
                        </p>
                      )}
                      {amounts.setupNet > 0 && (
                        <p className="mt-1 text-sm text-blue-50/85">
                          Avulso/Setup{" "}
                          <span className="font-bold text-white">
                            {brl.format(amounts.setupNet)}
                          </span>
                        </p>
                      )}
                      <p className="mt-2 border-t border-white/15 pt-2 text-[10px] font-semibold uppercase tracking-wide text-blue-200">
                        Total inicial
                      </p>
                      <p className="text-2xl font-bold text-white">
                        {brl.format(initialTotal)}
                      </p>
                      {proposal.discount && proposal.discount > 0 ? (
                        <p className="mt-0.5 text-xs font-semibold text-emerald-300">
                          -{proposal.discount}% de desconto aplicado
                        </p>
                      ) : null}
                      {pixBps > 0 ? (
                        <p className="mt-2 rounded-md bg-emerald-500/20 px-2 py-1 text-[10px] font-semibold text-emerald-300">
                          Pix: {brl.format(pixPrice(initialTotal))} (
                          {formatBps(pixBps)} off)
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
              {singleItem?.audience ? (
                <p className="mt-5 border-t border-blue-100 pt-4 text-xs text-slate-500">
                  <strong className="text-slate-700">Indicado para:</strong>{" "}
                  {singleItem.audience}
                </p>
              ) : null}
            </div>

            <div className="mt-8">
              <p className="text-sm font-bold uppercase tracking-wide text-navy-950">
                O que está incluso
              </p>
              <div className="proposal-deliverables mt-4 grid gap-3 sm:grid-cols-2">
                {displayedDeliverables.map((deliverable, index) => (
                  <div
                    key={`${deliverable.title}-${index}`}
                    className="flex gap-3 rounded-xl border border-slate-100 p-3"
                  >
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
                    <div>
                      <p className="text-sm font-semibold text-navy-950">
                        {deliverable.title}
                      </p>
                      {deliverable.description ? (
                        <p className="mt-1 text-xs leading-5 text-slate-500">
                          {deliverable.description}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              {remainingDeliverables > 0 ? (
                <p className="mt-3 text-xs font-medium text-slate-500">
                  + {remainingDeliverables} entrega
                  {remainingDeliverables > 1 ? "s" : ""} adicional
                  {remainingDeliverables > 1 ? "is" : ""} prevista
                  {remainingDeliverables > 1 ? "s" : ""} no escopo.
                </p>
              ) : null}
            </div>
          </div>

          <aside className="proposal-details-aside flex flex-col bg-[#031a38] p-7 text-white sm:p-10">
            <p className="text-xs font-semibold uppercase tracking-[.17em] text-blue-300">
              Como vamos trabalhar
            </p>
            <ol className="mt-7 space-y-5">
              {[
                [
                  "01",
                  "Diagnóstico",
                  "Entendemos o momento, prioridades e oportunidades do negócio.",
                ],
                [
                  "02",
                  "Estratégia",
                  "Organizamos o plano de ação com foco nos resultados esperados.",
                ],
                [
                  "03",
                  "Execução",
                  "Colocamos as ações em prática com comunicação constante.",
                ],
                [
                  "04",
                  "Análise",
                  "Acompanhamos os indicadores e evoluímos o que funciona.",
                ],
              ].map(([numberStep, title, body]) => (
                <li
                  key={numberStep}
                  className="flex gap-4 border-b border-white/10 pb-5"
                >
                  <span className="text-lg font-bold text-orange-400">
                    {numberStep}
                  </span>
                  <div>
                    <p className="font-semibold">{title}</p>
                    <p className="mt-1 text-xs leading-5 text-blue-100/70">
                      {body}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
            {proposal.notes ? (
              <div className="mt-7 rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-300">
                  Observações comerciais
                </p>
                <p className="mt-2 whitespace-pre-wrap text-xs leading-5 text-blue-50/80">
                  {proposal.notes}
                </p>
              </div>
            ) : null}
            <div className="mt-auto border-t border-white/15 pt-7">
              <p className="text-sm font-semibold text-blue-200">
                Próximos passos
              </p>
              <p className="mt-2 text-xs leading-5 text-blue-50/75">
                Aprovação da proposta, alinhamento inicial e início organizado
                do projeto.
              </p>
              <div className="mt-6 space-y-3 text-xs text-blue-100">
                <p className="flex items-center gap-2">
                  <MessageCircle className="h-4 w-4 text-orange-400" />
                  {company.phone}
                </p>
                <p className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-orange-400" />
                  {company.email}
                </p>
                <p className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-orange-400" />
                  {company.location}
                </p>
              </div>
            </div>
          </aside>
        </div>
      </section>

      {billingPlan &&
      proposal.recurringCadenceMonths &&
      proposal.commercialTermsSnapshot ? (
        <section className="proposal-page overflow-hidden rounded-[28px] bg-white p-7 text-navy-950 shadow-2xl shadow-black/15 print:rounded-none print:shadow-none sm:p-10 lg:p-12">
          <p className="text-xs font-bold uppercase tracking-wide text-blue-600">
            Condições comerciais
          </p>
          <h2 className="mt-2 text-2xl font-bold text-navy-950 sm:text-3xl">
            Plano previsto do contrato
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            A vigência contratual e a periodicidade das cobranças são condições
            independentes. Os valores abaixo representam o plano comercial
            negociado nesta proposta.
          </p>
          <div className="mt-6">
            <CommercialPlan
              plan={billingPlan}
              recurringCadenceMonths={proposal.recurringCadenceMonths}
              terms={proposal.commercialTermsSnapshot}
            />
          </div>
        </section>
      ) : null}

      {/* ─── CASES + CLIENTES ESTRATÉGICOS ─── */}
      {(showCases || showStrategic) && (
        <section className="proposal-page overflow-hidden rounded-[28px] bg-white text-navy-950 shadow-2xl shadow-black/15 print:rounded-none print:shadow-none">
          <div className="p-7 sm:p-10 lg:p-12">
            <div className="flex items-center justify-between border-b border-slate-200 pb-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-blue-600">
                  Prova social
                </p>
                <h2 className="mt-2 text-2xl font-bold text-navy-950 sm:text-3xl">
                  Projetos que{" "}
                  <span className="text-blue-600">já entregamos.</span>
                </h2>
              </div>
              <Award className="h-8 w-8 text-orange-400" />
            </div>

            {showCases && (
              <div className="mt-8">
                <p className="text-sm font-bold uppercase tracking-wide text-navy-950">
                  Portfólio de cases
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  {publishedCases.map((c) => (
                    <a
                      key={c.slug}
                      href={c.demo}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-100 transition-all hover:border-blue-200 hover:shadow-lg"
                    >
                      <div className="relative aspect-video w-full overflow-hidden bg-gradient-to-br from-blue-50 to-slate-50">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={
                            c.imagem ??
                            `https://api.microlink.io/?url=${encodeURIComponent(c.demo!)}&screenshot=true&meta=false&embed=screenshot.url`
                          }
                          alt={c.titulo}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                          loading="lazy"
                        />
                      </div>
                      <div className="flex flex-1 flex-col justify-between p-5">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-base font-bold text-navy-950 group-hover:text-blue-700">
                              {c.titulo}
                            </h3>
                            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-300 transition-colors group-hover:text-blue-500" />
                          </div>
                          <p className="mt-2 text-xs leading-5 text-slate-500">
                            {c.resumo}
                          </p>
                        </div>
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                          <div className="flex flex-wrap gap-1.5">
                            {c.stack.slice(0, 3).map((t) => (
                              <span
                                key={t}
                                className="rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                          {c.resultado && (
                            <span className="text-[10px] font-semibold text-emerald-600">
                              {c.resultado}
                            </span>
                          )}
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {showStrategic && (
              <div className="mt-10">
                <p className="text-sm font-bold uppercase tracking-wide text-navy-950">
                  Clientes que confiam na LeadForge
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {strategicClients!.map((sc) => {
                    const siteHref = sc.website
                      ? sc.website.startsWith("http")
                        ? sc.website
                        : `https://${sc.website}`
                      : null;
                    const igHref = sc.instagram
                      ? `https://instagram.com/${sc.instagram.replace(/^@/, "")}`
                      : null;
                    const fbHref = sc.facebook
                      ? sc.facebook.startsWith("http")
                        ? sc.facebook
                        : `https://facebook.com/${sc.facebook.replace(/^@/, "")}`
                      : null;
                    const links = [
                      siteHref && { href: siteHref, Icon: ExternalLink },
                      igHref && { href: igHref, Icon: Instagram },
                      fbHref && { href: fbHref, Icon: Facebook },
                    ].filter(
                      (l): l is { href: string; Icon: typeof ExternalLink } =>
                        Boolean(l),
                    );

                    return (
                      <div
                        key={sc.id}
                        className="overflow-hidden rounded-2xl border border-slate-100"
                      >
                        {sc.hasCaseImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/public/clientes/${sc.id}/case-imagem`}
                            alt={`Case ${sc.companyName}`}
                            className="h-32 w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-32 w-full items-center justify-center bg-gradient-to-br from-blue-50 to-slate-50">
                            <Building2 className="h-8 w-8 text-blue-300" />
                          </div>
                        )}
                        <div className="flex items-center gap-3 p-4">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-navy-950">
                              {sc.companyName}
                            </p>
                            {sc.segment && (
                              <p className="truncate text-xs text-slate-400">
                                {sc.segment}
                              </p>
                            )}
                          </div>
                          {links.length > 0 && (
                            <div className="flex shrink-0 gap-2.5">
                              {links.map(({ href, Icon }) => (
                                <a
                                  key={href}
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-slate-300 transition-colors hover:text-blue-500"
                                >
                                  <Icon className="h-4 w-4" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function InfoLine({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Building2;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="h-5 w-5 shrink-0 text-blue-400" />
      <div>
        <p className="font-semibold uppercase tracking-wide text-blue-100/60">
          {label}
        </p>
        <p className="mt-0.5 leading-4 text-white">{value}</p>
      </div>
    </div>
  );
}
