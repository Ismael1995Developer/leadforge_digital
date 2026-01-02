"use client";

import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import {
  Code2,
  Settings,
  ShoppingCart,
  FileText,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";

const options = [
  {
    icon: Code2,
    title: "Profissional / Portfólio",
    description: "Conheça minha trajetória, projetos e experiência",
    href: "/personal",
    gradient: "from-blue-500 to-cyan-500",
  },
  {
    icon: Settings,
    title: "Serviços para Empresas",
    description: "Desenvolvimento web, manutenção e soluções técnicas",
    href: "/servicos",
    gradient: "from-indigo-500 to-purple-500",
  },
  {
    icon: ShoppingCart,
    title: "Loja / E-commerce",
    description: "Produtos físicos, dropshipping e lojas online",
    href: "/loja",
    gradient: "from-emerald-500 to-teal-500",
  },
  {
    icon: FileText,
    title: "Produtos Digitais",
    description: "Cursos, e-books, templates e materiais digitais",
    href: "/produtos-digitais",
    gradient: "from-purple-500 to-pink-500",
  },
];

export function WhatAreYouLookingFor() {
  return (
    <Section id="explorar" background="muted">
      <Container>
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            O que você procura?
          </h2>
          <p className="text-lg text-zinc-600 dark:text-zinc-400 max-w-2xl mx-auto">
            Escolha o caminho ideal para suas necessidades
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
          {options.map((option) => {
            const Icon = option.icon;
            return (
              <Link
                key={option.href}
                href={option.href}
                className="block cursor-pointer"
              >
                <Card
                  hover
                  className="relative overflow-hidden group transition-all duration-300 h-full"
                >
                  <div
                    className={`absolute inset-0 bg-gradient-to-br ${option.gradient} opacity-0 group-hover:opacity-5 transition-opacity duration-300`}
                  />
                  <CardContent className="p-6 text-center flex flex-col items-center h-full">
                    <div
                      className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${option.gradient} flex items-center justify-center mb-4 group-hover:scale-110 transition-transform duration-300`}
                    >
                      <Icon className="h-8 w-8 text-white" />
                    </div>
                    <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                      {option.title}
                    </h3>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6 flex-grow">
                      {option.description}
                    </p>
                    <Button
                      variant="outline"
                      className="w-full group-hover:bg-zinc-900 group-hover:text-white dark:group-hover:bg-white dark:group-hover:text-zinc-900 transition-colors cursor-pointer pointer-events-none"
                    >
                      Explorar
                      <ArrowRight className="ml-2 h-4 w-4 group-hover:translate-x-1 transition-transform" />
                    </Button>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      </Container>
    </Section>
  );
}
