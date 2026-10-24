import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REAL_SMTP_TEST_ENV } from "@backend/lib/email/smtp-guard";
import {
  BLOCKED_SMTP_PORTS,
  DEAD_SMTP_HOST,
  DEAD_SMTP_PORT,
  SMTP_CREDENTIAL_KEYS,
  assertNoSmtpGuardAttempts,
  installSmtpNetworkGuard,
  isSmtpNetworkGuardInstalled,
  neutralizeSmtp,
  takeSmtpGuardAttempts,
} from "./guard-smtp";

/**
 * Compara sem expor: se a trava falhar, o valor seria a credencial REAL do
 * `.env` — e `toBe("")` a imprimiria na saída do teste.
 */
const vazia = (key: string) => process.env[key] === "";

/** Espera o socket terminar: conecta ou falha. Nunca pendura o teste. */
function desfecho(
  socket: net.Socket,
): Promise<{ connected: boolean; code?: string; ms: number }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    socket.once("connect", () => {
      socket.destroy();
      resolve({ connected: true, ms: Date.now() - t0 });
    });
    socket.once("secureConnect", () => {
      socket.destroy();
      resolve({ connected: true, ms: Date.now() - t0 });
    });
    socket.once("error", (e: NodeJS.ErrnoException) =>
      resolve({ connected: false, code: e.code, ms: Date.now() - t0 }),
    );
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("trava 1 — ambiente", () => {
  it("sobrescreve host e porta e ESVAZIA as credenciais, mesmo vindas do provedor real", () => {
    const env: Record<string, string | undefined> = {
      SMTP_HOST: "smtp.provedor-real.com",
      SMTP_PORT: "587",
      SMTP_SECURE: "false",
      SMTP_USER: "usuario",
      SMTP_PASS: "segredo",
      EMAIL_USER: "usuario-legado",
      EMAIL_PASSWORD: "segredo-legado",
      [REAL_SMTP_TEST_ENV]: "autorizo-envio-real",
    };

    neutralizeSmtp(env);

    expect(env.SMTP_HOST).toBe(DEAD_SMTP_HOST);
    expect(env.SMTP_PORT).toBe(DEAD_SMTP_PORT);
    for (const key of SMTP_CREDENTIAL_KEYS) expect(env[key], key).toBe("");
    // A autorização de envio real não vale na suíte comum.
    expect(env[REAL_SMTP_TEST_ENV]).toBe("");
  });

  it("credencial ausente vira DEFINIDA e vazia — apagada, o `.env` a traria de volta", () => {
    const env: Record<string, string | undefined> = {};

    neutralizeSmtp(env);

    for (const key of [...SMTP_CREDENTIAL_KEYS, REAL_SMTP_TEST_ENV]) {
      expect(Object.prototype.hasOwnProperty.call(env, key), key).toBe(true);
    }
  });

  it("o setup global já aplicou a trava neste processo de teste", () => {
    expect(process.env.SMTP_HOST).toBe(DEAD_SMTP_HOST);
    expect(process.env.SMTP_PORT).toBe(DEAD_SMTP_PORT);
    for (const key of SMTP_CREDENTIAL_KEYS) {
      expect(vazia(key), key).toBe(true);
    }
    expect(vazia(REAL_SMTP_TEST_ENV)).toBe(true);
  });

  it("o `.env` que o Prisma carrega depois NÃO traz host nem credencial de volta", async () => {
    // Prova de que o `.env` é MESMO carregado (senão este teste passaria à
    // toa): chaves dele que ainda não estão no processo têm de aparecer depois
    // do import. Só NOMES são lidos — nenhum valor sai daqui. No CI não há
    // `.env`, e sobra só a checagem da trava.
    const ausentesAntes = existsSync(".env")
      ? readFileSync(".env", "utf8")
          .split(/\r?\n/)
          .map((l) => /^([A-Z0-9_]+)=/.exec(l)?.[1])
          .filter((n): n is string => Boolean(n) && !(n! in process.env))
      : [];

    // O cliente Prisma carrega o `.env` ao ser instanciado; variável já
    // definida vence. É essa ordem que protege — verificada, não presumida.
    const { prisma } = await import("@backend/lib/prisma");
    expect(prisma).toBeDefined();

    if (ausentesAntes.length > 0) {
      expect(ausentesAntes.some((n) => n in process.env)).toBe(true);
    }
    expect(process.env.SMTP_HOST).toBe(DEAD_SMTP_HOST);
    expect(process.env.SMTP_PORT).toBe(DEAD_SMTP_PORT);
    for (const key of SMTP_CREDENTIAL_KEYS) {
      expect(vazia(key), key).toBe(true);
    }
    expect(vazia(REAL_SMTP_TEST_ENV)).toBe(true);
  });
});

describe("trava 3 — socket", () => {
  it("está instalada, e `vi.restoreAllMocks()` não a desfaz", () => {
    expect(isSmtpNetworkGuardInstalled()).toBe(true);
    vi.restoreAllMocks();
    expect(isSmtpNetworkGuardInstalled()).toBe(true);
  });

  it("reinstalar não empilha outra camada", () => {
    const antes = net.Socket.prototype.connect;
    installSmtpNetworkGuard();
    expect(net.Socket.prototype.connect).toBe(antes);
  });

  it.each([...BLOCKED_SMTP_PORTS])(
    "porta %i: barrada antes de sair do processo — sem DNS, sem TCP",
    async (port) => {
      // Nome que não resolve: se a conexão saísse, o erro seria ENOTFOUND
      // (e levaria segundos). ESMTPBLOCKED em milissegundos prova que nem a
      // consulta de DNS aconteceu.
      const r = await desfecho(
        net.connect({ host: "smtp.provedor-real.invalid", port }),
      );

      expect(r).toMatchObject({ connected: false, code: "ESMTPBLOCKED" });
      expect(r.ms).toBeLessThan(500);
      expect(takeSmtpGuardAttempts()).toEqual([
        { layer: "socket", target: `smtp.provedor-real.invalid:${port}` },
      ]);
    },
  );

  it("TLS direto (SMTPS 465, o que o nodemailer usa com secure=true) também é barrado", async () => {
    // TEST-NET-3: faixa de documentação, sem rota. Nada responderia mesmo que
    // a trava falhasse.
    const r = await desfecho(tls.connect({ host: "203.0.113.10", port: 465 }));

    expect(r).toMatchObject({ connected: false, code: "ESMTPBLOCKED" });
    expect(takeSmtpGuardAttempts()).toEqual([
      { layer: "socket", target: "203.0.113.10:465" },
    ]);
  });

  it("as formas `connect(porta, host)` e porta em texto também são reconhecidas", async () => {
    const a = await desfecho(net.connect(587, "203.0.113.10"));
    const b = await desfecho(
      new net.Socket().connect({ host: "203.0.113.10", port: "25" as never }),
    );

    expect(a.code).toBe("ESMTPBLOCKED");
    expect(b.code).toBe("ESMTPBLOCKED");
    expect(takeSmtpGuardAttempts().map((t) => t.target)).toEqual([
      "203.0.113.10:587",
      "203.0.113.10:25",
    ]);
  });

  it("o resto da rede segue intocado: conexão local a outra porta funciona", async () => {
    const server = net.createServer((s) => s.end());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as net.AddressInfo;
    try {
      const r = await desfecho(net.connect({ host: "127.0.0.1", port }));
      expect(r.connected).toBe(true);
      expect(takeSmtpGuardAttempts()).toEqual([]);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe("checagem — quem chega ao limite é reprovado", () => {
  it("com tentativa registrada, reprova dizendo onde foi barrada — e esvazia o registro", async () => {
    await desfecho(net.connect({ host: "203.0.113.10", port: 465 }));

    expect(() => assertNoSmtpGuardAttempts("Este teste")).toThrow(
      /tentou alcançar o SMTP 1x \(socket 203\.0\.113\.10:465\)/,
    );
    expect(takeSmtpGuardAttempts()).toEqual([]);
  });

  it("sem tentativa, passa", () => {
    expect(() => assertNoSmtpGuardAttempts("Este teste")).not.toThrow();
  });
});
