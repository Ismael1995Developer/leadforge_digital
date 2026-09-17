/**
 * Validação da configuração de aprovadores.
 *
 * Cada regra aqui existe porque, passando, produziria um prazo impossível de
 * cumprir ou um encaminhamento que não encaminha nada.
 */

import { describe, expect, it } from "vitest";
import {
  businessWindowOf,
  validateApproverConfig,
  type ApproverConfigDTO,
} from "./approver-config";

const valido = {
  primaryEmail: "chefe@cliente.test",
  secondaryEmail: "diretor@cliente.test",
  responseDeadlineHours: 48,
};

describe("validateApproverConfig", () => {
  it("aceita a configuração mínima", () => {
    expect(() =>
      validateApproverConfig({ primaryEmail: "a@b.test" }),
    ).not.toThrow();
  });

  it("exige o aprovador principal para EXIGIR aprovação", () => {
    expect(() => validateApproverConfig({ primaryEmail: "" })).toThrow(
      /principal/i,
    );
    expect(() =>
      validateApproverConfig({ primaryEmail: "nao-e-email" }),
    ).toThrow(/principal/i);
  });

  it("DESATIVAR não exige aprovador — não há quem indicar", () => {
    // Obrigar quem desativa a inventar um endereço colocaria no banco um
    // destinatário de pedido de autorização de gasto que ninguém escolheu.
    expect(() =>
      validateApproverConfig({ requireExternalApproval: false }),
    ).not.toThrow();
    expect(() =>
      validateApproverConfig({
        requireExternalApproval: false,
        primaryEmail: "",
      }),
    ).not.toThrow();
  });

  it("mas um e-mail DIGITADO errado é recusado mesmo ao desativar", () => {
    // Silenciar aqui gravaria lixo que voltaria a ser usado no dia em que
    // alguém reativasse a exigência.
    expect(() =>
      validateApproverConfig({
        requireExternalApproval: false,
        primaryEmail: "nao-e-email",
      }),
    ).toThrow(/inválido/i);
  });

  it("recusa secundário IGUAL ao principal", () => {
    // Encaminhar para quem já não respondeu não é encaminhar.
    expect(() =>
      validateApproverConfig({
        primaryEmail: "MESMO@cliente.test",
        secondaryEmail: "mesmo@cliente.test",
      }),
    ).toThrow(/diferente do principal/i);
  });

  it("aceita ficar SEM secundário — é escolha válida", () => {
    expect(() =>
      validateApproverConfig({ primaryEmail: "a@b.test", secondaryEmail: "" }),
    ).not.toThrow();
  });

  it("recusa prazo fora de 1..720 horas", () => {
    for (const h of [0, -1, 721, 1.5]) {
      expect(() =>
        validateApproverConfig({ ...valido, responseDeadlineHours: h }),
      ).toThrow(/prazo/i);
    }
    expect(() =>
      validateApproverConfig({ ...valido, responseDeadlineHours: 1 }),
    ).not.toThrow();
  });

  it("recusa horário malformado e término antes do início", () => {
    expect(() =>
      validateApproverConfig({ ...valido, businessStart: "8h" }),
    ).toThrow(/início/i);
    expect(() =>
      validateApproverConfig({ ...valido, businessEnd: "25:00" }),
    ).toThrow(/término/i);
    expect(() =>
      validateApproverConfig({
        ...valido,
        businessStart: "18:00",
        businessEnd: "08:00",
      }),
    ).toThrow(/depois do início/i);
  });

  it("recusa dia da semana fora de 0..6", () => {
    expect(() =>
      validateApproverConfig({ ...valido, businessDays: [1, 7] }),
    ).toThrow(/dia da semana/i);
  });

  it("recusa 'horas úteis' sem nenhum dia útil — nunca venceria", () => {
    expect(() =>
      validateApproverConfig({
        ...valido,
        businessDays: [],
        countBusinessHoursOnly: true,
      }),
    ).toThrow(/ao menos um dia/i);

    // Com horas corridas, nenhum dia útil é coerente.
    expect(() =>
      validateApproverConfig({
        ...valido,
        businessDays: [],
        countBusinessHoursOnly: false,
      }),
    ).not.toThrow();
  });
});

describe("businessWindowOf", () => {
  it("entrega exatamente o que o cálculo de prazo consome", () => {
    const cfg: ApproverConfigDTO = {
      space: "myfamily",
      primaryEmail: "a@b.test",
      primaryName: null,
      requireExternalApproval: true,
      secondaryEmail: null,
      secondaryName: null,
      responseDeadlineHours: 48,
      countBusinessHoursOnly: true,
      businessDays: [1, 2, 3],
      businessStart: "09:00",
      businessEnd: "17:00",
      timezone: "America/Sao_Paulo",
    };
    expect(businessWindowOf(cfg)).toEqual({
      businessDays: [1, 2, 3],
      businessStart: "09:00",
      businessEnd: "17:00",
      timezone: "America/Sao_Paulo",
      countBusinessHoursOnly: true,
    });
  });
});
