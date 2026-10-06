// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from "@testing-library/react";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: Record<string, unknown>) => (
    <a href={String(href)} {...rest}>
      {children as React.ReactNode}
    </a>
  ),
}));

import { ProjetoPlanejamentoTecnicoPanel } from "./ProjetoLifecyclePanels";
import type { ProjectLifecycleDTO } from "@/lib/planejamentos/planning-lifecycle";
import type {
  ProjectCardDTO,
  ProjectTaskRowDTO,
  StageWorkloadDTO,
} from "@/lib/planejamentos/workspace";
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

const STAGES = [
  { id: "st-plan", code: "PLANNING", label: "Planejamento técnico" },
  { id: "st-dev", code: "DEVELOPMENT", label: "Desenvolvimento" },
  { id: "st-qa", code: "QA", label: "Testes internos / QA" },
] as unknown as StageWorkloadDTO[];

function task(
  id: string,
  title: string,
  estimatedMinutes: number | null,
  projectPlanStageId: string | null = "st-dev",
) {
  return {
    id,
    title,
    estimatedMinutes,
    projectPlanStageId,
  } as unknown as ProjectTaskRowDTO;
}

describe("Planejamento técnico — tarefas que compõem as horas estimadas", () => {
  it("lista cada tarefa com etapa e horas; sem estimativa fica destacada e avisada", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(90, 3000)}
        project={project}
        isAdmin
        stages={STAGES}
        tasks={[
          task("t1", "Mapear APIs", 90),
          task("t2", "Integrar consulta", null),
          task("t3", "Roteiro de QA", 0, "st-qa"),
        ]}
        onCreateTask={vi.fn()}
      />,
    );

    const lista = screen.getByText("Tarefas da estimativa").parentElement!;
    expect(
      within(lista).getByRole("link", { name: "Mapear APIs" }),
    ).toHaveAttribute("href", "/dashboard/tarefas?taskId=t1");
    expect(within(lista).getByText("1.5 h")).toBeInTheDocument();
    expect(within(lista).getAllByText("sem estimativa")).toHaveLength(2);
    const roteiro = within(lista)
      .getByRole("link", { name: "Roteiro de QA" })
      .closest("li")!;
    expect(roteiro).toHaveTextContent("Testes internos / QA");
    expect(within(lista).getByRole("status")).toHaveTextContent(
      "2 tarefas sem estimativa não entram nas horas",
    );
  });

  it("'Adicionar tarefa' abre na etapa Desenvolvimento por padrão, ou na escolhida", () => {
    const onCreateTask = vi.fn();
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(0, 3000)}
        project={project}
        isAdmin
        stages={STAGES}
        tasks={[]}
        onCreateTask={onCreateTask}
      />,
    );
    expect(screen.getByText(/Nenhuma tarefa planejada ainda/)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "+ Adicionar tarefa" }));
    expect(onCreateTask).toHaveBeenLastCalledWith("st-dev", "Desenvolvimento");

    fireEvent.change(screen.getByLabelText("Etapa"), {
      target: { value: "st-qa" },
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Adicionar tarefa" }));
    expect(onCreateTask).toHaveBeenLastCalledWith(
      "st-qa",
      "Testes internos / QA",
    );
  });

  it("projeto fora de andamento (sem onCreateTask): lista sem botão de tarefa nova", () => {
    render(
      <ProjetoPlanejamentoTecnicoPanel
        lifecycle={lifecycle(60, 3000)}
        project={project}
        isAdmin
        stages={STAGES}
        tasks={[task("t1", "Mapear APIs", 60)]}
      />,
    );
    expect(screen.getByRole("link", { name: "Mapear APIs" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "+ Adicionar tarefa" }),
    ).toBeNull();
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
