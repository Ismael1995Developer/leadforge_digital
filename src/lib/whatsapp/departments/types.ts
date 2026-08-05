/** Departamento/fila exposto às rotas/UI (client-safe, sem Prisma). */
export interface WaDepartmentDTO {
  id: string;
  space: string;
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  order: number;
  active: boolean;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}
