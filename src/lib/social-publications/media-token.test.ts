import { describe, it, expect } from "vitest";
import { signMediaAccess, verifyMediaAccess } from "./media-token";

const BASE = {
  jobId: "job_1",
  mediaId: "media_1",
  secret: "segredo",
  baseUrl: "https://app.example.com",
};

describe("signMediaAccess / verifyMediaAccess", () => {
  it("um token recém-assinado verifica com sucesso", () => {
    const nowSec = 1_700_000_000;
    const signed = signMediaAccess({ ...BASE, nowSec });
    expect(
      verifyMediaAccess({
        jobId: BASE.jobId,
        mediaId: BASE.mediaId,
        secret: BASE.secret,
        token: signed.token,
        exp: signed.exp,
        nowSec,
      }),
    ).toBe(true);
  });

  it("url gerada contém token e exp na querystring", () => {
    const signed = signMediaAccess(BASE);
    expect(signed.url).toContain(
      "/api/public/social-publications/media/job_1/media_1",
    );
    expect(signed.url).toContain(`token=${signed.token}`);
    expect(signed.url).toContain(`exp=${signed.exp}`);
  });

  it("expira após o tempo configurado", () => {
    const nowSec = 1_700_000_000;
    const signed = signMediaAccess({ ...BASE, nowSec, expiresInSec: 60 });
    expect(
      verifyMediaAccess({
        jobId: BASE.jobId,
        mediaId: BASE.mediaId,
        secret: BASE.secret,
        token: signed.token,
        exp: signed.exp,
        nowSec: nowSec + 61,
      }),
    ).toBe(false);
  });

  it("rejeita token de outro mediaId (não pode reusar assinatura entre mídias)", () => {
    const signed = signMediaAccess(BASE);
    expect(
      verifyMediaAccess({
        jobId: BASE.jobId,
        mediaId: "media_2",
        secret: BASE.secret,
        token: signed.token,
        exp: signed.exp,
      }),
    ).toBe(false);
  });

  it("rejeita token assinado com outro segredo", () => {
    const signed = signMediaAccess({ ...BASE, secret: "segredo-errado" });
    expect(
      verifyMediaAccess({
        jobId: BASE.jobId,
        mediaId: BASE.mediaId,
        secret: BASE.secret,
        token: signed.token,
        exp: signed.exp,
      }),
    ).toBe(false);
  });

  it("rejeita exp adulterado (mesmo token, exp maior)", () => {
    const signed = signMediaAccess(BASE);
    expect(
      verifyMediaAccess({
        jobId: BASE.jobId,
        mediaId: BASE.mediaId,
        secret: BASE.secret,
        token: signed.token,
        exp: signed.exp + 10_000,
      }),
    ).toBe(false);
  });
});
