import { describe, it, expect } from "vitest";
import { resolveTemplateVariables, hasTemplateVariables } from "./resolver";
import type { TemplateVariableContext } from "./registry";

describe("resolveTemplateVariables", () => {
  it("1. variável válida é substituída pelo valor do contexto", () => {
    const ctx: TemplateVariableContext = {
      task: { title: "Configurar ambiente" },
    };
    const result = resolveTemplateVariables("Tarefa: {{task.title}}", ctx);
    expect(result).toEqual({ ok: true, text: "Tarefa: Configurar ambiente" });
  });

  it("2. múltiplas variáveis no mesmo texto são todas resolvidas", () => {
    const ctx: TemplateVariableContext = {
      task: { title: "Kickoff", priority: "HIGH", dueDate: "2026-09-01" },
      space: { name: "LeadForge Digital" },
    };
    const result = resolveTemplateVariables(
      "[{{space.name}}] {{task.title}} — prioridade {{task.priority}}, prazo {{task.dueDate}}",
      ctx,
    );
    expect(result).toEqual({
      ok: true,
      text: "[LeadForge Digital] Kickoff — prioridade Alta, prazo 01/09/2026",
    });
  });

  it("3. variável desconhecida (typo) → erro claro, não aplica", () => {
    const result = resolveTemplateVariables("{{task.titel}}", {
      task: { title: "X" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual([
        expect.objectContaining({
          code: "unknown_variable",
          placeholder: "{{task.titel}}",
        }),
      ]);
      expect(result.errors[0].message).toMatch(/desconhecida/i);
    }
  });

  it("4. categoria válida mas ausente do contexto → erro distinto de campo sem valor", () => {
    // Contexto de um fluxo que só disponibiliza `task` (ex.: checklist) —
    // `client` nem existe como chave, então nunca deveria aparecer resolvido.
    const result = resolveTemplateVariables("{{client.companyName}}", {
      task: { title: "X" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].code).toBe("category_unavailable");
    }
  });

  it("5. campo válido mas sem valor no contexto → erro claro, nunca vira string vazia", () => {
    const result = resolveTemplateVariables("Prazo: {{task.dueDate}}", {
      task: { title: "Sem prazo ainda" }, // dueDate ausente
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0].code).toBe("value_unavailable");
      expect(result.errors[0].message).not.toBe("");
    }
  });

  it("6. template sem nenhuma variável passa igual, byte a byte", () => {
    const text = "Item de checklist normal, sem chaves.";
    const result = resolveTemplateVariables(text, {});
    expect(result).toEqual({ ok: true, text });
    expect(hasTemplateVariables(text)).toBe(false);
  });

  it("7. campos sensíveis nunca são resolvíveis — não estão no registry", () => {
    const ctx: TemplateVariableContext = {
      user: { name: "Ismael", email: "a@b.com" },
    };
    for (const placeholder of [
      "{{process.env.SECRET}}",
      "{{user.password}}",
      "{{token}}",
    ]) {
      const result = resolveTemplateVariables(placeholder, ctx);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors[0].code).toBe("unknown_variable");
    }
  });

  it("8. tentativa de path arbitrário/prototype pollution → sempre variável desconhecida", () => {
    const ctx: TemplateVariableContext = {
      task: { title: "X", description: "Y" },
    };
    for (const placeholder of [
      "{{__proto__.x}}",
      "{{constructor.x}}",
      "{{task.foo.bar}}",
    ]) {
      const result = resolveTemplateVariables(placeholder, ctx);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.errors[0].code).toBe("unknown_variable");
    }
  });

  it("date.today resolve sempre, mesmo com contexto vazio (não depende de dado externo)", () => {
    const result = resolveTemplateVariables("Hoje é {{date.today}}", {});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toMatch(/^Hoje é \d{2}\/\d{2}\/\d{4}$/);
  });

  it("coleta TODOS os erros de uma vez, não só o primeiro", () => {
    const result = resolveTemplateVariables(
      "{{task.titel}} e também {{client.companyName}}",
      { task: { title: "X" } },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(2);
  });

  it('valor vazio de verdade (string "") é uma resolução válida, não um erro', () => {
    const result = resolveTemplateVariables("[{{task.description}}]", {
      task: { title: "X", description: "" },
    });
    expect(result).toEqual({ ok: true, text: "[]" });
  });
});
