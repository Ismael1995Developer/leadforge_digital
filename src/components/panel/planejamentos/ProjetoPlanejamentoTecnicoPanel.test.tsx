// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: Record<string, unknown>) => (
    <a href={String(href)} {...rest}>
      {children as React.ReactNode}
    </a>
  ),
}));

import { ProjetoPlanejamentoTecnicoPanel } from "./ProjetoLifecyclePanels";
import type { ProjectLifecycleDTO } from "@/lib/planejamentos/planning-lifecycle";
import type { ProjectCardDTO } from "@/lib/planejamentos/workspace";
import {
  buildPlanningEstimate,
  PROJECT_RATE_REQUIRED_MESSAGE,
} from "@/lib/planejamentos/planning-finance";
import { PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE } from "@/lib/planejamentos/planning-approval-rules";

function lifecycle(
  plannedMinutes: number,
  rateCents: number | null,
  clientEmailValid: boolean | null = true,
) {
  const finance = buildPlanningEstimate({
    plannedMinutes,
    projectRate:
      rateCents == null
        ? null
        : { cents: rateCents, source: "PROJECT_DEFAULT" },
    betaActive: true,
    betaDays: 10,
    betaMonitoringFeeCents: 10000,
    warrantyDays: 30,
    extendedWarrantyFeeCents: null,
  });
  return {
    plannedTaskMinutes: plannedMinutes,
    criticalPathSummary: null,
    qaPlan: null,
    betaActive: true,
    betaDays: 10,
    betaMonitoringFeeCents: 10000,
    warrantyDays: 30,
    extendedWarrantyFeeCents: null,
    finance,
    planningApprovalStatus: "DRAFT",
    planningApprovedByClient: false,
    clientEmailValid,
    planningRevision: 1,
    risks: [],
    dependencies: [],
  } as unknown as ProjectLifecycleDTO;
}

const project = {
  id: "p1",
  client: { id: "c1", companyName: "Cliente" },
  startDate: "2026-09-25",
  endDate: "2026-10-02",
  currentStage: { code: "PLANNING" },
} as unknown as ProjectCardDTO;

afterEach(cleanup);

describe("Planejamento técnico — envio exige Hora de Projeto", () => {
  it("horas > 0 sem Hora de Projeto: alerta com link e botão desabilitado", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(24 * 60, null)}
        project={project}
        isAdmin
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      PROJECT_RATE_REQUIRED_MESSAGE,
    );
    expect(screen.getByRole("link", { name: /Precificação/ })).toHaveAttribute(
      "href",
      "/dashboard/configuracoes",
    );
    expect(
      screen.getByRole("button", {
        name: "Enviar planejamento para aprovação",
      }),
    ).toBeDisabled();
  });

  it("com Hora de Projeto: sem alerta e botão habilitado", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(24 * 60, 3000)}
        project={project}
        isAdmin
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Enviar planejamento para aprovação",
      }),
    ).toBeEnabled();
    expect(screen.getByText(/Valor total estimado: R\$\s820,00/)).toBeVisible();
  });

  it("sem horas (só fees): não bloqueia", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(0, null)}
        project={project}
        isAdmin
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Enviar planejamento para aprovação",
      }),
    ).toBeEnabled();
  });
});

describe("Planejamento técnico — envio exige e-mail válido do Client", () => {
  it("Client sem e-mail válido: alerta com link ao cadastro e botão desabilitado", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(24 * 60, 3000, false)}
        project={project}
        isAdmin
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      PLANNING_CLIENT_EMAIL_REQUIRED_MESSAGE,
    );
    expect(
      screen.getByRole("link", { name: /cadastro de Cliente/ }),
    ).toHaveAttribute("href", "/dashboard/clientes/c1");
    expect(
      screen.getByRole("button", {
        name: "Enviar planejamento para aprovação",
      }),
    ).toBeDisabled();
  });

  it("projeto sem Client: liberação interna continua disponível", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(24 * 60, 3000, null)}
        project={{ ...project, client: null }}
        isAdmin
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Enviar planejamento para aprovação",
      }),
    ).toBeEnabled();
  });
});
