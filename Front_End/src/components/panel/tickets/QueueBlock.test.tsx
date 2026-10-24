// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueueBlock } from "./QueueBlock";
import type { TicketQueueBlockDTO } from "@backend/lib/tickets/types";

afterEach(() => {
  cleanup();
});

function block(over: Partial<TicketQueueBlockDTO> = {}): TicketQueueBlockDTO {
  return {
    inQueue: true,
    position: 3,
    slaClass: "STANDARD",
    queueEnteredAt: "2026-09-20T12:00:00.000Z",
    slaStartDueAt: "2026-09-24T18:00:00.000Z",
    clockState: "ON_TIME",
    predictedStartAt: "2026-09-23T10:00:00.000Z",
    predictionIncomplete: false,
    blockReason: null,
    ...over,
  };
}

describe("QueueBlock", () => {
  it("na fila: mostra posição, classe e previsão, com o aviso de que pode mudar", () => {
    render(<QueueBlock block={block()} estimatedMinutes={60} />);

    expect(screen.getByText("3º")).toBeVisible();
    expect(screen.getByText("Padrão")).toBeVisible();
    expect(screen.getByText(/23\/09\/2026/)).toBeVisible();
    expect(screen.getByText(/07:00/)).toBeVisible();
    expect(screen.getByText(/pode mudar com novas prioridades/)).toBeVisible();
  });

  it("NO_SLA: o selo nunca inventa um vencimento (a previsão de posição, que é OUTRA data, continua aparecendo)", () => {
    render(
      <QueueBlock
        block={block({
          clockState: "NO_SLA",
          slaStartDueAt: null,
          slaClass: null,
        })}
        estimatedMinutes={60}
      />,
    );

    // O selo em si nunca mostra data nenhuma para NO_SLA.
    expect(screen.getByText("Sem SLA (anterior à fila)")).toBeVisible();
    // A previsão de POSIÇÃO na fila (seção 3.3) é um dado diferente do
    // vencimento do SLA (seção 3.4) — continua aparecendo, sempre com o
    // aviso de que não é garantida.
    expect(screen.getByText(/23\/09\/2026/)).toBeVisible();
    expect(screen.getByText(/pode mudar com novas prioridades/)).toBeVisible();
  });

  it("NO_SLA fora da fila: nenhuma data aparece (nem selo nem previsão)", () => {
    render(
      <QueueBlock
        block={block({
          inQueue: false,
          position: null,
          predictedStartAt: null,
          clockState: "NO_SLA",
          slaStartDueAt: null,
          slaClass: null,
        })}
        estimatedMinutes={60}
      />,
    );

    expect(screen.getByText("Sem SLA (anterior à fila)")).toBeVisible();
    expect(screen.queryByText(/\d{2}\/\d{2}\/\d{4}/)).toBeNull();
  });

  it("fora da fila (BLOCKED): mostra o motivo do bloqueio, sem posição nem previsão", () => {
    render(
      <QueueBlock
        block={block({
          inQueue: false,
          position: null,
          predictedStartAt: null,
          clockState: "BLOCKED",
          blockReason: "Aguardando aprovação do solicitante.",
        })}
        estimatedMinutes={60}
      />,
    );

    expect(
      screen.getByText("Aguardando aprovação do solicitante."),
    ).toBeVisible();
    expect(screen.queryByText(/pode mudar com novas prioridades/)).toBeNull();
  });

  it("já iniciado (MET fora da fila viva): mensagem própria, sem tratar como bloqueado", () => {
    render(
      <QueueBlock
        block={block({
          inQueue: false,
          position: null,
          predictedStartAt: null,
          clockState: "MET",
        })}
        estimatedMinutes={60}
      />,
    );

    expect(screen.getByText("Atendimento já iniciado.")).toBeVisible();
  });

  it("sem estimativa própria: avisa que a previsão de quem vem depois pode ficar otimista", () => {
    render(<QueueBlock block={block()} estimatedMinutes={null} />);

    expect(screen.getByText(/não tem estimativa de tempo/)).toBeVisible();
  });

  it("previsão incompleta sinalizada pela API: alerta sem recalcular na interface", () => {
    render(
      <QueueBlock
        block={block({ predictionIncomplete: true })}
        estimatedMinutes={60}
      />,
    );

    expect(screen.getByText(/usa estimativas incompletas/)).toBeVisible();
  });

  it("na fila além do limite de leitura: não inventa posição nem previsão", () => {
    render(
      <QueueBlock
        block={block({
          position: null,
          predictedStartAt: null,
        })}
        estimatedMinutes={60}
      />,
    );

    expect(screen.getByText("Não disponível nesta leitura")).toBeVisible();
    expect(screen.getByText(/além do limite de 300/)).toBeVisible();
    expect(screen.queryByText("nullº")).toBeNull();
  });

  it("com estimativa: nenhum aviso de dado incompleto", () => {
    render(<QueueBlock block={block()} estimatedMinutes={60} />);

    expect(screen.queryByText(/não tem estimativa de tempo/)).toBeNull();
  });
});
