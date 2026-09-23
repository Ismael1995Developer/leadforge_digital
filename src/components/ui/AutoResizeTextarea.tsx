"use client";

import * as React from "react";

export interface AutoResizeTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Altura mínima em linhas — o textarea nunca fica menor que isto, mesmo
   *  vazio. Default 4 (pedido explícito: campo de texto longo precisa dar
   *  espaço pra ler/escrever, não ficar do tamanho de um input). */
  minRows?: number;
  /** Altura máxima em pixels antes de passar a rolar por dentro em vez de
   *  continuar crescendo — protege o layout de um texto colado gigante.
   *  Default 320px (~16 linhas em text-sm), generoso o bastante pra não
   *  cortar leitura de conteúdo normal. */
  maxHeightPx?: number;
}

/**
 * Textarea que cresce sozinho conforme o conteúdo, do tamanho de `minRows`
 * até `maxHeightPx` — dali em diante rola por dentro em vez de continuar
 * empurrando o layout. Substitui o padrão antigo `rows={2}` + `resize-none`
 * espalhado pelos campos longos de Task, que cortava a leitura/escrita de
 * qualquer texto com mais de duas linhas.
 *
 * Sem `value`/`defaultValue` controlado por fora: funciona tanto com
 * `{...register(name)}` do react-hook-form (não-controlado — o valor inicial
 * do DOM já vem certo no PRIMEIRO render, que é quando o resize roda) quanto
 * com um textarea controlado normal.
 *
 * `resize-none` fica embutido de propósito: a alça de redimensionar manual
 * do navegador brigaria com o ajuste automático (o usuário arrasta, solta o
 * mouse, on-input dispara de novo e desfaz o tamanho escolhido). Quem quiser
 * mais espaço já tem: o campo cresce sozinho.
 *
 * Sem cor/tema embutido — herda inteiramente do `className` recebido, igual
 * a todo outro campo dos formulários de Task (que hoje usam uma paleta
 * navy fixa, sem variante `dark:`). Não é responsabilidade deste componente
 * decidir tema; ele só cuida do comportamento de altura.
 */
export const AutoResizeTextarea = React.forwardRef<
  HTMLTextAreaElement,
  AutoResizeTextareaProps
>(
  (
    { className, minRows = 4, maxHeightPx = 320, style, onInput, ...props },
    forwardedRef,
  ) => {
    const innerRef = React.useRef<HTMLTextAreaElement | null>(null);

    const resize = React.useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      // Zera antes de medir: scrollHeight só reflete o conteúdo de verdade
      // quando a altura atual não está "segurando" um valor antigo maior
      // (ex.: texto apagado — sem isso o campo nunca encolhe de volta).
      el.style.height = "0px";
      el.style.height = `${Math.min(el.scrollHeight, maxHeightPx)}px`;
    }, [maxHeightPx]);

    // Sem array de dependências: roda depois de TODO render, então cobre os
    // três gatilhos de mudança de conteúdo que interessam aqui — digitação
    // (o próprio onInput já chama resize, mas o valor só é garantido depois
    // do commit do DOM), o valor inicial no primeiro render (não-controlado,
    // via register/defaultValue) e um `value` controlado trocado por fora.
    React.useLayoutEffect(() => {
      resize();
    });

    // Recalcula ao rotacionar o celular ou redimensionar a janela: a mesma
    // quantidade de texto pode quebrar em mais ou menos linhas com a largura
    // nova, e a altura precisa acompanhar.
    React.useEffect(() => {
      window.addEventListener("resize", resize);
      return () => window.removeEventListener("resize", resize);
    }, [resize]);

    return (
      <textarea
        ref={(node) => {
          innerRef.current = node;
          if (typeof forwardedRef === "function") forwardedRef(node);
          else if (forwardedRef) forwardedRef.current = node;
        }}
        rows={minRows}
        onInput={(e) => {
          resize();
          onInput?.(e);
        }}
        style={{ maxHeight: `${maxHeightPx}px`, overflowY: "auto", ...style }}
        className={`resize-none ${className ?? ""}`}
        {...props}
      />
    );
  },
);

AutoResizeTextarea.displayName = "AutoResizeTextarea";
