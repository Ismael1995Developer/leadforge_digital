"use client";

/**
 * Batida de presença do painel.
 *
 * Leve de propósito: um POST por minuto, e SÓ quando há sinal de uso real.
 * Três condições precisam valer juntas:
 *
 * 1. a aba está visível (`document.visibilityState`);
 * 2. houve interação desde a última batida (mouse, teclado, toque, rolagem);
 * 3. a página está em primeiro plano agora.
 *
 * Sem isso, uma aba esquecida aberta a noite inteira viraria "uso da
 * plataforma" — que é justamente o que não pode acontecer. O servidor ainda
 * limita o crédito por batida, então nem um cliente adulterado infla o tempo.
 *
 * Abas do mesmo navegador compartilham o cookie de dispositivo, então dez
 * abas continuam sendo uma sessão só: a segunda batida simultânea encontra
 * zero segundo para creditar.
 */

import { useEffect, useRef } from "react";

const INTERVALO_MS = 60_000;
const URL = "/api/painel/monitoramento/presenca";

export function PresenceBeacon({ space }: { space?: string }) {
  const interagiu = useRef(true); // a primeira batida marca a chegada
  const enviando = useRef(false);

  useEffect(() => {
    const marcar = () => {
      interagiu.current = true;
    };
    const eventos = [
      "pointerdown",
      "keydown",
      "wheel",
      "touchstart",
      "focus",
    ] as const;
    for (const e of eventos) {
      window.addEventListener(e, marcar, { passive: true });
    }

    const bater = async () => {
      if (document.visibilityState !== "visible") return;
      if (!interagiu.current) return;
      if (enviando.current) return;
      enviando.current = true;
      try {
        await fetch(URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(space ? { space } : {}),
          keepalive: true,
        });
        interagiu.current = false;
      } catch {
        // Falha de rede não pode quebrar o painel: a próxima batida tenta.
      } finally {
        enviando.current = false;
      }
    };

    void bater();
    const timer = window.setInterval(bater, INTERVALO_MS);

    // Voltar para a aba conta como interação — a pessoa está de volta.
    const aoVoltar = () => {
      if (document.visibilityState === "visible") {
        interagiu.current = true;
        void bater();
      }
    };
    document.addEventListener("visibilitychange", aoVoltar);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
      for (const e of eventos) window.removeEventListener(e, marcar);
    };
  }, [space]);

  return null;
}
