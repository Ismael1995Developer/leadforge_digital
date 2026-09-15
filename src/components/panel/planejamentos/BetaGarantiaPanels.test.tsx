// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  BetaPanel,
  GarantiaPanel,
  HorasComplementaresAlert,
} from "./BetaGarantiaPanels";
import { ProjetoHorasTab } from "./ProjetoHorasTab";
import { makeCard, makeDetail, makeStages } from "./fixtures.test-utils";

afterEach(cleanup);

const OCORRENCIAS = {
  betaBugSeconds: 0,
  improvementSeconds: 0,
  warrantyBugSeconds: 45 * 60,
  warrantyTicketSeconds: 95 * 60,
};

describe("BetaPanel", () => {
  it("reserva aprovada, consumido, restante, bugs e melhorias", () => {
    render(<BetaPanel project={makeCard()} />);
    const painel = screen.getByRole("region", { name: "Beta / Homologação" });
    expect(
      within(painel).getByText("Reserva aprovada").nextSibling,
    ).toHaveTextContent("3h");
    expect(within(painel).getByText("Consumido").nextSibling).toHaveTextContent(
      "1h20",
    );
    expect(within(painel).getByText("Restante").nextSibling).toHaveTextContent(
      "1h40",
    );
    expect(within(painel).getByText("Bugs").nextSibling).toHaveTextContent("2");
    expect(within(painel).getByText("Melhorias").nextSibling).toHaveTextContent(
      "1",
    );
  });

  it("reserva esgotada mostra o excedente em campo próprio", () => {
    render(
      <BetaPanel
        project={makeCard({
          betaReserve: {
            reserveMinutes: 60,
            usedMinutes: 150,
            remainingMinutes: 0,
            overflowMinutes: 90,
            exhausted: true,
          },
        })}
      />,
    );
    expect(screen.getByText("Esgotada")).toBeVisible();
    expect(screen.getByText("Acima da reserva").nextSibling).toHaveTextContent(
      "1h30",
    );
  });
});

describe("HorasComplementaresAlert", () => {
  it("sem necessidade: não renderiza nada", () => {
    const { container } = render(
      <HorasComplementaresAlert
        view={{
          required: false,
          flaggedTicketCount: 0,
          reserveRemainingMinutes: 100,
          additionalEstimateMinutes: 0,
          excessMinutes: 0,
        }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("com necessidade: restante, adicional, excedente — e nenhum botão de aprovação", () => {
    render(
      <HorasComplementaresAlert
        view={{
          required: true,
          flaggedTicketCount: 1,
          reserveRemainingMinutes: 30,
          additionalEstimateMinutes: 120,
          excessMinutes: 90,
        }}
      />,
    );
    const alerta = screen.getByRole("alert");
    expect(
      within(alerta).getByText("Horas complementares necessárias"),
    ).toBeVisible();
    expect(
      within(alerta).getByText("Reserva restante").nextSibling,
    ).toHaveTextContent("30min");
    expect(
      within(alerta).getByText("Estimativa adicional").nextSibling,
    ).toHaveTextContent("2h");
    expect(within(alerta).getByText("Excedente").nextSibling).toHaveTextContent(
      "1h30",
    );
    expect(
      within(alerta).getByText(
        "Solicitação de horas complementares será necessária.",
      ),
    ).toBeVisible();
    expect(within(alerta).queryByRole("button")).toBeNull();
  });
});

describe("GarantiaPanel", () => {
  it("antes do Beta: 'A garantia ainda não iniciou.'", () => {
    render(
      <GarantiaPanel project={makeCard()} occurrenceHours={OCORRENCIAS} />,
    );
    expect(screen.getByText("A garantia ainda não iniciou.")).toBeVisible();
  });

  it("ativa: início, fim, dias restantes, tickets e horas", () => {
    render(
      <GarantiaPanel
        project={makeCard({
          warranty: {
            startAt: "2026-09-15T12:00:00.000Z",
            endAt: "2026-10-15T12:00:00.000Z",
            daysRemaining: 22,
            status: "ACTIVE",
          },
          tickets: {
            ...makeCard().tickets,
            warrantyBugs: 1,
            warrantyImprovements: 1,
          },
        })}
        occurrenceHours={OCORRENCIAS}
      />,
    );
    const painel = screen.getByRole("region", { name: "Garantia" });
    expect(within(painel).getByText("Status").nextSibling).toHaveTextContent(
      "Ativa",
    );
    expect(within(painel).getByText("Restam").nextSibling).toHaveTextContent(
      "22 dias",
    );
    expect(within(painel).getByText("Tickets").nextSibling).toHaveTextContent(
      "2 (1 bugs)",
    );
    expect(within(painel).getByText("Horas").nextSibling).toHaveTextContent(
      "1h 35min",
    );
    expect(within(painel).queryByText("Garantia encerrada.")).toBeNull();
  });

  it("vencida: 'Garantia encerrada.'", () => {
    render(
      <GarantiaPanel
        project={makeCard({
          warranty: {
            startAt: "2026-01-01T12:00:00.000Z",
            endAt: "2026-01-31T12:00:00.000Z",
            daysRemaining: 0,
            status: "EXPIRED",
          },
        })}
        occurrenceHours={OCORRENCIAS}
      />,
    );
    expect(screen.getByText("Garantia encerrada.")).toBeVisible();
    expect(screen.getByText("Status").nextSibling).toHaveTextContent(
      "Encerrada",
    );
  });
});

describe("ProjetoHorasTab", () => {
  it("separa o planejado por etapa das ocorrências de chamados", () => {
    const stages = makeStages("BETA").map((s) =>
      s.code === "DEVELOPMENT"
        ? {
            ...s,
            plannedTaskEstimatedMinutes: 24 * 60,
            plannedTaskTrackedSeconds: 21 * 3600 + 20 * 60,
          }
        : s,
    );
    render(
      <ProjetoHorasTab
        detail={makeDetail({
          stages,
          occurrenceHours: {
            betaBugSeconds: 80 * 60,
            improvementSeconds: 2 * 3600,
            warrantyBugSeconds: 45 * 60,
            warrantyTicketSeconds: 45 * 60,
          },
        })}
      />,
    );

    const planejado = screen.getByRole("table", { name: "Planejado" });
    const linha = (tabela: HTMLElement, nome: string) =>
      within(tabela)
        .getAllByRole("row")
        .find((r) => within(r).queryByText(nome));
    expect(linha(planejado, "Desenvolvimento")).toHaveTextContent(
      "24h21h 20min",
    );
    // Beta: reserva × consumo dela.
    expect(linha(planejado, "Beta / Homologação")).toHaveTextContent(
      "3h1h 20min",
    );

    const ocorrencias = screen.getByRole("table", { name: "Ocorrências" });
    expect(linha(ocorrencias, "Bugs Beta")).toHaveTextContent("1h 20min");
    expect(linha(ocorrencias, "Melhorias")).toHaveTextContent("2h");
    expect(linha(ocorrencias, "Bugs em garantia")).toHaveTextContent("45min");
    // Melhorias não entram no planejado.
    expect(within(planejado).queryByText("Melhorias")).toBeNull();
  });
});
