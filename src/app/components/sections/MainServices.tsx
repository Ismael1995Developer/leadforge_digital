"use client";

import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import {
  Globe,
  ShoppingCart,
  Wrench,
  Target,
  Sun,
  Zap,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";

const mainServices = [
  {
    icon: Globe,
    title: "Desenvolvimento Web",
    description:
      "Sites profissionais com WordPress e Next.js, focados em performance e SEO",
    href: "/servicos",
    color: "indigo",
  },
  {
    icon: ShoppingCart,
    title: "E-commerce & Dropshipping",
    description: "Lojas virtuais completas e otimizadas para conversão",
    href: "/loja",
    color: "emerald",
  },
  {
    icon: Wrench,
    title: "Manutenção de Sites",
    description: "Suporte contínuo, atualizações e otimizações",
    href: "/servicos/manutencao-sites",
    color: "blue",
  },
  {
    icon: Target,
    title: "Marketing Digital",
    description: "Gestão de campanhas Google Ads e Meta Ads",
    href: "/servicos",
    color: "amber",
  },
  {
    icon: Sun,
    title: "Energia Solar",
    description:
      "Projetos fotovoltaicos e elétricos com conformidade normativa",
    href: "/servicos/energia-solar",
    color: "sky",
  },
  {
    icon: Zap,
    title: "Consultoria",
    description: "Arquitetura de software e otimização de projetos",
    href: "/servicos/consultoria",
    color: "purple",
  },
];

const colorClasses = {
  indigo: "from-indigo-500 to-blue-500",
  emerald: "from-emerald-500 to-teal-500",
  blue: "from-blue-500 to-cyan-500",
  amber: "from-amber-500 to-orange-500",
  sky: "from-sky-500 to-blue-500",
  purple: "from-purple-500 to-pink-500",
};

export function MainServices() {
  return (
    <Section id="servicos">
      <Container>
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            Serviços Principais
          </h2>
          <p className="text-lg text-zinc-600 dark:text-zinc-400 max-w-2xl mx-auto">
            Soluções completas para transformar suas ideias em realidade
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {mainServices.map((service) => {
            const Icon = service.icon;
            const gradient =
              colorClasses[service.color as keyof typeof colorClasses];
            return (
              <Card
                key={service.title}
                hover
                className="relative overflow-hidden group flex flex-col h-full"
              >
                <CardHeader className="pb-4 flex-shrink-0">
                  <div
                    className={`w-14 h-14 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center mb-4 group-hover:scale-110 transition-transform duration-300`}
                  >
                    <Icon className="h-7 w-7 text-white" />
                  </div>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                    {service.title}
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    {service.description}
                  </p>
                </CardHeader>
                <CardContent className="pt-0 mt-auto">
                  <Button
                    variant="outline"
                    className="w-full cursor-pointer"
                    asChild
                  >
                    <Link href={service.href} className="cursor-pointer">
                      Saber mais
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
