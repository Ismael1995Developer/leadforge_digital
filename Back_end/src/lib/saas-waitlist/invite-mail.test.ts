import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));
vi.mock("@backend/lib/public-origin", () => ({
  authorizedEmailOrigin: () => "https://exemplo.test",
}));

import { sendEmail } from "@backend/lib/email/sender";
import { inviteMailText, sendInviteEmails } from "./invite-mail";

const send = sendEmail as unknown as ReturnType<typeof vi.fn>;

function db(entries: Array<{ id: string; name: string; email: string }>) {
  const sentMarks: string[] = [];
  return {
    sentMarks,
    client: {
      saasWaitlist: {
        findFirst: async () => ({
          slug: "novidade",
          title: "Módulo novo",
          productKey: "erp_juridico",
        }),
      },
      saasWaitlistEntry: {
        count: async () => entries.length + 2,
        findMany: async () => entries,
        updateMany: async ({ where }: { where: { id: string } }) => {
          sentMarks.push(where.id);
          return { count: 1 };
        },
      },
    } as never,
  };
}

describe("e-mail de convite da lista", () => {
  beforeEach(() => {
    send.mockClear();
    send.mockImplementation(async () => ({ success: true }));
  });

  it("o texto traz o primeiro nome e o título da lista", () => {
    const t = inviteMailText({
      name: "Maria da Silva",
      title: "Módulo novo",
      signupUrl: "https://x/cadastro",
      leaveUrl: "https://x/sair",
    });
    expect(t.paragraphs[0]).toBe("Olá, Maria!");
    expect(t.subject).toContain("Módulo novo");
  });

  it("envia a cada convidado pendente, com link de cadastro e de saída, e marca", async () => {
    const d = db([
      { id: "e1", name: "Ana", email: "ana@exemplo.test" },
      { id: "e2", name: "Bia", email: "bia@exemplo.test" },
    ]);
    const r = await sendInviteEmails(d.client, "l1", "b1");
    expect(r).toEqual({ sent: 2, failed: 0, skipped: 2 });
    expect(d.sentMarks).toEqual(["e1", "e2"]);
    const first = send.mock.calls[0]![0] as { to: string; text: string };
    expect(first.to).toBe("ana@exemplo.test");
    expect(first.text).toContain(
      "https://exemplo.test/cadastro?produto=erp_juridico",
    );
    expect(first.text).toContain(
      "https://exemplo.test/lista-espera/novidade/sair",
    );
  });

  it("falha de uma pessoa não derruba as outras e não marca a que falhou", async () => {
    send.mockImplementationOnce(async () => ({ success: false }));
    const d = db([
      { id: "e1", name: "Ana", email: "ana@exemplo.test" },
      { id: "e2", name: "Bia", email: "bia@exemplo.test" },
    ]);
    const r = await sendInviteEmails(d.client, "l1", "b1");
    expect(r.sent).toBe(1);
    expect(r.failed).toBe(1);
    expect(d.sentMarks).toEqual(["e2"]);
  });
});
