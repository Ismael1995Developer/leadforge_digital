import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getActiveSpace } from "@backend/lib/spaces/server";
import { requireFinance } from "@backend/lib/financeiro/authz";
import { BadRequestError, NotFoundError } from "@backend/lib/api-errors";
import { hourlyBillingScope } from "@backend/lib/faturamento-horas/repository";
import { loadClientStatement } from "@backend/lib/faturamento-horas/statement-repository";
import {
  STATEMENT_MODES,
  statementSubject,
  type StatementMode,
} from "@backend/lib/faturamento-horas/statement";
import { RUN_STATUS_LABEL } from "@backend/lib/faturamento-horas/labels";
import { StatementPreview } from "@frontend/components/panel/financeiro/StatementPreview";
import { StatementSendPanel } from "@frontend/components/panel/financeiro/StatementSendPanel";

export const dynamic = "force-dynamic";

/**
 * Relatório mensal do Client — prévia interna e impressão (sem motor de
 * PDF). Exibe exatamente o HTML que o e-mail leva; escopo tenant + espaço
 * ativo e Financeiro/read aplicados no servidor.
 */
export default async function ClientStatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ modo?: string }>;
}) {
  const space = await getActiveSpace();
  if (!space.showFinance) redirect("/dashboard");
  let access;
  try {
    access = await requireFinance("read");
  } catch {
    redirect("/dashboard");
  }
  const { id } = await params;
  const { modo } = await searchParams;
  const mode: StatementMode = (STATEMENT_MODES as readonly string[]).includes(
    modo ?? "",
  )
    ? (modo as StatementMode)
    : "RESUMIDO";

  let result;
  try {
    result = await loadClientStatement(hourlyBillingScope(access), id, mode);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof BadRequestError) {
      return (
        <div className="mx-auto max-w-3xl p-6 text-sm text-navy-100/70">
          {error.message}
        </div>
      );
    }
    throw error;
  }
  const { run, statement, html } = result;
  const modeHref = (m: StatementMode) =>
    `/dashboard/financeiro/fechamentos/${run.id}/relatorio?modo=${m}`;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-navy-100/50">
            {space.name} · Relatório do cliente ·{" "}
            {RUN_STATUS_LABEL[run.status] ?? run.status}
          </p>
          <h1 className="text-xl font-semibold text-white">
            {statementSubject(statement)}
          </h1>
          <p className="text-sm text-navy-100/60">{run.clientName}</p>
        </div>
        <nav
          aria-label="Modo do relatório"
          className="flex rounded-lg border border-white/10 p-0.5 text-xs"
        >
          {STATEMENT_MODES.map((m) => (
            <Link
              key={m}
              href={modeHref(m)}
              aria-current={m === mode ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 ${
                m === mode
                  ? "bg-white/10 text-white"
                  : "text-navy-100/60 hover:text-white"
              }`}
            >
              {m === "RESUMIDO" ? "Resumido" : "Detalhado"}
            </Link>
          ))}
        </nav>
      </div>

      {run.status === "DRAFT" && (
        <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          Rascunho: os valores ainda podem mudar. Finalize o fechamento para
          enviar o relatório ao cliente.
        </p>
      )}
      {statement.issues.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-200"
        >
          <p className="font-medium">
            Inconsistência no fechamento — o envio fica bloqueado:
          </p>
          <ul className="list-disc pl-4">
            {statement.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      )}

      <StatementSendPanel
        runId={run.id}
        mode={mode}
        blockedReason={
          run.status !== "FINALIZED" && run.status !== "INVOICED"
            ? "Só um fechamento finalizado pode ser enviado ao cliente."
            : statement.issues.length
              ? "Corrija a inconsistência do fechamento antes de enviar."
              : null
        }
      />

      <StatementPreview html={html} />
    </div>
  );
}
