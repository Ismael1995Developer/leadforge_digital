import { describe, expect, it } from "vitest";
import {
  humanJobError,
  LEGACY_PROVIDER_LABEL,
  OUTCOME_UNKNOWN_CODE,
  POSTIZ_PROVIDER_LABEL,
  resolveJobDisplayStatus,
  resolvePostizStatus,
  usableChannels,
  type PostizStatusInput,
} from "./postiz-ui-status";

function channel(overrides: Record<string, unknown> = {}) {
  return {
    externalIntegrationId: "fb-a",
    network: "FACEBOOK" as const,
    connected: true,
    supported: true,
    ...overrides,
  };
}

/** Cliente pronto: contratado, credencial global, grupo, canal escolhido. */
function ready(overrides: Partial<PostizStatusInput> = {}): PostizStatusInput {
  return {
    provider: "POSTIZ",
    configured: true,
    entitlement: "ACTIVE",
    globalConfigured: true,
    available: true,
    channels: [channel()],
    selections: {
      FACEBOOK: { externalIntegrationId: "fb-a", displayName: "Página A" },
    },
    ...overrides,
  };
}

describe("resolvePostizStatus — estado global x estado do cliente", () => {
  it("sem credencial global: acusa problema de infraestrutura, não do cliente", () => {
    const status = resolvePostizStatus(ready({ globalConfigured: false }));

    expect(status.kind).toBe("PROVIDER_NOT_CONFIGURED");
    expect(status.tone).toBe("error");
    expect(status.canPublish).toBe(false);
    expect(status.description).toMatch(/POSTIZ_API_KEY/);
    // Sem credencial não há o que configurar nem testar.
    expect(status.actions).toEqual([]);
  });

  it("sem entitlement vem ANTES de tudo — a ação é do Comercial, não técnica", () => {
    const status = resolvePostizStatus(
      // Mesmo sem credencial global, a falta de contrato é o que se informa.
      ready({ entitlement: "INACTIVE", globalConfigured: false }),
    );

    expect(status.kind).toBe("NO_ENTITLEMENT");
    expect(status.description).toMatch(/não contratada/i);
    expect(status.canPublish).toBe(false);
    // Ação aparece desabilitada, com motivo — nunca um botão que não funciona.
    expect(status.actions).toHaveLength(1);
    expect(status.actions[0]).toMatchObject({
      kind: "contract-required",
      enabled: false,
    });
    expect(status.actions[0].disabledReason).toBeTruthy();
  });

  it("cliente nunca vinculado: sem grupo, segue no legado", () => {
    const status = resolvePostizStatus(
      ready({ provider: "LEGACY", configured: false }),
    );

    expect(status.kind).toBe("NO_GROUP");
    expect(status.providerLabel).toBe(LEGACY_PROVIDER_LABEL);
    expect(status.canPublish).toBe(false);
    expect(status.actions.map((a) => a.kind)).toContain("link-group");
  });

  it("vinculado mas com flag LEGACY: motor é o legado, e isso não é erro", () => {
    const status = resolvePostizStatus(
      ready({ provider: "LEGACY", configured: true }),
    );

    expect(status.kind).toBe("LEGACY");
    expect(status.tone).toBe("neutral");
    expect(status.providerLabel).toBe(LEGACY_PROVIDER_LABEL);
  });

  it("Postiz fora do ar: mostra a mensagem do provider e oferece testar conexão", () => {
    const status = resolvePostizStatus(
      ready({
        available: false,
        channels: [],
        error: { status: "AUTH", message: "A credencial Postiz foi recusada." },
      }),
    );

    expect(status.kind).toBe("PROVIDER_UNAVAILABLE");
    expect(status.description).toBe("A credencial Postiz foi recusada.");
    expect(status.actions.map((a) => a.kind)).toEqual(["test-connection"]);
  });

  it("grupo sem nenhuma conta publicável", () => {
    const status = resolvePostizStatus(ready({ channels: [], selections: {} }));

    expect(status.kind).toBe("NO_CHANNELS");
    expect(status.canPublish).toBe(false);
  });

  it("conta desconectada no Postiz não conta como canal utilizável", () => {
    const status = resolvePostizStatus(
      ready({ channels: [channel({ connected: false })], selections: {} }),
    );

    expect(status.kind).toBe("NO_CHANNELS");
  });

  it("múltiplas contas e nenhuma escolhida: exige escolha e diz quantas são", () => {
    const status = resolvePostizStatus(
      ready({
        channels: [channel(), channel({ externalIntegrationId: "fb-b" })],
        selections: {},
      }),
    );

    expect(status.kind).toBe("NEEDS_SELECTION");
    expect(status.description).toMatch(/2 contas/);
    expect(status.canPublish).toBe(false);
    expect(status.actions.map((a) => a.kind)).toContain("configure-channels");
  });

  it("uma única conta também exige confirmação — nada é escolhido sozinho", () => {
    const status = resolvePostizStatus(
      ready({ channels: [channel()], selections: {} }),
    );

    expect(status.kind).toBe("NEEDS_SELECTION");
    expect(status.description).toMatch(/precisa ser confirmada/i);
    expect(status.canPublish).toBe(false);
  });

  it("escolha que aponta para conta que saiu do grupo não conta como pronta", () => {
    const status = resolvePostizStatus(
      ready({
        channels: [channel({ externalIntegrationId: "fb-b" })],
        selections: {
          FACEBOOK: {
            externalIntegrationId: "fb-antiga",
            displayName: "Antiga",
          },
        },
      }),
    );

    expect(status.kind).toBe("NEEDS_SELECTION");
  });

  it("cliente pronto: pode publicar e o motor é o Postiz", () => {
    const status = resolvePostizStatus(ready());

    expect(status.kind).toBe("READY");
    expect(status.tone).toBe("ok");
    expect(status.canPublish).toBe(true);
    expect(status.providerLabel).toBe(POSTIZ_PROVIDER_LABEL);
    expect(status.label).toBe("Pronto para publicar");
    expect(status.description).toMatch(/1 canal/);
  });

  it("dois canais escolhidos são reportados no plural", () => {
    const status = resolvePostizStatus(
      ready({
        channels: [
          channel(),
          channel({ externalIntegrationId: "ig-a", network: "INSTAGRAM" }),
        ],
        selections: {
          FACEBOOK: { externalIntegrationId: "fb-a", displayName: "Página A" },
          INSTAGRAM: { externalIntegrationId: "ig-a", displayName: "@conta" },
        },
      }),
    );

    expect(status.kind).toBe("READY");
    expect(status.description).toMatch(/2 canais/);
  });

  it("nenhum estado vaza segredo na descrição ou nos rótulos", () => {
    const inputs: PostizStatusInput[] = [
      ready(),
      ready({ globalConfigured: false }),
      ready({ entitlement: "INACTIVE" }),
      ready({ provider: "LEGACY", configured: false }),
      ready({ available: false, channels: [] }),
      ready({ selections: {} }),
    ];

    for (const input of inputs) {
      // O NOME da variável de ambiente é informação legítima (é o que o
      // operador precisa configurar) e está em env.example. O que não pode
      // aparecer é valor de credencial, header ou id técnico.
      const rendered = JSON.stringify(resolvePostizStatus(input)).replace(
        /POSTIZ_API_KEY/g,
        "",
      );
      expect(rendered).not.toMatch(
        /apiKey|api_key|authorization|bearer|secret|token|integrationId/i,
      );
    }
  });
});

describe("usableChannels", () => {
  it("mantém só o que é suportado E conectado", () => {
    expect(
      usableChannels([
        channel(),
        channel({ externalIntegrationId: "b", connected: false }),
        channel({ externalIntegrationId: "c", supported: false }),
      ]),
    ).toHaveLength(1);
  });
});

describe("resolveJobDisplayStatus", () => {
  it("resultado incerto NÃO oferece retry nem publicar — só reconciliar", () => {
    const display = resolveJobDisplayStatus({
      status: "FALHA",
      lastErrorCode: OUTCOME_UNKNOWN_CODE,
    });

    expect(display.kind).toBe("RESULTADO_INCERTO");
    expect(display.canReconcile).toBe(true);
    expect(display.canRetry).toBe(false);
    expect(display.canPublishNow).toBe(false);
  });

  it("falha conhecida oferece retry, nunca reconciliação", () => {
    const display = resolveJobDisplayStatus({
      status: "FALHA",
      lastErrorCode: "POSTIZ_RATE_LIMIT",
    });

    expect(display.kind).toBe("FALHA");
    expect(display.canRetry).toBe(true);
    expect(display.canReconcile).toBe(false);
  });

  it("agendado permite publicar agora", () => {
    const display = resolveJobDisplayStatus({ status: "AGENDADO" });

    expect(display.kind).toBe("AGENDADO");
    expect(display.canPublishNow).toBe(true);
  });

  it("publicando e publicado não oferecem ação nenhuma", () => {
    for (const status of ["PROCESSANDO", "PUBLICADO"] as const) {
      const display = resolveJobDisplayStatus({ status });
      expect(display.canPublishNow).toBe(false);
      expect(display.canRetry).toBe(false);
      expect(display.canReconcile).toBe(false);
    }
  });

  it("rótulos são humanos, não o enum do banco", () => {
    expect(resolveJobDisplayStatus({ status: "PROCESSANDO" }).label).toBe(
      "Publicando",
    );
    expect(resolveJobDisplayStatus({ status: "PUBLICADO" }).label).toBe(
      "Publicado",
    );
  });
});

describe("humanJobError", () => {
  it("traduz códigos técnicos para frase de operador", () => {
    expect(humanJobError(OUTCOME_UNKNOWN_CODE, null)).toMatch(
      /não foi possível confirmar/i,
    );
    expect(humanJobError("POSTIZ_RATE_LIMIT", null)).toMatch(/limite/i);
    expect(humanJobError("POSTIZ_AUTH", null)).toMatch(/credencial/i);
    expect(humanJobError("POSTIZ_NETWORK", null)).toMatch(/alcançar/i);
  });

  it("nenhuma tradução expõe id técnico, header ou credencial", () => {
    for (const code of [
      OUTCOME_UNKNOWN_CODE,
      "POSTIZ_AUTH",
      "POSTIZ_FORBIDDEN",
      "POSTIZ_NOT_FOUND",
      "POSTIZ_RATE_LIMIT",
      "POSTIZ_NETWORK",
      "POSTIZ_NOT_CONFIGURED",
      "POSTIZ_RECONCILIADO_NAO_PUBLICADO",
    ]) {
      const message = humanJobError(code, null) ?? "";
      expect(message).not.toMatch(
        /apiKey|authorization|bearer|token|integrationId|http/i,
      );
      expect(message.length).toBeGreaterThan(0);
    }
  });

  it("código desconhecido cai na mensagem do backend, que já vem sanitizada", () => {
    expect(humanJobError("ALGO_NOVO", "Mensagem segura do backend")).toBe(
      "Mensagem segura do backend",
    );
    expect(humanJobError(null, null)).toBeNull();
  });
});
