/** Feature-079: nenhuma rota do painel responde a quem não é Master. */
import { expect, it, vi } from "vitest";

const guard = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@backend/lib/auth-guard", () => ({ requireMasterAdmin: guard }));
vi.mock("@backend/lib/prisma", () => ({
  prisma: new Proxy(
    {},
    {
      get: (_t, key) => {
        throw new Error(`tocou o banco sem Master: ${String(key)}`);
      },
    },
  ),
}));

import { SaasAgreementsController } from "./saas-agreements.controller";

it("todo handler exige o Master antes de ler ou gravar", async () => {
  guard.mockRejectedValue(new Error("403"));
  const controller = new SaasAgreementsController();
  const proto = SaasAgreementsController.prototype as unknown as Record<
    string,
    (...args: unknown[]) => Promise<unknown>
  >;
  // Só os métodos com rota: o Nest grava o caminho em metadados.
  const handlers = Object.getOwnPropertyNames(proto).filter(
    (name) =>
      name !== "constructor" && Reflect.hasMetadata("path", proto[name]!),
  );
  expect(handlers.length).toBeGreaterThanOrEqual(15);
  const id = "c".repeat(24);
  const file = { buffer: Buffer.from("%PDF-1.7"), originalname: "a.pdf" };
  for (const name of handlers) {
    const second = name.startsWith("enviar") ? file : {};
    const first = ["listar", "criar", "adesoes", "resultados", "exportar"];
    await expect(
      proto[name]!.call(controller, first.includes(name) ? {} : id, second),
      name,
    ).rejects.toThrow("403");
  }
});
