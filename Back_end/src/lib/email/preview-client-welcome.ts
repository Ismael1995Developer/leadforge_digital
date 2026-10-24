/**
 * Preview seguro de `client.welcome` — fixture fictícia, sem Client/Deal real,
 * sem token, sem PII, sem SMTP.
 */

import {
  welcomeEmail,
  type WelcomeEmailParams,
} from "@backend/lib/clientes/welcome-email";

export function previewClientWelcomeFixture(): WelcomeEmailParams {
  return {
    brandName: "LeadForge Digital",
    spaceLogoUrl: null,
    clientCompanyName: "Cliente Exemplo",
    clientContactName: "Contato Exemplo",
    clientLogoUrl: null,
  };
}

export interface ClientWelcomePreview {
  eventKey: "client.welcome";
  subject: string;
  html: string;
}

export function buildClientWelcomePreview(
  brandName?: string,
): ClientWelcomePreview {
  const fixture = previewClientWelcomeFixture();
  if (brandName) fixture.brandName = brandName;
  const { subject, html } = welcomeEmail(fixture);
  return { eventKey: "client.welcome", subject, html };
}

export function buildClientWelcomeVariableValues(
  params: WelcomeEmailParams,
): Record<string, string> {
  return {
    "client.companyName": params.clientCompanyName ?? "",
    "client.contactName": params.clientContactName ?? "",
    "brand.name": params.brandName,
  };
}
