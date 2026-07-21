export interface ComplexityDef {
  id: string;
  name: string;
  multiplier: number;
  scoreMax: number | null;
}

export const COMPLEXITY_PROFILES: ComplexityDef[] = [
  { id: "simples", name: "Simples", multiplier: 1.0, scoreMax: 1.4 },
  {
    id: "intermediaria",
    name: "Intermediária",
    multiplier: 1.2,
    scoreMax: 2.2,
  },
  { id: "avancada", name: "Avançada", multiplier: 1.5, scoreMax: 3.0 },
  {
    id: "personalizada",
    name: "Personalizada",
    multiplier: 1.0,
    scoreMax: null,
  },
];

export function getComplexityProfile(
  id: string,
): ComplexityDef | undefined {
  return COMPLEXITY_PROFILES.find((c) => c.id === id);
}
