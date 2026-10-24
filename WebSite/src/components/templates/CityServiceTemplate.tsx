import { ReactNode } from "react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";

export interface CityServiceTemplateProps {
  cityName: string;
  regionLabel: string;
  title: string;
  subtitle: string;
  nichesBlock: ReactNode;
  servicesBlock: ReactNode;
  comboBlock?: ReactNode;
  proofBlock?: ReactNode;
  faqBlock?: ReactNode;
  ctaBlock?: ReactNode;
}

export function CityServiceTemplate({
  cityName,
  regionLabel,
  title,
  subtitle,
  nichesBlock,
  servicesBlock,
  comboBlock,
  proofBlock,
  faqBlock,
  ctaBlock,
}: CityServiceTemplateProps) {
  return (
    <>
      <Section className="bg-gradient-to-br from-navy-900 via-cyan-900 to-zinc-900 text-white">
        <Container className="py-16">
          <p className="text-sm uppercase tracking-wide text-navy-200 mb-2">
            {regionLabel} — {cityName}
          </p>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold mb-4">
            {title}
          </h1>
          <p className="text-lg text-navy-100 max-w-3xl">{subtitle}</p>
        </Container>
      </Section>

      <Section>
        <Container className="space-y-12">
          {nichesBlock}
          {servicesBlock}
          {comboBlock}
          {proofBlock}
          {faqBlock}
          {ctaBlock}
        </Container>
      </Section>
    </>
  );
}
