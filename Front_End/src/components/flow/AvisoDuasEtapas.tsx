"use client";

/**
 * Aviso ANTES do botão de contratar (Feature-033.A5): a contratação exige a
 * verificação em duas etapas. O link leva à ativação e volta ao checkout.
 */
export function AvisoDuasEtapas({
  returnTo,
  acao = "contratar",
}: {
  returnTo: string;
  /** O que exige o 2FA (padrão: contratar). Ex.: "pedir estorno". */
  acao?: string;
}) {
  return (
    <div
      role="alert"
      className="rounded-md border border-amber-500/50 p-3 text-sm"
    >
      <p className="font-medium">
        Ative a verificação em duas etapas para {acao}.
      </p>
      <p className="mt-1">
        Ela protege a cobrança da sua organização.{" "}
        <a
          className="underline"
          href={`/conta/seguranca?next=${encodeURIComponent(returnTo)}`}
        >
          Ativar verificação em duas etapas
        </a>{" "}
        {acao === "contratar"
          ? "e voltar ao checkout."
          : "e voltar a esta página."}
      </p>
    </div>
  );
}
