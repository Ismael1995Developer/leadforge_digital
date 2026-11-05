import { beforeAll, describe, expect, it } from "vitest";
import { authenticator } from "otplib";
import {
  acceptSecondFactor,
  encryptTotpSecret,
  hashBackupCodes,
} from "./service";

beforeAll(() => {
  process.env.AUTH_SECRET ||= "teste-local-auth-secret";
});

describe("acceptSecondFactor", () => {
  it("aceita o TOTP e mantém os backups", async () => {
    const secret = authenticator.generateSecret();
    const backups = ["hash-intacto"];
    const result = await acceptSecondFactor(
      {
        twoFactorSecret: encryptTotpSecret(secret),
        twoFactorBackupCodes: backups,
      },
      authenticator.generate(secret),
    );
    expect(result).toEqual({ ok: true, backupCodes: backups });
  });

  it("consome um backup e recusa o mesmo código depois", async () => {
    const plain = "ABCD-EFGH";
    const hashed = await hashBackupCodes([plain]);
    const first = await acceptSecondFactor(
      { twoFactorSecret: null, twoFactorBackupCodes: hashed },
      plain,
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.backupCodes).toHaveLength(0);
    const second = await acceptSecondFactor(
      { twoFactorSecret: null, twoFactorBackupCodes: first.backupCodes },
      plain,
    );
    expect(second.ok).toBe(false);
  });

  it("código vazio ou errado não confirma", async () => {
    const hashed = await hashBackupCodes(["WXYZ-2345"]);
    expect(
      await acceptSecondFactor(
        { twoFactorSecret: null, twoFactorBackupCodes: hashed },
        "   ",
      ),
    ).toEqual({ ok: false });
    expect(
      await acceptSecondFactor(
        { twoFactorSecret: null, twoFactorBackupCodes: hashed },
        "NOPE-NOPE",
      ),
    ).toEqual({ ok: false });
  });
});
