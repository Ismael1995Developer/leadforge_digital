/**
 * Envio REAL pelo SMTP configurado — o único teste autorizado a falar com o
 * provedor. Fora da suíte comum; roda só por `npm run test:smtp-real` e só
 * com autorização explícita (ver `vitest.smtp-real.config.ts`).
 *
 * Um e-mail por execução, com o conteúdo neutro de `renderTestEmail`: sem
 * dado de cliente, sem token, sem nada do ambiente.
 */
import { describe, expect, it } from "vitest";
import {
  REAL_SMTP_TEST_AUTHORIZATION,
  REAL_SMTP_TEST_ENV,
} from "@backend/lib/email/smtp-guard";
import { sendEmail } from "@backend/lib/email/sender";
import {
  TEST_EMAIL_SUBJECT,
  renderTestEmail,
} from "@backend/lib/email/test-message";

const autorizado =
  process.env[REAL_SMTP_TEST_ENV] === REAL_SMTP_TEST_AUTHORIZATION;
const destino = process.env.SMTP_REAL_TEST_TO;

if (!autorizado || !destino) {
  console.info(
    `[smtp-real] pulado: exige ${REAL_SMTP_TEST_ENV}=${REAL_SMTP_TEST_AUTHORIZATION} ` +
      "e SMTP_REAL_TEST_TO com uma caixa de teste.",
  );
}

describe.skipIf(!autorizado || !destino)("envio SMTP real (autorizado)", () => {
  it("entrega a mensagem de teste ao destinatário informado", async () => {
    const r = await sendEmail({
      to: destino as string,
      subject: TEST_EMAIL_SUBJECT,
      html: renderTestEmail(new Date()),
    });

    expect(r.success, r.error).toBe(true);
  }, 30_000);
});
