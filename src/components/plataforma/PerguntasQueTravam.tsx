import { Check } from "lucide-react";
import { OBJECOES_PLATAFORMA } from "../../content/plataforma";

/**
 * Objeções respondidas diretamente, acima do FAQ tradicional — formato mais
 * direto (sem accordion) porque as respostas já são curtas.
 */
export function PerguntasQueTravam() {
  return (
    <div className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-2">
      {OBJECOES_PLATAFORMA.map((o) => (
        <div
          key={o.pergunta}
          className="rounded-xl border border-gray-200 bg-white p-5"
        >
          <p className="flex items-start gap-2 text-sm font-bold text-navy-900">
            <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-orange-500" />
            {o.pergunta}
          </p>
          <p className="mt-2 pl-6 text-sm leading-relaxed text-gray-600">
            {o.resposta}
          </p>
        </div>
      ))}
    </div>
  );
}
