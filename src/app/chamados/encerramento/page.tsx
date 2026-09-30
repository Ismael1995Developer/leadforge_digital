/**
 * Página pública do pedido de confirmação da conclusão (2D).
 *
 * O link do e-mail abre AQUI — a resposta só é gravada pelo POST do
 * formulário (scanners de link fazem prefetch). Com link válido mostra o
 * mínimo para decidir: protocolo, assunto, resumo do pedido, parecer e prazo.
 * Estados inválidos mostram só uma mensagem, sem dado do chamado.
 */

import type { Metadata } from "next";
import { peekClosureToken } from "@/lib/tickets/closure-repository";
import { formatClosureDate } from "@/lib/tickets/closure-email";
import { EncerramentoForm } from "@/components/tickets/EncerramentoForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Confirmação de chamado",
  robots: { index: false, follow: false },
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 px-4 py-8">
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-white/10 bg-navy-900/70 p-6 shadow-2xl sm:p-8">
        {children}
      </div>
    </div>
  );
}

function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <Shell>
      <h1 className="text-lg font-bold text-white">{titulo}</h1>
      <p className="mt-2 text-sm text-navy-100/60">{texto}</p>
    </Shell>
  );
}

export default async function EncerramentoPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; acao?: string }>;
}) {
  const { t, acao } = await searchParams;
  if (!t) {
    return (
      <Aviso
        titulo="Link inválido"
        texto="O endereço está incompleto. Abra o link exatamente como recebeu no e-mail."
      />
    );
  }

  const { state, view } = await peekClosureToken(t);
  if (state === "ANSWERED") {
    return (
      <Aviso
        titulo="Esta solicitação já foi respondida"
        texto="Não é preciso fazer nada. Se tiver dúvida, fale com a nossa equipe."
      />
    );
  }
  if (state === "CLOSED") {
    return (
      <Aviso
        titulo="Este chamado já foi encerrado"
        texto="Não é preciso fazer nada. Se tiver dúvida, fale com a nossa equipe."
      />
    );
  }
  if (state === "EXPIRED") {
    return (
      <Aviso
        titulo="O prazo para responder terminou"
        texto="Se ainda precisar de ajuda com este atendimento, fale com a nossa equipe."
      />
    );
  }
  if (state === "SUPERSEDED") {
    return (
      <Aviso
        titulo="Esta solicitação não está mais ativa"
        texto="O atendimento voltou para a equipe. Você receberá um novo pedido de confirmação quando ele for concluído."
      />
    );
  }
  if (state !== "VALID" || !view) {
    return (
      <Aviso
        titulo="Link inválido ou já respondido"
        texto="Confira se abriu o endereço completo do e-mail. Em caso de dúvida, fale com a nossa equipe."
      />
    );
  }

  return (
    <Shell>
      <p className="text-xs font-medium uppercase tracking-wide text-navy-100/40">
        Chamado {view.protocol}
      </p>
      <h1 className="mt-1 text-lg font-bold text-white">
        Confirme a conclusão do atendimento
      </h1>
      <p className="mt-1 text-sm text-navy-100/70">{view.subject}</p>

      {view.requestSummary && (
        <div className="mt-4">
          <p className="text-xs font-semibold text-navy-100/50">
            O que foi solicitado
          </p>
          <p className="mt-1 text-sm text-navy-100/70">{view.requestSummary}</p>
        </div>
      )}

      {view.reports.map((r) => (
        <div
          key={r.taskId}
          className="mt-4 rounded-xl border border-white/10 bg-navy-950/40 p-4"
        >
          <p className="text-xs font-semibold text-navy-100/50">
            O que foi realizado
          </p>
          <p className="mt-1 whitespace-pre-line text-sm text-white">
            {r.completionReport}
          </p>
          <p className="mt-2 text-[11px] text-navy-100/40">
            Concluído em {formatClosureDate(r.completedAt)}
            {r.assigneeName ? ` · ${r.assigneeName}` : ""}
          </p>
        </div>
      ))}

      <p className="mt-4 text-sm text-navy-100/60">
        Responda até{" "}
        <strong className="text-white">
          {formatClosureDate(view.deadlineAt)}
        </strong>
        . Sem resposta dentro do prazo, o chamado é encerrado automaticamente.
      </p>

      <div className="mt-5">
        <EncerramentoForm
          token={t}
          preselect={acao === "corrigir" ? "CONTEST" : "ACCEPT"}
        />
      </div>
    </Shell>
  );
}
