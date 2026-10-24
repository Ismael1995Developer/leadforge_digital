/**
 * Página pública de decisão do solicitante.
 *
 * O link do e-mail para AQUI — não numa rota que já aplica a decisão. Ver a
 * nota em `api/chamados/aprovacao/route.ts`: scanners de e-mail fazem
 * prefetch de links, e um GET que aprovasse cobrança seria disparado por um
 * robô antes de a pessoa abrir a mensagem.
 *
 * A página não exibe valores nem dados do chamado: quem tem o link já
 * recebeu tudo por e-mail, e repetir aqui transformaria a URL num vazamento
 * caso ela fosse encaminhada por engano.
 */

import type { Metadata } from "next";
import { peekApprovalToken } from "@backend/lib/tickets/approval";
import { AprovacaoForm } from "@frontend/components/tickets/AprovacaoForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Aprovação de chamado",
  robots: { index: false, follow: false },
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-navy-950 px-4 py-8">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/10 bg-navy-900/70 p-6 shadow-2xl sm:p-8">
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

export default async function AprovacaoPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; decisao?: string }>;
}) {
  const { t, decisao } = await searchParams;
  if (!t) {
    return (
      <Aviso
        titulo="Link inválido"
        texto="O endereço está incompleto. Abra o link exatamente como recebeu no e-mail."
      />
    );
  }

  const lookup = await peekApprovalToken(t);
  if (lookup.state === "ALREADY_USED") {
    return (
      <Aviso
        titulo="Esta solicitação já foi respondida"
        texto="Não é preciso fazer nada. Se tiver dúvida sobre o que foi decidido, fale com a nossa equipe."
      />
    );
  }
  if (lookup.state === "SUPERSEDED") {
    // A cobrança deixou de existir (ex.: a equipe reconheceu uma correção
    // coberta pelo projeto). Nada a aprovar — e nada que o link ainda faça.
    return (
      <Aviso
        titulo="Esta solicitação de aprovação não está mais ativa"
        texto="Não é preciso fazer nada. Se tiver dúvida sobre o atendimento, fale com a nossa equipe."
      />
    );
  }
  if (lookup.state === "EXPIRED") {
    return (
      <Aviso
        titulo="Este link expirou"
        texto="Por segurança, o link de aprovação tem validade. Fale com a equipe para receber um novo."
      />
    );
  }
  if (lookup.state === "NOT_FOUND") {
    // Mesma tela de "já respondido": distinguir revelaria quais tokens
    // existem de verdade.
    return (
      <Aviso
        titulo="Link inválido ou já respondido"
        texto="Confira se abriu o endereço completo do e-mail. Em caso de dúvida, fale com a nossa equipe."
      />
    );
  }

  return (
    <Shell>
      <AprovacaoForm
        token={t}
        preselect={
          decisao === "rejeitar"
            ? "REJECTED"
            : decisao === "adiar"
              ? "DEFERRED"
              : "APPROVED"
        }
      />
    </Shell>
  );
}
