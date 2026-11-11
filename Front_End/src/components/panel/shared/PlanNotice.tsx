/**
 * Aviso do plano (Feature-017.6): o que o servidor decidiu sobre uma ação do
 * cliente SaaS. Só desenha a mensagem; quem decide é o backend.
 *
 * Nasce na segunda tela que precisa dele (CRM, equipe, arquivos, tarefas).
 * `role="alert"` para leitor de tela anunciar na hora em que aparece.
 */

export interface PlanNoticeError {
  status: number;
  code: string | null;
  message: string;
}

type Kind = "limit" | "read_only" | "forbidden" | "error";

function kindOf(e: PlanNoticeError): Kind {
  if (e.code === "PLAN_LIMIT") return "limit";
  if (e.code === "PLAN_READ_ONLY") return "read_only";
  if (e.status === 403) return "forbidden";
  return "error";
}

const TITLE: Record<Kind, string> = {
  limit: "Limite do plano atingido",
  read_only: "Seu plano permite só consultar",
  forbidden: "Sem permissão",
  error: "Não foi possível concluir",
};

const TONE: Record<Kind, string> = {
  limit: "border-yellow-400/40 bg-yellow-400/10 text-yellow-100",
  read_only: "border-sky-400/40 bg-sky-400/10 text-sky-100",
  forbidden: "border-red-400/40 bg-red-400/10 text-red-100",
  error: "border-red-400/40 bg-red-400/10 text-red-100",
};

export function PlanNotice({
  error,
  className = "",
}: {
  error: PlanNoticeError | null;
  className?: string;
}) {
  if (!error) return null;
  const kind = kindOf(error);
  return (
    <div
      role="alert"
      data-kind={kind}
      className={`rounded-lg border px-4 py-3 text-sm ${TONE[kind]} ${className}`}
    >
      <p className="font-semibold">{TITLE[kind]}</p>
      <p className="mt-0.5 opacity-90">{error.message}</p>
    </div>
  );
}
