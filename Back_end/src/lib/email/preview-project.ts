/**
 * Preview seguro dos e-mails internos de projeto (Etapa 13B).
 * Fixture fictícia — sem SMTP, sem PII real.
 */

import {
  projectApprovedEmail,
  projectReviewRequestedEmail,
  projectStageCompletedEmail,
} from "@backend/lib/planejamentos/project-emails";

const FIXTURE = {
  brandName: "LeadForge Digital",
  projectName: "Projeto demonstração",
  panelUrl: "https://example.invalid/dashboard/planejamentos/preview",
} as const;

export function buildProjectReviewRequestedPreview(brandName?: string) {
  return projectReviewRequestedEmail({
    ...FIXTURE,
    brandName: brandName?.trim() || FIXTURE.brandName,
  });
}

export function buildProjectApprovedPreview(brandName?: string) {
  return projectApprovedEmail({
    ...FIXTURE,
    brandName: brandName?.trim() || FIXTURE.brandName,
  });
}

export function buildProjectStageCompletedPreview(brandName?: string) {
  return projectStageCompletedEmail({
    ...FIXTURE,
    brandName: brandName?.trim() || FIXTURE.brandName,
    stageCode: "QA",
  });
}
