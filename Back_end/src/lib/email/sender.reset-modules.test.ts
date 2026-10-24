/**
 * Regressão do incidente de 2026-09-21 (rodada 2B/F6): `vi.resetModules()` +
 * import dinâmico carregou o sender SEM o mock, e o envio foi ao SMTP real com
 * as credenciais do `.env`.
 *
 * Aqui o mock é perdido DE PROPÓSITO, do pior jeito, e cada trava é desligada
 * por vez para provar que a seguinte segura sozinha:
 *
 *   - todas ligadas            → barrado na criação do transporte;
 *   - sem a trava de ambiente  → idem, e o nodemailer nem é chamado;
 *   - sem ambiente e sem a de transporte → barrado no socket, antes do TCP.
 *
 * Os destinos são inalcançáveis por construção (loopback morto, nome
 * `.invalid`, TEST-NET-3 sem rota) e as credenciais são falsas: mesmo que uma
 * trava falhasse, nada chegaria a um provedor.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { takeSmtpGuardAttempts } from "../../../../test/guard-smtp";

// O mock que o teste do incidente tinha: UM `sendEmail` falso.
const falso = vi.hoisted(() => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@backend/lib/email/sender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@backend/lib/email/sender")>();
  return { ...actual, sendEmail: falso.sendEmail };
});

const mensagem = { to: "cliente@empresa.test", subject: "s", html: "<p>h</p>" };

/** Reset de módulos com o mock PERDIDO, pelo índice — o caminho da maioria dos fluxos. */
async function recarregarSemMock() {
  vi.resetModules();
  vi.doUnmock("@backend/lib/email/sender");
  return import("@backend/lib/email");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("leadforge-nodemailer");
  vi.restoreAllMocks();
  falso.sendEmail.mockClear();
});

describe("resetModules que perde o mock do sender", () => {
  it("ponto de partida: com o mock registrado, o envio vai para o falso", async () => {
    const { sendEmail } = await import("@backend/lib/email");

    await sendEmail(mensagem);

    expect(falso.sendEmail).toHaveBeenCalledTimes(1);
    expect(takeSmtpGuardAttempts()).toEqual([]);
  });

  it("todas as travas: o sender real carregado é barrado — nada sai", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { sendEmail } = await recarregarSemMock();

    const r = await sendEmail(mensagem);

    // O mock se perdeu mesmo (é o incidente) …
    expect(falso.sendEmail).not.toHaveBeenCalled();
    // … e o envio real não aconteceu.
    expect(r).toMatchObject({
      success: false,
      error: expect.stringMatching(/bloqueado em teste/),
    });
    expect(takeSmtpGuardAttempts()).toEqual([
      { layer: "transport", target: "127.0.0.1:1" },
    ]);
  });

  it("sem a trava de ambiente (host e credenciais 'reais' de volta): o nodemailer nem é chamado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SMTP_HOST", "smtp.provedor-real.invalid");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "usuario-falso@guard.test");
    vi.stubEnv("SMTP_PASS", "senha-falsa-9f3a");
    const createTransport = vi.fn();
    vi.doMock("leadforge-nodemailer", () => ({ default: { createTransport } }));
    const { sendEmail } = await recarregarSemMock();

    const r = await sendEmail(mensagem);

    expect(r.success).toBe(false);
    expect(createTransport).not.toHaveBeenCalled();
    expect(takeSmtpGuardAttempts()).toEqual([
      { layer: "transport", target: "smtp.provedor-real.invalid:465" },
    ]);
  });

  it("sem ambiente e sem a trava de transporte (processo que não se vê como teste): o socket barra", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("VITEST", "");
    vi.stubEnv("VITEST_WORKER_ID", "");
    vi.stubEnv("VITEST_POOL_ID", "");
    vi.stubEnv("NODE_ENV", "production");
    // IP literal: o nodemailer não consulta DNS. TEST-NET-3: sem rota.
    vi.stubEnv("SMTP_HOST", "203.0.113.10");
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "usuario-falso@guard.test");
    vi.stubEnv("SMTP_PASS", "senha-falsa-9f3a");
    const { sendEmail } = await recarregarSemMock();

    const t0 = Date.now();
    const r = await sendEmail(mensagem);

    expect(r.success).toBe(false);
    // Recusa local e imediata — não o timeout de 8 s de uma conexão de verdade.
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(takeSmtpGuardAttempts()).toEqual([
      { layer: "socket", target: "203.0.113.10:465" },
    ]);
    // E o log do nodemailer real saiu sem a credencial.
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /senha-falsa|usuario-falso/,
    );
  });
});
