/**
 * Página pública de avaliação do atendimento (2D). O link do e-mail de
 * encerramento abre AQUI; a nota só é gravada pelo POST do formulário.
 */

import type { Metadata } from "next";
import { peekFeedbackToken } from "@backend/lib/tickets/closure-repository";
import { AvaliacaoForm } from "@frontend/components/tickets/AvaliacaoForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Avaliação do atendimento",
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

export default async function AvaliacaoPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; nota?: string }>;
}) {
  const { t, nota } = await searchParams;
  if (!t) {
    return (
      <Aviso
        titulo="Link inválido"
        texto="O endereço está incompleto. Abra o link exatamente como recebeu no e-mail."
      />
    );
  }

  const { state, view } = await peekFeedbackToken(t);
  if (state === "ALREADY_SENT") {
    return (
      <Aviso
        titulo="Avaliação já registrada"
        texto="Obrigado! A sua avaliação deste atendimento já foi recebida."
      />
    );
  }
  if (state === "EXPIRED") {
    return (
      <Aviso
        titulo="O prazo para avaliar terminou"
        texto="Obrigado pelo interesse. Se quiser comentar o atendimento, fale com a nossa equipe."
      />
    );
  }
  if (state === "UNAVAILABLE") {
    return (
      <Aviso
        titulo="Avaliação indisponível"
        texto="Este atendimento não está mais disponível para avaliação."
      />
    );
  }
  if (state !== "VALID" || !view) {
    return (
      <Aviso
        titulo="Link inválido ou já utilizado"
        texto="Confira se abriu o endereço completo do e-mail."
      />
    );
  }

  const parsed = Number(nota);
  const preselect =
    Number.isInteger(parsed) && parsed >= 1 && parsed <= 5 ? parsed : null;

  return (
    <Shell>
      <p className="text-xs font-medium uppercase tracking-wide text-navy-100/40">
        Chamado {view.protocol}
      </p>
      <h1 className="mt-1 text-lg font-bold text-white">
        Como foi o atendimento?
      </h1>
      <p className="mt-1 text-sm text-navy-100/70">{view.subject}</p>
      <div className="mt-5">
        <AvaliacaoForm token={t} preselect={preselect} />
      </div>
    </Shell>
  );
}
