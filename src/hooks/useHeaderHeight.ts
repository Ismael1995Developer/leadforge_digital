"use client";

import { useState, useEffect } from "react";

/**
 * Hook para calcular a altura dinâmica do header
 * Útil para posicionar elementos sticky abaixo do header fixo
 */
export function useHeaderHeight() {
  const [headerHeight, setHeaderHeight] = useState(112); // Valor padrão: 7rem (112px)

  useEffect(() => {
    if (typeof window !== "undefined") {
      const updateHeaderHeight = () => {
        const header = document.querySelector("header");
        if (header) {
          const headerRect = header.getBoundingClientRect();
          const newHeight = headerRect.height;
          setHeaderHeight(newHeight);

          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "useHeaderHeight.ts:updateHeaderHeight",
                message: "Header height calculated",
                data: {
                  headerHeight: newHeight,
                  headerTop: headerRect.top,
                  viewportHeight: window.innerHeight,
                  windowWidth: window.innerWidth,
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "A",
              }),
            },
          ).catch(() => {});
          // #endregion
        }
      };

      // Aguardar um frame para garantir que o DOM está totalmente renderizado
      requestAnimationFrame(() => {
        updateHeaderHeight();
      });

      // Calcular quando a janela redimensionar
      window.addEventListener("resize", updateHeaderHeight);

      // Observar mudanças no header (ex: quando categorias carregam)
      const header = document.querySelector("header");
      if (header) {
        const resizeObserver = new ResizeObserver(() => {
          // Usar um pequeno delay para garantir que todas as mudanças foram aplicadas
          setTimeout(updateHeaderHeight, 50);
        });
        resizeObserver.observe(header);

        return () => {
          window.removeEventListener("resize", updateHeaderHeight);
          resizeObserver.disconnect();
        };
      }

      return () => {
        window.removeEventListener("resize", updateHeaderHeight);
      };
    }
  }, []);

  return headerHeight;
}
