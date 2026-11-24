// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { buildRenewalTerms } from "@backend/lib/saas-billing/renewal-terms";
import { RenewalTermsBox } from "./RenewalTermsBox";

afterEach(cleanup);

describe("RenewalTermsBox", () => {
  it("mostra datas, renovação, cancelamento, reembolso e atraso vindos do servidor", () => {
    const terms = buildRenewalTerms(
      "monthly",
      new Date("2026-12-10T12:00:00Z"),
    );
    render(<RenewalTermsBox terms={terms} />);
    expect(
      screen.getByRole("heading", { name: "Como funciona a renovação" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/10 de dezembro de 2026/)).toBeInTheDocument();
    expect(screen.getByText(/10 de janeiro de 2027/)).toBeInTheDocument();
    expect(screen.getByText(/3 de janeiro de 2027/)).toBeInTheDocument();
    expect(screen.getByText(terms.cancel)).toBeInTheDocument();
    expect(screen.getByText(terms.refund.text)).toBeInTheDocument();
    expect(screen.getByText(terms.nonPayment.text)).toBeInTheDocument();
  });

  it("plano anual diz 'um ano' e não promete reembolso proporcional", () => {
    const terms = buildRenewalTerms("yearly", new Date("2026-12-10T12:00:00Z"));
    render(<RenewalTermsBox terms={terms} />);
    expect(screen.getByText(/um ano/)).toBeInTheDocument();
    expect(screen.getByText(/nem no plano anual/)).toBeInTheDocument();
  });
});
