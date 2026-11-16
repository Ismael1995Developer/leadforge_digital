"use client";

/**
 * Aviso ANTES do botão de contratar (Feature-033.A5): a contratação exige a
 * verificação em duas etapas. O link leva à ativação e volta ao checkout.
 */
export function AvisoDuasEtapas({ returnTo }: { returnTo: string }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-amber-500/50 p-3 text-sm"
    >
      <p className="font-medium">
        Ative a verificação em duas etapas para contratar.
      </p>
      <p className="mt-1">
        Ela protege a cobrança da sua organização.{" "}
        <a
          className="underline"
          href={`/conta/seguranca?next=${encodeURIComponent(returnTo)}`}
        >
          Ativar verificação em duas etapas
        </a>{" "}
        e voltar ao checkout.
      </p>
    </div>
  );
}
