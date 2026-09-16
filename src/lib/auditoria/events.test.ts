import { describe, expect, it } from "vitest";
import {
  AUDIT_FIELD_ALLOWLIST,
  AUDIT_TYPE_LABELS,
  AUDIT_TYPES,
  diffFields,
  isAuditModule,
  isAuditType,
} from "./events";

describe("catálogo fechado", () => {
  it("todo tipo tem rótulo em português", () => {
    for (const t of AUDIT_TYPES) {
      expect(AUDIT_TYPE_LABELS[t]).toBeTruthy();
      expect(AUDIT_TYPE_LABELS[t]).not.toBe(t);
    }
  });

  it("tipo e módulo fora do catálogo são recusados na borda", () => {
    expect(isAuditType("LOGIN")).toBe(true);
    expect(isAuditType("CLIQUE_NO_BOTAO")).toBe(false);
    expect(isAuditModule("usuarios")).toBe(true);
    expect(isAuditModule("qualquer")).toBe(false);
  });
});

describe("diffFields — só o que a allowlist permite", () => {
  it("registra campo permitido que mudou, com antes e depois", () => {
    const changes = diffFields(
      "User",
      { name: "Ana", role: "colaborador" },
      { name: "Ana", role: "admin" },
    );
    expect(changes).toEqual([
      { field: "role", from: "colaborador", to: "admin" },
    ]);
  });

  it("campo fora da allowlist nunca entra — nem se mudou", () => {
    const changes = diffFields(
      "User",
      { password: "hash-antigo", twoFactorSecret: "s1", name: "Ana" },
      { password: "hash-novo", twoFactorSecret: "s2", name: "Ana Maria" },
    );
    expect(changes).toEqual([{ field: "name", from: "Ana", to: "Ana Maria" }]);
    const serializado = JSON.stringify(changes);
    expect(serializado).not.toContain("hash");
    expect(serializado).not.toContain("s1");
  });

  it("nenhuma allowlist declara campo sensível", () => {
    const proibido = /senha|password|token|secret|cookie|hash|totp/i;
    for (const [entidade, campos] of Object.entries(AUDIT_FIELD_ALLOWLIST)) {
      for (const campo of campos) {
        expect(
          proibido.test(campo),
          `${entidade}.${campo} não pode ser auditado`,
        ).toBe(false);
      }
    }
  });

  it("entidade desconhecida não gera diff (allowlist ausente = nada)", () => {
    expect(diffFields("Qualquer", { a: 1 }, { a: 2 })).toEqual([]);
  });

  it("sem antes ou sem depois, não inventa diferença", () => {
    expect(diffFields("User", null, { name: "Ana" })).toEqual([]);
    expect(diffFields("User", { name: "Ana" }, null)).toEqual([]);
  });

  it("valor igual não vira mudança, mesmo em tipos diferentes de data", () => {
    const changes = diffFields(
      "Task",
      { dueDate: new Date("2026-01-01T00:00:00.000Z"), status: "TODO" },
      { dueDate: new Date("2026-01-01T00:00:00.000Z"), status: "TODO" },
    );
    expect(changes).toEqual([]);
  });

  it("texto longo é truncado e objeto vira marcador — nunca payload inteiro", () => {
    const longo = "x".repeat(500);
    const [mudanca] = diffFields("Task", { title: "curto" }, { title: longo });
    expect(String(mudanca.to)).toHaveLength(118);
    expect(String(mudanca.to).endsWith("…")).toBe(true);

    const [obj] = diffFields(
      "Task",
      { assigneeId: null },
      { assigneeId: { id: "u1", nome: "Ana" } as unknown as string },
    );
    expect(obj.to).toBe("[objeto]");
  });

  it("lista de espaços é comparada como lista", () => {
    const changes = diffFields(
      "User",
      { spaces: ["marketing"] },
      { spaces: ["marketing", "myfamily"] },
    );
    expect(changes).toEqual([
      { field: "spaces", from: ["marketing"], to: ["marketing", "myfamily"] },
    ]);
  });
});
