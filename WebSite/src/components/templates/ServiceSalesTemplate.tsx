import { ReactNode } from "react";
import { Container } from "@frontend/components/ui/Container";
import { Section } from "@frontend/components/ui/Section";

export interface ServiceSalesTemplateProps {
  title: string;
  subtitle: string;
  heroBadge?: string;
  overview: ReactNode;
  modalities: ReactNode;
  niches?: ReactNode;
  packages: ReactNode;
  testimonials?: ReactNode;
  faq?: ReactNode;
  finalCta?: ReactNode;
}

export function ServiceSalesTemplate({
  title,
  subtitle,
  heroBadge,
  overview,
  modalities,
  niches,
  packages,
  testimonials,
  faq,
  finalCta,
}: ServiceSalesTemplateProps) {
  return (
    <>
      <Section className="bg-gradient-to-br from-navy-900 via-cyan-900 to-zinc-900 text-white">
        <Container className="py-16 space-y-4">
          {heroBadge && (
            <span className="inline-flex px-3 py-1 rounded-full bg-white/10 text-xs font-semibold uppercase tracking-wide">
              {heroBadge}
            </span>
          )}
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold">
            {title}
          </h1>
          <p className="text-lg sm:text-xl text-navy-100 max-w-3xl">
            {subtitle}
          </p>
        </Container>
      </Section>

      <Section>
        <Container className="space-y-12">
          {overview}
          {modalities}
          {niches}
          {packages}
          {testimonials}
          {faq}
          {finalCta}
        </Container>
      </Section>
    </>
  );
}
