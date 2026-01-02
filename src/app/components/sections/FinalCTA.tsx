"use client";

import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Button } from "@/components/ui/Button";
import { MessageCircle, ArrowRight } from "lucide-react";
import Link from "next/link";

export function FinalCTA() {
  return (
    <Section
      id="contato"
      className="bg-gradient-to-br from-indigo-600 via-purple-600 to-indigo-800"
    >
      <Container>
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl sm:text-4xl font-bold text-white mb-4">
            Pronto para tirar seu projeto do papel?
          </h2>
          <p className="text-xl text-zinc-200 mb-8 max-w-2xl mx-auto">
            Vamos conversar sobre como posso ajudar a transformar suas ideias em
            realidade
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Button
              variant="gradient"
              size="lg"
              className="bg-white text-indigo-600 hover:bg-white/90"
              asChild
            >
              <Link href="/servicos#contato">
                <MessageCircle className="mr-2 h-5 w-5" />
                Entrar em contato
                <ArrowRight className="ml-2 h-5 w-5" />
              </Link>
            </Button>
            <Button
              variant="outline"
              size="lg"
              className="border-white text-white hover:bg-white hover:text-indigo-600"
              asChild
            >
              <Link href="/servicos">
                Solicitar orçamento
                <ArrowRight className="ml-2 h-5 w-5" />
              </Link>
            </Button>
          </div>
        </div>
      </Container>
    </Section>
  );
}
