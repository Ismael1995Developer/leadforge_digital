import { describe, expect, it } from "vitest";
import {
  projectApprovedEmail,
  projectReviewRequestedEmail,
  projectStageCompletedEmail,
} from "./project-emails";

describe("project-emails CODE_RENDERER", () => {
  it("review_requested contém nome do projeto", () => {
    const r = projectReviewRequestedEmail({
      brandName: "MyFamily",
      projectName: "Portal Cliente",
      panelUrl: "https://example.invalid/p/1",
    });
    expect(r.subject).toContain("Portal Cliente");
    expect(r.html).toContain("Portal Cliente");
    expect(r.html).toContain("revisão");
  });

  it("approved contém nome do projeto", () => {
    const r = projectApprovedEmail({
      brandName: "MyFamily",
      projectName: "App Mobile",
    });
    expect(r.subject).toContain("App Mobile");
    expect(r.html).toContain("aprovado");
  });

  it("stage_completed usa stage.code QA", () => {
    const r = projectStageCompletedEmail({
      brandName: "MyFamily",
      projectName: "Site",
      stageCode: "QA",
    });
    expect(r.subject).toMatch(/QA/);
    expect(r.html).toContain("QA");
  });
});
