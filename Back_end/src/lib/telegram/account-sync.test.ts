import { afterEach, describe, expect, it } from "vitest";
import {
  ServiceUnavailableError,
  UnauthorizedError,
} from "@backend/lib/api-errors";
import {
  planTelegramAccountSync,
  requireTelegramAccountSyncSecret,
} from "./account-sync";

const KEY = "TG_SYNC_WEBHOOK_SECRET";
const previous = process.env[KEY];

afterEach(() => {
  if (previous === undefined) delete process.env[KEY];
  else process.env[KEY] = previous;
});

describe("requireTelegramAccountSyncSecret", () => {
  it("fica desligado sem segredo e recusa o header errado", () => {
    delete process.env[KEY];
    expect(() => requireTelegramAccountSyncSecret("qualquer")).toThrow(
      ServiceUnavailableError,
    );
    process.env[KEY] = "segredo-de-teste";
    expect(() => requireTelegramAccountSyncSecret("outro")).toThrow(
      UnauthorizedError,
    );
    expect(() =>
      requireTelegramAccountSyncSecret("segredo-de-teste"),
    ).not.toThrow();
  });

  it("não confirma lote inválido e esquece texto vazio sem gravar", () => {
    expect(
      planTelegramAccountSync({ accountId: "nao-e-espaco" }),
    ).toMatchObject({
      rejected: true,
      ackedIds: [],
    });
    const planned = planTelegramAccountSync({
      tenantId: "leadforge",
      accountId: "marketing",
      messages: [
        {
          id: "7",
          peerId: "99",
          out: false,
          sentAt: 1_700_000_000,
          text: "   ",
        },
        {
          id: "8",
          peerId: "99",
          out: false,
          sentAt: 1_700_000_001,
          text: "oi",
        },
      ],
    });
    expect(planned.rejected).toBe(false);
    expect(planned.ackedIds).toEqual(["99:7"]);
    expect(planned.items).toHaveLength(1);
  });
});
