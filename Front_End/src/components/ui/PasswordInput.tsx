"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/utils/utils";
import { Input } from "./Input";

export type PasswordInputProps = Omit<React.ComponentProps<"input">, "type"> & {
  /**
   * `"ui"` usa o primitivo `Input` (telas do design system, como o
   * `/cadastro`). `"bare"` (padrão) é um `<input>` sem estilo próprio: a tela
   * passa a classe dela em `className`, como já fazia.
   */
  variant?: "bare" | "ui";
  /** Classe do contêiner `relative` que envolve o campo e o botão. */
  wrapperClassName?: string;
  /** Classe do botão do olho (cor do ícone, quando a herdada não servir). */
  toggleClassName?: string;
};

/**
 * Campo de senha com o botão de mostrar/ocultar (padrão do `/login`).
 *
 * - Sempre começa oculto (`type="password"`).
 * - O botão é `type="button"`: nunca envia o formulário.
 * - O valor fica no mesmo `<input>`; só o `type` muda, então o autofill e o
 *   `autoComplete` continuam valendo.
 * - O `ref` vai para o `<input>` (funciona com o `register` do react-hook-form).
 */
export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  PasswordInputProps
>(
  (
    {
      variant = "bare",
      className,
      wrapperClassName,
      toggleClassName,
      ...props
    },
    ref,
  ) => {
    const [visible, setVisible] = React.useState(false);
    const type = visible ? "text" : "password";
    // `pr-11` depois da classe da tela: o texto não encosta no ícone. O
    // `block` tira a folga da linha de base (o botão fica da altura do campo);
    // um `flex` da tela, como o do `Input`, continua valendo.
    const inputClassName = cn("block", className, "pr-11");

    return (
      <div className={cn("relative", wrapperClassName)}>
        {variant === "ui" ? (
          <Input ref={ref} {...props} type={type} className={inputClassName} />
        ) : (
          <input ref={ref} {...props} type={type} className={inputClassName} />
        )}
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Ocultar senha" : "Mostrar senha"}
          aria-pressed={visible}
          aria-controls={props.id}
          className={cn(
            // Alvo de toque de 44 × 44 px, centrado na altura do campo (que
            // varia de tela para tela).
            "absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-r-lg text-current opacity-60 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current",
            toggleClassName,
          )}
        >
          {visible ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
    );
  },
);

PasswordInput.displayName = "PasswordInput";
