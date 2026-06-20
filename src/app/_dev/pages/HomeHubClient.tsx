"use client";

import { Container } from "../components/ui/Container";
import { Section } from "../components/ui/Section";
import { Card, CardContent, CardHeader } from "../components/ui/Card";
import { Button } from "../components/ui/Button";
import {
  Code2,
  BookOpen,
  Briefcase,
  ArrowRight,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

const sites = [
  {
    id: "portfolio",
    name: "Portfólio Dev Ismael",
    description:
      "Conheça minha trajetória, projetos e experiência como desenvolvedor Front-end e Analista de Sistemas.",
    href: "/portfolio",
    icon: Code2,
    color: "from-indigo-500 via-purple-500 to-pink-500",
    bgColor: "bg-indigo-50/80 dark:bg-indigo-950/80",
    textColor: "text-indigo-600 dark:text-indigo-400",
    glowColor: "shadow-indigo-500/50",
    badge: "Portfólio",
  },
  {
    id: "servicos-dev",
    name: "Serviços de Desenvolvimento",
    description:
      "Desenvolvimento web, criação de sites, landing pages personalizadas e consultoria técnica.",
    href: "/servicos-dev",
    icon: Briefcase,
    color: "from-orange-500 via-red-500 to-rose-500",
    bgColor: "bg-orange-50/80 dark:bg-orange-950/80",
    textColor: "text-orange-600 dark:text-orange-400",
    glowColor: "shadow-orange-500/50",
    badge: "Serviços",
  },
];

export default function HomeHubClient() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <div className="min-h-screen relative overflow-hidden">
      {/* Background animado com gradientes */}
      <div className="fixed inset-0 -z-10">
        <div className="absolute inset-0 bg-gradient-to-br from-zinc-50 via-white to-zinc-50 dark:from-zinc-900 dark:via-zinc-950 dark:to-zinc-900" />
        {/* Gradientes animados flutuantes */}
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl animate-pulse" />
        <div
          className="absolute top-1/3 right-1/4 w-96 h-96 bg-purple-500/10 rounded-full blur-3xl animate-pulse"
          style={{ animationDelay: "1s" }}
        />
        <div
          className="absolute bottom-1/4 left-1/3 w-96 h-96 bg-orange-500/10 rounded-full blur-3xl animate-pulse"
          style={{ animationDelay: "2s" }}
        />
        {/* Padrão de grid sutil */}
        <div
          className="absolute inset-0 opacity-[0.02] dark:opacity-[0.05]"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23000000' fill-opacity='1'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E")`,
          }}
        />
      </div>

      {/* Hero Section com animação */}
      <Section className="pt-24 pb-16 !bg-transparent relative z-10">
        <Container>
          <div
            className={`text-center mb-20 transition-all duration-1000 ${
              mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-10"
            }`}
          >
            {/* Badge animado */}
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-indigo-500/10 to-purple-500/10 border border-indigo-500/20 dark:border-indigo-400/20 mb-8 backdrop-blur-sm">
              <Sparkles className="h-4 w-4 text-indigo-600 dark:text-indigo-400 animate-pulse" />
              <span className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">
                Hub de Soluções Digitais
              </span>
            </div>

            {/* Título principal */}
            <h1 className="text-5xl sm:text-6xl lg:text-7xl font-bold mb-6 bg-gradient-to-r from-zinc-900 via-zinc-700 to-zinc-900 dark:from-white dark:via-zinc-200 dark:to-white bg-clip-text text-transparent leading-tight">
              Bem-vindo ao{" "}
              <span className="bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 bg-clip-text text-transparent">
                Futuro Digital
              </span>
            </h1>

            <p className="text-xl sm:text-2xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto leading-relaxed mb-8">
              Explore nossas{" "}
              <strong className="text-zinc-900 dark:text-white">
                ideias e projetos
              </strong>
              . Veja o{" "}
              <Link
                href="/portfolio"
                className="font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors underline decoration-2 underline-offset-4"
              >
                Portfolio
              </Link>
              , entenda mais sobre o dev José Ismael Correia e descubra como
              podemos transformar suas ideias em realidade
            </p>

            {/* Stats rápidos */}
            <div className="flex flex-wrap items-center justify-center gap-8 mt-12">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-purple-100 dark:bg-purple-900/50">
                  <TrendingUp className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                </div>
                <div className="text-left">
                  <div className="text-2xl font-bold text-zinc-900 dark:text-white">
                    100%
                  </div>
                  <div className="text-sm text-zinc-600 dark:text-zinc-400">
                    Focado em Resultados
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Sites Grid com animações escalonadas */}
          <div className="grid md:grid-cols-2 gap-6 lg:gap-8 max-w-7xl mx-auto">
            {sites.map((site, index) => {
              const Icon = site.icon;
              return (
                <div
                  key={site.id}
                  className={`transition-all duration-700 ${
                    mounted
                      ? "opacity-100 translate-y-0"
                      : "opacity-0 translate-y-10"
                  }`}
                  style={{
                    transitionDelay: `${index * 100}ms`,
                  }}
                >
                  <Card
                    hover
                    className="group relative overflow-hidden border-0 bg-white/60 dark:bg-zinc-900/60 backdrop-blur-xl shadow-xl hover:shadow-2xl transition-all duration-500 hover:scale-[1.02] h-full cursor-pointer"
                  >
                    {/* Borda gradiente animada */}
                    <div
                      className={`absolute inset-0 bg-gradient-to-r ${site.color} opacity-0 group-hover:opacity-100 transition-opacity duration-500 blur-xl`}
                    />
                    <div className="absolute inset-[1px] bg-white/60 dark:bg-zinc-900/60 backdrop-blur-xl rounded-lg" />

                    {/* Conteúdo do card */}
                    <div className="relative z-10">
                      <CardHeader className="pb-6">
                        {/* Badge */}
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/80 dark:bg-zinc-800/80 backdrop-blur-sm border border-zinc-200 dark:border-zinc-700 mb-6">
                          <span
                            className={`text-xs font-semibold ${site.textColor}`}
                          >
                            {site.badge}
                          </span>
                        </div>

                        {/* Ícone com gradiente */}
                        <div className="relative mb-6">
                          <div
                            className={`inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-gradient-to-br ${site.color} shadow-lg group-hover:scale-110 group-hover:rotate-3 transition-all duration-500`}
                          >
                            <Icon className="h-10 w-10 text-white" />
                          </div>
                          {/* Glow effect */}
                          <div
                            className={`absolute inset-0 rounded-2xl bg-gradient-to-br ${site.color} opacity-0 group-hover:opacity-50 blur-2xl transition-opacity duration-500`}
                          />
                        </div>

                        <h2 className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-white mb-3 group-hover:translate-x-1 transition-transform duration-300">
                          {site.name}
                        </h2>
                        <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed text-base">
                          {site.description}
                        </p>
                      </CardHeader>

                      <CardContent className="pt-0">
                        <Button
                          variant="gradient"
                          size="lg"
                          className="w-full group/btn relative overflow-hidden"
                          asChild
                        >
                          <Link href={site.href}>
                            <span className="relative z-10 flex items-center justify-center">
                              Acessar Site
                              <ArrowRight className="h-5 w-5 ml-2 group-hover/btn:translate-x-2 transition-transform duration-300" />
                            </span>
                            {/* Efeito de brilho no hover */}
                            <span
                              className={`absolute inset-0 bg-gradient-to-r ${site.color} opacity-0 group-hover/btn:opacity-100 transition-opacity duration-500`}
                            />
                          </Link>
                        </Button>
                      </CardContent>
                    </div>
                  </Card>
                </div>
              );
            })}
          </div>

          {/* Footer Info melhorado */}
          <div
            className={`mt-20 text-center transition-all duration-1000 delay-700 ${
              mounted ? "opacity-100" : "opacity-0"
            }`}
          >
            <div className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white/60 dark:bg-zinc-900/60 backdrop-blur-xl border border-zinc-200 dark:border-zinc-800 shadow-lg">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Desenvolvido por{" "}
                <Link
                  href="/portfolio"
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors relative group"
                >
                  <span className="relative z-10">José Ismael Correia</span>
                  <span className="absolute bottom-0 left-0 w-0 h-0.5 bg-indigo-600 dark:bg-indigo-400 group-hover:w-full transition-all duration-300" />
                </Link>
              </p>
            </div>
          </div>
        </Container>
      </Section>
    </div>
  );
}
