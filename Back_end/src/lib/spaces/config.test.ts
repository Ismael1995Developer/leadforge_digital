import { readdirSync, readFileSync } from "fs";
import { describe, it, expect } from "vitest";
import { getSpace, projectsLabel } from "./config";

/**
 * Solar (showMeetings: true) recebe reuniões canceláveis como qualquer outro
 * Space (cancelMeeting é genérico — ver lib/reunioes/repository.ts) e sua
 * Task-âncora pode virar CANCELLED, um status fora do pipeline SOLAR_* deste
 * board. `inactiveStatuses` precisa reconhecer isso pra ela não continuar
 * contando como "ativa" em relatórios/dashboards — sem misturar com
 * `doneStatuses` (inativa ≠ concluída; a engenharia solar só considera
 * concluído o que passou pelo pipeline até SOLAR_DONE).
 */
describe("SPACES.solar — inactiveStatuses reconhece CANCELLED (Task-âncora de reunião cancelada)", () => {
  it("CANCELLED é considerado inativo", () => {
    expect(getSpace("solar").board.inactiveStatuses).toContain("CANCELLED");
  });

  it("SOLAR_DONE continua concluído (doneStatuses inalterado)", () => {
    expect(getSpace("solar").board.doneStatuses).toEqual(["SOLAR_DONE"]);
  });

  it("CANCELLED não passa a contar como concluído", () => {
    expect(getSpace("solar").board.doneStatuses).not.toContain("CANCELLED");
  });

  it("colunas do Kanban solar continuam as mesmas 8 (nenhuma coluna nova para CANCELLED)", () => {
    const statuses = getSpace("solar").board.columns.map((c) => c.status);
    expect(statuses).toEqual([
      "SOLAR_LEAD",
      "SOLAR_TECH_VISIT",
      "SOLAR_PROPOSAL",
      "SOLAR_NEGOTIATION",
      "SOLAR_CONTRACT",
      "SOLAR_PROJECT",
      "SOLAR_INSTALL",
      "SOLAR_DONE",
    ]);
    expect(statuses).not.toContain("CANCELLED");
  });
});

/**
 * C2.3 — a área de Projetos é UMA feature da plataforma; o espaço só escolhe
 * o rótulo. Ultratech Sistemas mostra "Desenvolvimento", MyFamily mostra
 * "Projetos", e os dois passam pela mesma rota, models e APIs.
 */
describe("rótulo da área de Projetos por espaço", () => {
  it("MyFamily continua 'Projetos' (default de quem não configura)", () => {
    const space = getSpace("myfamily");
    expect(space.nav.projects).toBeUndefined();
    expect(projectsLabel(space)).toBe("Projetos");
  });

  it("Ultratech Sistemas mostra 'Desenvolvimento' — sem renomear o espaço", () => {
    const space = getSpace("solar");
    expect(space.name).toBe("Ultratech Sistemas");
    expect(projectsLabel(space)).toBe("Desenvolvimento");
  });

  it("é a MESMA feature nos dois: mesma flag, nada de módulo paralelo", () => {
    expect(getSpace("myfamily").showProjectWorkspace).toBe(true);
    expect(getSpace("solar").showProjectWorkspace).toBe(true);
  });

  it("LeadForge Digital tem a área e não a renomeia: cai no rótulo padrão", () => {
    // Marketing ganhou a área quando os Spaces operacionais passaram a dispor
    // dos módulos existentes. Sem `nav.projects`, o rótulo é o default — que
    // é exatamente o que `projectsLabel` garante.
    const space = getSpace("marketing");
    expect(space.showProjectWorkspace).toBe(true);
    expect(space.nav.projects).toBeUndefined();
    expect(projectsLabel(space)).toBe("Projetos");
  });

  it("espaço sem a área não ganha rótulo nenhum (particular, o Space Pessoal)", () => {
    expect(getSpace("particular").showProjectWorkspace).toBeFalsy();
    expect(projectsLabel(getSpace("particular"))).toBe("Projetos");
  });

  it("rótulo é só texto: nenhuma rota ou model paralelo por espaço", () => {
    const schema = readFileSync("Back_end/database/schema.prisma", "utf8");
    // Um "UltratechProject"/"DevelopmentProject" seria o fork que o C2.3
    // proíbe — a área continua em ProjectPlan/ProjectTemplate.
    expect(schema).not.toMatch(/model\s+(Ultratech|Development)\w*/);
    expect(schema).toMatch(/model\s+ProjectPlan\b/);

    const rotas = readdirSync("Front_End/src/app/(panel)/dashboard");
    expect(rotas.filter((d) => /desenvolvimento|development/i.test(d))).toEqual(
      [],
    );
    expect(rotas).toContain("planejamentos");
  });
});
