import { Container } from "@/components/ui/Container";
import { Section } from "@/components/ui/Section";
import { Card, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import {
  GraduationCap,
  Code,
  Wrench,
  Zap,
  Building2,
  Briefcase,
  BookOpen,
} from "lucide-react";

const skills = [
  "JavaScript",
  "TypeScript",
  "React",
  "Next.js",
  "Node.js",
  "HTML5",
  "CSS3",
  "MongoDB",
  "Git",
  "GitHub",
  "Postman",
  "Linux",
  "Prettier",
  "ESLint",
  "Testing Library",
  "Vitest",
];

const formations = [
  {
    icon: Code,
    title: "Engenharia de Software",
    institution: "Faculdade da Serra Gaúcha",
    location: "Caxias do Sul",
    status: "Em andamento",
    semester: "3° semestre",
    type: "Ensino Superior",
  },
  {
    icon: Zap,
    title: "Engenharia Elétrica",
    institution: "Faculdade da Serra Gaúcha",
    location: "Caxias do Sul",
    status: "Em andamento",
    semester: "2° semestre",
    type: "Ensino Superior",
  },
  {
    icon: GraduationCap,
    title: "Análise e Desenvolvimento de Sistemas",
    institution: "UniFtec",
    location: "Caxias do Sul",
    status: "Concluído",
    year: "2023",
    type: "Ensino Superior",
  },
  {
    icon: Wrench,
    title: "Eletrotécnico",
    institution: "UniFtec",
    location: "Caxias do Sul",
    status: "Concluído",
    year: "2020",
    type: "Curso Técnico",
  },
];

export function About() {
  return (
    <Section
      background="default"
      className="py-16 !bg-transparent dark:!bg-transparent"
    >
      <Container>
        <div className="text-center mb-12">
          <h1 className="text-4xl sm:text-5xl font-bold text-zinc-900 dark:text-white mb-4">
            Sobre Mim
          </h1>
          <p className="text-xl text-zinc-600 dark:text-zinc-400 max-w-3xl mx-auto">
            Desenvolvedor Front-end e Analista de Sistemas com formação sólida e
            experiência em projetos reais
          </p>
        </div>

        {/* Formações */}
        <div className="mb-16">
          <h2 className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-white mb-8 text-center">
            Formação Acadêmica
          </h2>
          <div className="grid md:grid-cols-2 gap-6">
            {formations.map((formation, index) => {
              const Icon = formation.icon;
              return (
                <Card key={index} hover>
                  <CardContent className="p-6">
                    <div className="flex items-start space-x-4">
                      <div className="p-3 bg-indigo-100 dark:bg-indigo-900 rounded-lg">
                        <Icon className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
                      </div>
                      <div className="flex-1">
                        <h3 className="text-lg font-bold text-zinc-900 dark:text-white mb-1">
                          {formation.title}
                        </h3>
                        <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-2">
                          {formation.institution} • {formation.location}
                        </p>
                        <div className="flex items-center space-x-2">
                          <Badge
                            variant={
                              formation.status === "Concluído"
                                ? "default"
                                : "secondary"
                            }
                          >
                            {formation.status}
                          </Badge>
                          {formation.status === "Concluído" &&
                            formation.year && (
                              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                                {formation.year}
                              </span>
                            )}
                          {formation.status === "Em andamento" &&
                            formation.semester && (
                              <span className="text-sm text-zinc-500 dark:text-zinc-400">
                                {formation.semester}
                              </span>
                            )}
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Habilidades */}
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-white mb-8 text-center">
            Habilidades Técnicas
          </h2>
          <div className="flex flex-wrap gap-3 justify-center">
            {skills.map((skill) => (
              <Badge
                key={skill}
                variant="secondary"
                className="text-sm py-2 px-4"
              >
                {skill}
              </Badge>
            ))}
          </div>
        </div>
      </Container>
    </Section>
  );
}
