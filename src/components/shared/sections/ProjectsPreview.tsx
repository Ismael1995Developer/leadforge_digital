"use client";

import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { projects } from "@/content/projects";
import { ExternalLink, Github, ArrowRight, Zap } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

export function ProjectsPreview() {
  // Mostrar apenas os primeiros 6 projetos
  const previewProjects = projects.slice(0, 6);

  return (
    <Section background="muted">
      <Container>
        <div className="text-center mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-4">
            Projetos e Resultados
          </h2>
          <p className="text-lg text-zinc-600 dark:text-zinc-400 max-w-2xl mx-auto">
            Alguns dos projetos que desenvolvi com foco em performance e
            resultados
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 mb-8">
          {previewProjects.map((project) => (
            <Card
              key={project.slug}
              hover
              className="overflow-hidden flex flex-col h-full"
            >
              <CardHeader className="pb-4">
                <div className="aspect-video bg-gradient-to-br from-indigo-500 to-purple-600 rounded-lg mb-4 flex items-center justify-center relative overflow-hidden">
                  {project.imagem ? (
                    <Image
                      src={project.imagem}
                      alt={project.titulo}
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-white">
                      <Zap className="h-12 w-12 mb-2" />
                      <span className="text-sm font-medium">
                        {project.titulo}
                      </span>
                    </div>
                  )}
                </div>
                <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                  {project.titulo}
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {project.resumo}
                </p>
              </CardHeader>

              <CardContent className="pt-0 flex flex-col flex-grow">
                <div className="flex flex-wrap gap-2 mb-4">
                  {project.stack.slice(0, 3).map((tech, index) => (
                    <span
                      key={index}
                      className="px-2 py-1 text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 rounded"
                    >
                      {tech}
                    </span>
                  ))}
                  {project.stack.length > 3 && (
                    <span className="px-2 py-1 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      +{project.stack.length - 3}
                    </span>
                  )}
                </div>

                <div className="mt-auto flex gap-2">
                  {project.demo && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      asChild
                    >
                      <a
                        href={project.demo}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="h-4 w-4 mr-2" />
                        Ver projeto
                      </a>
                    </Button>
                  )}
                  {project.github && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      asChild
                    >
                      <a
                        href={project.github}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Github className="h-4 w-4 mr-2" />
                        Código
                      </a>
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="text-center">
          <Button variant="gradient" size="lg" asChild>
            <Link href="/portfolio">
              Ver todos os projetos
              <ArrowRight className="ml-2 h-5 w-5" />
            </Link>
          </Button>
        </div>
      </Container>
    </Section>
  );
}
