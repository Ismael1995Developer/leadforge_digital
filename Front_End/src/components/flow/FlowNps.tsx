"use client";

/**
 * Pesquisa de satisfação em cartão no canto (Feature-021.3). Não intrusiva:
 * não bloqueia a tela, dispensa por botão e por Esc, e "Agora não" lembra por
 * trimestre neste navegador. O servidor decide se está devida e guarda uma
 * resposta por pessoa e trimestre.
 */

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { flowFetch, jsonInit } from "./api";

const KEY = "flow:nps-adiada:";

function lembrado(quarter: string): boolean {
  try {
    return window.localStorage.getItem(KEY + quarter) === "1";
  } catch {
    return false;
  }
}

export function FlowNps() {
  const [quarter, setQuarter] = useState<string | null>(null);
  const [score, setScore] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [enviado, setEnviado] = useState(false);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    void flowFetch<{ due: boolean; quarter: string }>("/api/flow/nps").then(
      (r) => {
        if (r.ok && r.data.due && !lembrado(r.data.quarter)) {
          setQuarter(r.data.quarter);
        }
      },
    );
  }, []);

  const fechar = (lembrar: boolean) => {
    if (lembrar && quarter) {
      try {
        window.localStorage.setItem(KEY + quarter, "1");
      } catch {
        /* sem armazenamento: só some nesta sessão */
      }
    }
    setQuarter(null);
  };

  useEffect(() => {
    if (!quarter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") fechar(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quarter]);

  if (!quarter) return null;

  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (score === null) return;
    setErro(false);
    const r = await flowFetch(
      "/api/flow/nps",
      jsonInit("POST", {
        score,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      }),
    );
    if (!r.ok) {
      setErro(true);
      return;
    }
    setEnviado(true);
    setTimeout(() => setQuarter(null), 2500);
  };

  return (
    <aside
      aria-label="Pesquisa de satisfação"
      className="fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-lg border border-border bg-background p-4 shadow-lg"
    >
      {enviado ? (
        <p role="status" className="text-sm">
          Obrigado pela resposta!
        </p>
      ) : (
        <form onSubmit={enviar} className="space-y-3">
          <fieldset>
            <legend className="text-sm font-medium">
              De 0 a 10, o quanto você recomendaria o LeadForge Flow a um
              colega?
            </legend>
            <div className="mt-2 flex flex-wrap gap-1">
              {Array.from({ length: 11 }, (_, n) => (
                <label
                  key={n}
                  className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border text-sm focus-within:outline focus-within:outline-2 ${
                    score === n
                      ? "border-orange-500 bg-orange-500 text-navy-950"
                      : "border-border"
                  }`}
                >
                  <input
                    type="radio"
                    name="nps-nota"
                    value={n}
                    checked={score === n}
                    onChange={() => setScore(n)}
                    className="sr-only"
                  />
                  {n}
                </label>
              ))}
            </div>
          </fieldset>
          {score !== null && (
            <div>
              <label htmlFor="nps-comentario" className="mb-1 block text-sm">
                Quer contar o motivo? (opcional)
              </label>
              <textarea
                id="nps-comentario"
                value={comment}
                maxLength={500}
                rows={2}
                onChange={(e) => setComment(e.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </div>
          )}
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              Não foi possível enviar. Tente de novo.
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={score === null}>
              Enviar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => fechar(true)}
            >
              Agora não
            </Button>
          </div>
        </form>
      )}
    </aside>
  );
}
