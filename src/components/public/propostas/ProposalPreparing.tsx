"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

/**
 * Estado de espera da página pública da proposta (hotfix final PR 7, item
 * 2: "link público não pode depender de F5") — renderizado quando
 * `markSentByShareTokenDetailed` devolve `busy` (o advisory lock desta
 * Proposal está ocupado por um envio por e-mail em andamento). Em vez de
 * segurar a requisição HTTP até 40s (o que a página pública nunca deve
 * fazer — ver `markSentByShareTokenDetailed`), a página responde
 * IMEDIATAMENTE com este componente, que re-tenta sozinho.
 *
 * `router.refresh()` reexecuta o Server Component da página — quando o
 * envio em andamento terminar (sucesso ou falha) e o lock liberar, a
 * próxima tentativa de `markSentByShareTokenDetailed` deixa de devolver
 * `busy` e a página volta a renderizar a proposta normalmente, o que
 * desmonta este componente (o `useEffect` abaixo limpa o intervalo
 * sozinho). Nunca recebe nem exibe nenhum dado da proposta (nome, e-mail,
 * valor) — só o texto estático abaixo; o token continua sendo a única
 * credencial pública, e nenhuma chamada daqui vai pra um endpoint que
 * aceite tenant/space.
 */
const POLL_INTERVAL_MS = 1_000;
const POLL_TIMEOUT_MS = 45_000;

export function ProposalPreparing() {
  const router = useRouter();
  const [timedOut, setTimedOut] = useState(false);
  // Ref em vez de dependência direta do `useEffect` de propósito: o
  // `setTimedOut` abaixo re-renderiza o componente, e se `router` (ou o
  // objeto devolvido por `useRouter()`) não for uma referência
  // perfeitamente estável entre renders, um dependency array `[router]`
  // reiniciaria o efeito — e junto dele a contagem de `startedAt` — toda
  // vez que o componente re-renderiza, nunca de fato encerrando o polling
  // no timeout. O efeito abaixo roda uma ÚNICA vez, na montagem.
  const refreshRef = useRef(router.refresh);
  refreshRef.current = router.refresh;

  useEffect(() => {
    const startedAt = Date.now();
    const interval = setInterval(() => {
      if (Date.now() - startedAt >= POLL_TIMEOUT_MS) {
        clearInterval(interval);
        setTimedOut(true);
        return;
      }
      refreshRef.current();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="mx-auto flex max-w-[520px] flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white/80 px-6 py-14 text-center shadow-sm backdrop-blur-sm">
      <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
      <div>
        <p className="text-base font-medium text-slate-700">
          Preparando sua proposta...
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Isso leva só um instante. A página atualiza sozinha.
        </p>
      </div>
      {timedOut && (
        <p className="text-xs text-slate-400">
          Está demorando mais que o esperado — atualize a página em instantes.
        </p>
      )}
    </div>
  );
}
