import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@backend/lib/email/sender", () => ({
  sendEmail: vi.fn(async () => ({ success: true })),
}));
vi.mock("@backend/lib/public-origin", () => ({
  authorizedEmailOrigin: () => "https://exemplo.test",
}));

import { sendEmail } from "@backend/lib/email/sender";
import { sendBroadcastEmail } from "./broadcast-mail";

const send = sendEmail as unknown as ReturnType<typeof vi.fn>;

function db(over: { sub?: unknown; user?: unknown } = {}) {
  return {
    saasSubscription: {
      findFirst: vi.fn(async () =>
        "sub" in over ? over.sub : { holderUserId: "u1" },
      ),
    },
    user: {
      findUnique: vi.fn(async () =>
        "user" in over
          ? over.user
          : { email: "titular@exemplo.test", active: true },
      ),
    },
  } as never;
}

const msg = {
  organizationId: "org1",
  productKey: "erp_juridico",
  title: "Manutenção <b>amanhã</b>",
  body: "Fora do ar das 2h às 3h.",
};

describe("e-mail do comunicado", () => {
  beforeEach(() => {
    send.mockClear();
    send.mockImplementation(async () => ({ success: true }));
  });

  it("vai só ao titular, com o texto escapado", async () => {
    expect(await sendBroadcastEmail(db(), msg)).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const mail = send.mock.calls[0]![0] as {
      to: string;
      html: string;
      text: string;
      senderProfile: string;
    };
    expect(mail.to).toBe("titular@exemplo.test");
    expect(mail.senderProfile).toBe("NO_REPLY");
    expect(mail.html).not.toContain("<b>amanhã</b>");
    expect(mail.html).toContain("&lt;b&gt;");
    expect(mail.text).toContain("https://exemplo.test/conta/plano");
  });

  it("sem assinatura ou titular inativo, não envia", async () => {
    expect(await sendBroadcastEmail(db({ sub: null }), msg)).toBe(false);
    expect(
      await sendBroadcastEmail(
        db({ user: { email: "x@exemplo.test", active: false } }),
        msg,
      ),
    ).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("falha de envio devolve falso e nunca lança", async () => {
    send.mockImplementation(async () => ({ success: false }));
    expect(await sendBroadcastEmail(db(), msg)).toBe(false);
    send.mockImplementation(async () => {
      throw new Error("smtp");
    });
    expect(await sendBroadcastEmail(db(), msg)).toBe(false);
  });
});
