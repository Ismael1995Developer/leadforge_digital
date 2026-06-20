import { ReactNode } from "react";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";
import { Button } from "../../components/ui/Button";

export interface ProductLandingTemplateProps {
  title: string;
  subtitle: string;
  problem: ReactNode;
  solution: ReactNode;
  includes: ReactNode;
  benefits: ReactNode;
  proof?: ReactNode;
  priceBlock: ReactNode;
  faq?: ReactNode;
  primaryCtaLabel: string;
  onPrimaryCta?: () => void;
}

export function ProductLandingTemplate({
  title,
  subtitle,
  problem,
  solution,
  includes,
  benefits,
  proof,
  priceBlock,
  faq,
  primaryCtaLabel,
  onPrimaryCta,
}: ProductLandingTemplateProps) {
  return (
    <>
      <Section className="bg-gradient-to-br from-indigo-900 via-purple-900 to-zinc-900 text-white">
        <Container className="py-20">
          <div className="max-w-3xl">
            <h1 className="text-4xl sm:text-5xl font-bold mb-4">{title}</h1>
            <p className="text-lg sm:text-xl text-indigo-100 mb-8">
              {subtitle}
            </p>
            <Button size="lg" variant="gradient" onClick={onPrimaryCta}>
              {primaryCtaLabel}
            </Button>
          </div>
        </Container>
      </Section>

      <Section>
        <Container className="grid gap-10 lg:grid-cols-2">
          <div className="space-y-6">
            {problem}
            {solution}
            {benefits}
          </div>
          <div className="space-y-6">
            {includes}
            {priceBlock}
            {proof}
          </div>
        </Container>
      </Section>

      {faq && (
        <Section>
          <Container>{faq}</Container>
        </Section>
      )}
    </>
  );
}
