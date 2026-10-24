import { describe, expect, it } from "vitest";
import { EMAIL_EVENTS } from "@backend/lib/email/events";
import {
  createUserSchema,
  updateUserSchema,
} from "@backend/lib/usuarios/validation";
import {
  USER_EMAIL_NOTIFICATIONS,
  USER_EMAIL_NOTIFICATION_OPTIONS,
  canReceiveEmailNotification,
  emailNotificationBlockReason,
  emailNotificationRecipientWhere,
  isUserEmailNotificationKey,
} from "./email-permissions";

const human = (emailNotifications: string[], active = true) => ({
  active,
  kind: "HUMAN" as const,
  emailNotifications,
});
const ai = (emailNotifications: string[]) => ({
  active: true,
  kind: "AI" as const,
  emailNotifications,
});

describe("catálogo de notificações por e-mail", () => {
  it("toda chave é um evento da Central de e-mail, com rótulo e descrição", () => {
    for (const key of USER_EMAIL_NOTIFICATIONS) {
      expect(EMAIL_EVENTS[key]).toBeDefined();
    }
    expect(USER_EMAIL_NOTIFICATION_OPTIONS.map((o) => o.key)).toEqual([
      ...USER_EMAIL_NOTIFICATIONS,
    ]);
    for (const option of USER_EMAIL_NOTIFICATION_OPTIONS) {
      expect(option.label).toBe(EMAIL_EVENTS[option.key].label);
      expect(option.description.length).toBeGreaterThan(10);
    }
  });

  it("e-mail de chamado não é permissão de usuário: segue a config de Tickets", () => {
    const ticketKeys = Object.keys(EMAIL_EVENTS).filter((k) =>
      k.startsWith("ticket."),
    );
    expect(ticketKeys.length).toBeGreaterThan(0);
    for (const key of ticketKeys) {
      expect(isUserEmailNotificationKey(key)).toBe(false);
    }
  });

  it("redefinição de senha fica de fora: é pedida pelo próprio usuário", () => {
    expect(isUserEmailNotificationKey("auth.password_reset")).toBe(false);
  });
});

describe("canReceiveEmailNotification", () => {
  it("lista vazia = não recebe nada (só recebe quem foi habilitado)", () => {
    for (const key of USER_EMAIL_NOTIFICATIONS) {
      expect(canReceiveEmailNotification(human([]), key)).toBe(false);
    }
  });

  it("recebe só a notificação marcada, não as demais", () => {
    const user = human(["editorial.reminder"]);
    expect(canReceiveEmailNotification(user, "editorial.reminder")).toBe(true);
    expect(canReceiveEmailNotification(user, "activity.missing_task")).toBe(
      false,
    );
  });

  it("usuário de IA nunca recebe, mesmo com todas as chaves gravadas", () => {
    const agent = ai([...USER_EMAIL_NOTIFICATIONS]);
    for (const key of USER_EMAIL_NOTIFICATIONS) {
      expect(canReceiveEmailNotification(agent, key)).toBe(false);
    }
  });

  it("conta desligada não recebe", () => {
    expect(
      canReceiveEmailNotification(
        human(["activity.missing_task"], false),
        "activity.missing_task",
      ),
    ).toBe(false);
  });
});

describe("emailNotificationBlockReason", () => {
  it("explica por que não envia, sem dado pessoal", () => {
    expect(
      emailNotificationBlockReason(human([], false), "editorial.reminder"),
    ).toBe("Usuário inativo");
    expect(
      emailNotificationBlockReason(
        ai(["editorial.reminder"]),
        "editorial.reminder",
      ),
    ).toBe("Usuário de IA não recebe notificação");
    expect(emailNotificationBlockReason(human([]), "editorial.reminder")).toBe(
      "Notificação por e-mail não habilitada para o usuário",
    );
    expect(
      emailNotificationBlockReason(
        human(["editorial.reminder"]),
        "editorial.reminder",
      ),
    ).toBeNull();
  });
});

describe("emailNotificationRecipientWhere", () => {
  it("filtra ativo, humano e com a chave — as três condições juntas", () => {
    expect(emailNotificationRecipientWhere("editorial.reminder")).toEqual({
      active: true,
      kind: "HUMAN",
      emailNotifications: { has: "editorial.reminder" },
    });
  });
});

describe("validação do cadastro de usuário", () => {
  const base = {
    name: "Fulana",
    email: "fulana@example.com",
    role: "colaborador" as const,
    spaces: ["marketing"],
  };

  it("sem informar, a conta nasce sem nenhuma notificação por e-mail", () => {
    const parsed = createUserSchema.parse({ ...base, password: "segredo1" });
    expect(parsed.emailNotifications).toEqual([]);
  });

  it("aceita as chaves do catálogo", () => {
    const parsed = createUserSchema.parse({
      ...base,
      password: "segredo1",
      emailNotifications: ["activity.missing_task", "editorial.reminder"],
    });
    expect(parsed.emailNotifications).toHaveLength(2);
  });

  it("recusa chave fora do catálogo (ex.: e-mail de chamado)", () => {
    for (const schema of [createUserSchema, updateUserSchema]) {
      const result = schema.safeParse({
        ...base,
        password: "segredo1",
        emailNotifications: ["ticket.opened"],
      });
      expect(result.success).toBe(false);
    }
  });

  it("usuário de IA com notificação marcada é recusado", () => {
    const result = createUserSchema.safeParse({
      ...base,
      kind: "AI",
      emailNotifications: ["editorial.reminder"],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toEqual(["emailNotifications"]);
      expect(result.error.issues[0].message).toBe(
        "Usuário de IA não recebe notificação por e-mail.",
      );
    }
  });

  it("usuário de IA sem notificação é aceito", () => {
    expect(createUserSchema.safeParse({ ...base, kind: "AI" }).success).toBe(
      true,
    );
  });

  it("edição: omitir o campo não mexe na permissão; lista vazia limpa", () => {
    expect(updateUserSchema.parse({ name: "Fulana" }).emailNotifications).toBe(
      undefined,
    );
    expect(
      updateUserSchema.parse({ emailNotifications: [] }).emailNotifications,
    ).toEqual([]);
  });
});
