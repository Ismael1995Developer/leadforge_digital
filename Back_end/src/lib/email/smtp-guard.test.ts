import { afterEach, describe, expect, it } from "vitest";
import {
  LOCAL_EMAIL_SENDING_ENV,
  LocalSendingDisabledError,
  REAL_SMTP_TEST_AUTHORIZATION,
  REAL_SMTP_TEST_ENV,
  SmtpBlockedError,
  assertLocalSendingAllowed,
  assertRealSmtpAllowed,
  isLocalDevRuntime,
  isTestRuntime,
} from "./smtp-guard";
import { takeSmtpGuardAttempts } from "../../../../test/guard-smtp";

afterEach(() => {
  takeSmtpGuardAttempts();
});

describe("isTestRuntime", () => {
  it("reconhece o Vitest mesmo com NODE_ENV trocado para production", () => {
    expect(isTestRuntime({ VITEST: "true", NODE_ENV: "production" })).toBe(
      true,
    );
    expect(isTestRuntime({ VITEST_WORKER_ID: "1" })).toBe(true);
    expect(isTestRuntime({ VITEST_POOL_ID: "1" })).toBe(true);
    expect(isTestRuntime({ NODE_ENV: "test" })).toBe(true);
  });

  it("fora de teste (produção, desenvolvimento) é falso", () => {
    expect(isTestRuntime({ NODE_ENV: "production" })).toBe(false);
    expect(isTestRuntime({ NODE_ENV: "development" })).toBe(false);
    expect(isTestRuntime({})).toBe(false);
  });
});

describe("assertRealSmtpAllowed", () => {
  it("num teste sem autorização, recusa e registra o destino — nunca a credencial", () => {
    const env = {
      VITEST: "true",
      SMTP_HOST: "smtp.provedor-real.com",
      SMTP_PORT: "465",
      SMTP_USER: "admin@provedor-real.com",
      SMTP_PASS: "senha-real-9f3a",
    };

    expect(() => assertRealSmtpAllowed(env)).toThrow(SmtpBlockedError);

    const tentativas = takeSmtpGuardAttempts();
    expect(tentativas).toEqual([
      { layer: "transport", target: "smtp.provedor-real.com:465" },
    ]);
    expect(JSON.stringify(tentativas)).not.toMatch(/admin@|senha-real/);
  });

  it("o erro tem código próprio e diz o que fazer", () => {
    try {
      assertRealSmtpAllowed({ VITEST: "true" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SmtpBlockedError);
      expect((e as SmtpBlockedError).code).toBe("ESMTPBLOCKED");
      expect((e as Error).message).toMatch(
        /Mocke "@backend\/lib\/email\/sender"/,
      );
    }
  });

  it.each(["1", "true", "sim", "AUTORIZO-ENVIO-REAL", ""])(
    "autorização que não é a frase exata (%j) não libera",
    (valor) => {
      expect(() =>
        assertRealSmtpAllowed({ VITEST: "true", [REAL_SMTP_TEST_ENV]: valor }),
      ).toThrow(SmtpBlockedError);
    },
  );

  it("só a frase exata libera o envio real num teste", () => {
    expect(() =>
      assertRealSmtpAllowed({
        VITEST: "true",
        [REAL_SMTP_TEST_ENV]: REAL_SMTP_TEST_AUTHORIZATION,
      }),
    ).not.toThrow();
    expect(takeSmtpGuardAttempts()).toEqual([]);
  });

  it("em produção não interfere", () => {
    expect(() =>
      assertRealSmtpAllowed({ NODE_ENV: "production" }),
    ).not.toThrow();
    expect(takeSmtpGuardAttempts()).toEqual([]);
  });

  it("neste processo, a suíte comum está travada: a autorização foi esvaziada pelo setup", () => {
    expect(process.env[REAL_SMTP_TEST_ENV]).toBe("");
    expect(() => assertRealSmtpAllowed()).toThrow(SmtpBlockedError);
  });
});

describe("isLocalDevRuntime", () => {
  it("teste (Vitest) não é servidor local", () => {
    expect(isLocalDevRuntime({ VITEST: "true" })).toBe(false);
    expect(isLocalDevRuntime({ NODE_ENV: "test" })).toBe(false);
  });

  it("produção (NODE_ENV ou DOCKER) não é servidor local", () => {
    expect(isLocalDevRuntime({ NODE_ENV: "production" })).toBe(false);
    expect(isLocalDevRuntime({ DOCKER: "true" })).toBe(false);
    expect(isLocalDevRuntime({ DOCKER: "true", NODE_ENV: "development" })).toBe(
      false,
    );
  });

  it("nem teste nem produção: é o servidor local", () => {
    expect(isLocalDevRuntime({})).toBe(true);
    expect(isLocalDevRuntime({ NODE_ENV: "development" })).toBe(true);
  });
});

describe("assertLocalSendingAllowed", () => {
  it("no servidor local, sem a variável, recusa — o padrão é desligado", () => {
    expect(() => assertLocalSendingAllowed({})).toThrow(
      LocalSendingDisabledError,
    );
    expect(() =>
      assertLocalSendingAllowed({ NODE_ENV: "development" }),
    ).toThrow(LocalSendingDisabledError);
  });

  it.each(["1", "TRUE", "sim", "yes", ""])(
    "valor que não é a string exata 'true' (%j) não libera",
    (valor) => {
      expect(() =>
        assertLocalSendingAllowed({ [LOCAL_EMAIL_SENDING_ENV]: valor }),
      ).toThrow(LocalSendingDisabledError);
    },
  );

  it("com a variável em 'true', libera", () => {
    expect(() =>
      assertLocalSendingAllowed({ [LOCAL_EMAIL_SENDING_ENV]: "true" }),
    ).not.toThrow();
  });

  it("o erro tem código próprio e diz o que fazer", () => {
    try {
      assertLocalSendingAllowed({});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(LocalSendingDisabledError);
      expect((e as LocalSendingDisabledError).code).toBe("ELOCALSENDDISABLED");
      expect((e as Error).message).toMatch(/LOCAL_EMAIL_SENDING_ENABLED=true/);
    }
  });

  it("em teste, não interfere (a trava de teste já decide sozinha)", () => {
    expect(() => assertLocalSendingAllowed({ VITEST: "true" })).not.toThrow();
  });

  it("em produção, não interfere", () => {
    expect(() =>
      assertLocalSendingAllowed({ NODE_ENV: "production" }),
    ).not.toThrow();
    expect(() => assertLocalSendingAllowed({ DOCKER: "true" })).not.toThrow();
  });
});
