import { Container } from "../../../components/ui/Container";
import { Section } from "../../../components/ui/Section";
import { Card, CardContent, CardHeader } from "../../../components/ui/Card";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { projects } from "../../../content/projects";
import { ExternalLink, Github, Zap } from "lucide-react";
import Image from "next/image";

export function Projects() {
  return (
    <Section id="portfolio" className="pt-32">
      <Container>
        <div className="text-center mb-20">
          <h2 className="text-3xl sm:text-4xl font-bold text-zinc-900 dark:text-white mb-6">
            Meus Projetos
          </h2>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto leading-relaxed">
            Projetos desenvolvidos com foco em performance, acessibilidade e
            experiência do usuário
          </p>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-10">
          {projects.map((project) => (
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
                        Projeto {project.titulo}
                      </span>
                    </div>
                  )}
                </div>
                <h3 className="text-xl font-bold text-zinc-900 dark:text-white mb-2">
                  {project.titulo}
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed flex-grow">
                  {project.resumo}
                </p>
              </CardHeader>
              <CardContent className="pt-0 flex flex-col flex-grow">
                <div className="flex flex-wrap gap-2 mb-4 mt-auto">
                  {project.stack.map((tech) => (
                    <Badge key={tech} variant="secondary">
                      {tech}
                    </Badge>
                  ))}
                </div>
                {project.resultado && (
                  <div className="flex items-center text-sm text-emerald-600 dark:text-emerald-400 mb-4">
                    <Zap className="h-4 w-4 mr-2" />
                    <span>{project.resultado}</span>
                  </div>
                )}
                <div className="flex gap-2 mt-auto">
                  {project.demo && (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={project.demo}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="h-4 w-4 mr-2" />
                        Ver Projeto
                      </a>
                    </Button>
                  )}
                  {project.github && (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={project.github}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Github className="h-4 w-4 mr-2" />
                        GitHub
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
