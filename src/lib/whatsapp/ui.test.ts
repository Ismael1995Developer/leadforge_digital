/**
 * Apresentação do estado da sessão no painel. O que estes testes protegem é o
 * bug que prendia a tela: status desconhecido virava "Conectando…" e o erro
 * real do gateway (ex.: 405 antes do QR) nunca chegava ao atendente.
 */

import { describe, expect, it } from "vitest";
import { WhatsAppApiError } from "./client";
import {
  chatDisplayName,
  isLidJid,
  isTransitionalStatus,
  jidToDisplayPhone,
  normalizeStatus,
  senderLabel,
  sessionErrorMessage,
  statusInfo,
} from "./ui";
import type { SessionStatus } from "./types";

describe("normalizeStatus", () => {
  it("aceita o nome antigo `qr` e o novo `qr_ready`", () => {
    expect(normalizeStatus("qr")).toBe("qr_ready");
    expect(normalizeStatus("qr_ready")).toBe("qr_ready");
  });

  it("preserva os demais estados conhecidos", () => {
    const known: SessionStatus[] = [
      "connected",
      "connecting",
      "disconnected",
      "error",
      "resetting",
    ];
    for (const status of known) expect(normalizeStatus(status)).toBe(status);
  });

  it("status desconhecido vira `unknown`, nunca `connecting`", () => {
    expect(normalizeStatus(undefined)).toBe("unknown");
    expect(normalizeStatus("")).toBe("unknown");
    expect(normalizeStatus("status_que_nao_existe")).toBe("unknown");
  });
});

describe("isTransitionalStatus", () => {
  it("só é transitório enquanto há tentativa viva", () => {
    expect(isTransitionalStatus("connecting")).toBe(true);
    expect(isTransitionalStatus("qr")).toBe(true);
    expect(isTransitionalStatus("qr_ready")).toBe(true);
    expect(isTransitionalStatus("resetting")).toBe(true);
  });

  it("erro encerra o spinner (e o polling) em vez de girar para sempre", () => {
    expect(isTransitionalStatus("error")).toBe(false);
    expect(isTransitionalStatus("connected")).toBe(false);
    expect(isTransitionalStatus("disconnected")).toBe(false);
    expect(isTransitionalStatus("unknown")).toBe(false);
  });
});

describe("statusInfo", () => {
  it("mostra erro como erro — não como 'Conectando…'", () => {
    expect(statusInfo("error").label).toBe("Erro na conexão");
    expect(statusInfo("error").dot).toContain("red");
  });

  it("rotula os demais estados", () => {
    expect(statusInfo("connected").label).toBe("Conectado");
    expect(statusInfo("qr").label).toBe("Aguardando QR");
    expect(statusInfo("qr_ready").label).toBe("Aguardando QR");
    expect(statusInfo("resetting").label).toBe("Resetando…");
    expect(statusInfo("disconnected").label).toBe("Desconectado");
    expect(statusInfo("unknown").label).toBe("Indisponível");
  });
});

describe("sessionErrorMessage", () => {
  it("explica o 405 em vez de mostrar um código cru", () => {
    const message = sessionErrorMessage({
      code: "WA_CONNECTION_405",
      message: "recusado",
      retryable: false,
    });

    expect(message).toContain("Não foi possível registrar o dispositivo");
    expect(message).toContain("antes da geração do QR");
    expect(message).not.toContain("405");
  });

  it("tem texto próprio para cada código conhecido", () => {
    const codes = [
      "WA_LOGGED_OUT",
      "WA_FORBIDDEN",
      "WA_MULTIDEVICE_MISMATCH",
      "QR_GENERATION_TIMEOUT",
      "WA_RECONNECT_EXHAUSTED",
      "WA_START_FAILED",
    ] as const;
    const messages = codes.map((code) =>
      sessionErrorMessage({ code, message: "", retryable: true }),
    );

    expect(new Set(messages).size).toBe(codes.length);
    for (const message of messages) expect(message.length).toBeGreaterThan(20);
  });

  it("cai num texto genérico útil quando o código é desconhecido ou ausente", () => {
    expect(sessionErrorMessage(undefined)).toContain("Tente resetar a sessão");
    expect(
      sessionErrorMessage({ code: "ALGO_NOVO", message: "", retryable: true }),
    ).toContain("Tente resetar a sessão");
  });

  it("nunca vaza detalhe interno do gateway na mensagem exibida", () => {
    const message = sessionErrorMessage({
      code: "WA_START_FAILED",
      message: "connect ECONNREFUSED 172.18.0.4:8080 token=abc123",
      retryable: true,
    });

    expect(message).not.toContain("172.18.0.4");
    expect(message).not.toContain("token");
  });
});

describe("erro do gateway chegando ao painel", () => {
  it("converte o erro da API no formato que o card renderiza", () => {
    const err = new WhatsAppApiError(
      "O WhatsApp recusou o registro do dispositivo antes da geração do QR.",
      "WA_CONNECTION_405",
      false,
    );

    const sessionError = err.toSessionError();

    expect(sessionError.code).toBe("WA_CONNECTION_405");
    expect(sessionError.retryable).toBe(false);
    expect(sessionErrorMessage(sessionError)).toContain(
      "Não foi possível registrar o dispositivo",
    );
  });

  it("assume retentável quando o gateway não manda código", () => {
    const sessionError = new WhatsAppApiError("Erro 409").toSessionError();

    expect(sessionError.code).toBe("WA_START_FAILED");
    expect(sessionError.retryable).toBe(true);
  });
});

describe("senderLabel", () => {
  it("mensagem de atendente humano usa o nome gravado", () => {
    expect(senderLabel({ senderType: "agent", senderName: "Ismael" })).toBe(
      "Ismael",
    );
  });

  it("atendente sem nome gravado (dado antigo/incompleto) não mostra rótulo", () => {
    expect(
      senderLabel({ senderType: "agent", senderName: undefined }),
    ).toBeNull();
  });

  it("cada automação tem um rótulo fixo, independente de senderName", () => {
    expect(
      senderLabel({ senderType: "auto_reply", senderName: undefined }),
    ).toBe("Resposta automática");
    expect(
      senderLabel({ senderType: "away_message", senderName: undefined }),
    ).toBe("Mensagem de ausência");
    expect(senderLabel({ senderType: "flow", senderName: undefined })).toBe(
      "Fluxo automático",
    );
    expect(senderLabel({ senderType: "ai", senderName: undefined })).toBe(
      "Assistente IA",
    );
  });

  it("mensagem antiga sem senderType não mostra rótulo (fallback, não erro)", () => {
    expect(
      senderLabel({ senderType: undefined, senderName: undefined }),
    ).toBeNull();
  });
});

describe("telefone e nome exibidos", () => {
  it("celular BR antigo (sem o 9) e novo ficam legíveis", () => {
    expect(jidToDisplayPhone("555492143922@s.whatsapp.net")).toBe(
      "+55 (54) 9214-3922",
    );
    expect(jidToDisplayPhone("5554992143922@s.whatsapp.net")).toBe(
      "+55 (54) 99214-3922",
    );
  });

  it("número de fora do Brasil mostra só o + e os dígitos", () => {
    expect(jidToDisplayPhone("14155550123@s.whatsapp.net")).toBe(
      "+14155550123",
    );
  });

  it("grupo e @lid não são telefone", () => {
    expect(jidToDisplayPhone("120363000000000000@g.us")).toBe("");
    expect(jidToDisplayPhone("215238477647958@lid")).toBe("");
    expect(isLidJid("215238477647958@lid")).toBe(true);
    expect(isLidJid("555492143922@s.whatsapp.net")).toBe(false);
  });

  it("nome salvo vence; sem nome, telefone formatado; @lid nunca vira número", () => {
    expect(chatDisplayName("555492143922@s.whatsapp.net", "Karine")).toBe(
      "Karine",
    );
    expect(chatDisplayName("555492143922@s.whatsapp.net", "")).toBe(
      "+55 (54) 9214-3922",
    );
    // Conversa criada antes dos metadados chega com o próprio jid como nome.
    expect(
      chatDisplayName(
        "555492143922@s.whatsapp.net",
        "555492143922@s.whatsapp.net",
      ),
    ).toBe("+55 (54) 9214-3922");
    expect(chatDisplayName("215238477647958@lid", null)).toBe(
      "Contato do WhatsApp",
    );
  });
});
