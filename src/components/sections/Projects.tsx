import { Container } from "../ui/Container";
import { Section } from "../ui/Section";
import { Card, CardContent, CardHeader } from "../ui/Card";
import { Button } from "../ui/Button";
import { projects } from "../../content/projects";
import { ExternalLink, TrendingUp, ArrowRight, Zap } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

export function Projects() {
  return (
    <Section id="cases" className="pt-32">
      <Container>
        <div className="mb-20 text-center">
          <h2 className="mb-6 text-3xl font-bold text-zinc-900 dark:text-white sm:text-4xl">
            Cases que geram resultado
          </h2>
          <p className="mx-auto max-w-3xl text-xl leading-relaxed text-zinc-600 dark:text-zinc-400">
            Negócios reais que ganharam presença, organização e clientes com
            sites, campanhas e automação.
          </p>
        </div>

        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <Card
              key={project.slug}
              hover
              className="flex h-full flex-col overflow-hidden"
            >
              <CardHeader className="pb-4">
                <div className="relative mb-4 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-navy-600 to-cyan-600">
                  {project.imagem ? (
                    <Image
                      src={project.imagem}
                      alt={project.titulo}
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-white">
                      <Zap className="mb-2 h-12 w-12" />
                      <span className="text-sm font-medium">
                        {project.titulo}
                      </span>
                    </div>
                  )}
                </div>
                <h3 className="mb-2 text-xl font-bold text-zinc-900 dark:text-white">
                  {project.titulo}
                </h3>
                <p className="flex-grow text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {project.resumo}
                </p>
              </CardHeader>
              <CardContent className="flex flex-grow flex-col pt-0">
                {project.resultado && (
                  <div className="mb-4 flex items-center gap-2 rounded-lg bg-cyan-50 p-3 text-sm font-semibold text-cyan-700 dark:bg-cyan-900/20 dark:text-cyan-300">
                    <TrendingUp className="h-4 w-4 flex-shrink-0" />
                    <span>{project.resultado}</span>
                  </div>
                )}
                {project.stack?.length > 0 && (
                  <p className="mb-4 text-xs text-zinc-400 dark:text-zinc-500">
                    {project.stack.slice(0, 4).join(" · ")}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button variant="gradient" size="sm" asChild>
                    <Link href="/#contato">
                      Quero algo parecido
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                  {project.demo && (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={project.demo}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="mr-2 h-4 w-4" />
                        Ver site
                      </a>
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </Container>
    </Section>
  );
}
