"use client";

import { checkBirthDate } from "@backend/lib/saas-signup/age";
import {
  ADULT_DECLARATION_TEXT,
  ADULT_DECLARATION_VERSION,
  SIGNUP_TERMS_PATH,
} from "@backend/lib/saas-signup/terms";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";

/** Valor do bloco de maioridade, pronto para o corpo da requisição. */
export interface MaioridadeValue {
  birthDate: string;
  adultDeclaration: boolean;
}

export const EMPTY_MAIORIDADE: MaioridadeValue = {
  birthDate: "",
  adultDeclaration: false,
};

/** Campos do corpo (Feature-049); o servidor confere de novo. */
export function maioridadePayload(value: MaioridadeValue) {
  return {
    birthDate: value.birthDate,
    adultDeclaration: value.adultDeclaration,
    adultDeclarationVersion: ADULT_DECLARATION_VERSION,
  };
}

/** Pronto para enviar: data de 18+ válida e declaração marcada. */
export function maioridadeCompleta(value: MaioridadeValue): boolean {
  return (
    value.adultDeclaration && checkBirthDate(value.birthDate, new Date()).ok
  );
}

/**
 * Data de nascimento + declaração de maioridade e ciência do ECA Digital
 * (Feature-049). Usado no cadastro, no checkout, no convite e na tela de
 * completar o cadastro. A caixa nunca vem marcada.
 */
export function MaioridadeCampos({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: MaioridadeValue;
  onChange: (next: MaioridadeValue) => void;
}) {
  // O campo de data só entrega valor completo: a mensagem aparece assim que a
  // data é preenchida, e não ao sair do campo — com o "ao sair", ela surgia
  // no meio do clique na caixa abaixo, empurrava a caixa e o clique se perdia.
  const check = value.birthDate
    ? checkBirthDate(value.birthDate, new Date())
    : null;
  const dateError = check && !check.ok ? check.message : null;
  const dateId = `${idPrefix}-nascimento`;
  const errorId = `${dateId}-erro`;
  const declId = `${idPrefix}-maioridade`;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={dateId}>Data de nascimento</Label>
        <Input
          id={dateId}
          type="date"
          autoComplete="bday"
          value={value.birthDate}
          min="1900-01-01"
          aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? errorId : undefined}
          onChange={(event) =>
            onChange({ ...value, birthDate: event.target.value })
          }
          required
        />
        {dateError ? (
          <p id={errorId} role="alert" className="text-sm text-red-600">
            {dateError}
          </p>
        ) : null}
      </div>
      <div className="flex items-start gap-2">
        <input
          id={declId}
          type="checkbox"
          className="mt-1"
          checked={value.adultDeclaration}
          onChange={(event) =>
            onChange({ ...value, adultDeclaration: event.target.checked })
          }
          required
        />
        <label htmlFor={declId} className="text-sm">
          {ADULT_DECLARATION_TEXT}{" "}
          <a
            className="underline"
            href={SIGNUP_TERMS_PATH}
            target="_blank"
            rel="noopener noreferrer"
          >
            Ver Termos de Uso
          </a>
        </label>
      </div>
    </div>
  );
}
