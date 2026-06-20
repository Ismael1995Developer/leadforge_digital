import { ReactNode } from "react";
import { Container } from "../../components/ui/Container";
import { Section } from "../../components/ui/Section";

export interface SeasonalPromoTemplateProps {
  title: string;
  subtitle: string;
  highlight?: ReactNode;
  countdown?: ReactNode;
  offersGrid: ReactNode;
  ctaBlock: ReactNode;
}

export function SeasonalPromoTemplate({
  title,
  subtitle,
  highlight,
  countdown,
  offersGrid,
  ctaBlock,
}: SeasonalPromoTemplateProps) {
  return (
    <>
      <Section className="bg-gradient-to-r from-indigo-700 via-purple-600 to-pink-600 text-white">
        <Container className="py-16 space-y-4">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold">
            {title}
          </h1>
          <p className="text-lg sm:text-xl max-w-2xl">{subtitle}</p>
          {highlight}
          {countdown}
        </Container>
      </Section>

      <Section>
        <Container className="space-y-10">
          {offersGrid}
          {ctaBlock}
        </Container>
      </Section>
    </>
  );
}
