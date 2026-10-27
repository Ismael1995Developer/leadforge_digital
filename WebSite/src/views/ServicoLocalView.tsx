import { ServicoLocalTemplate } from "@website/components/templates/ServicoLocalTemplate";
import type { PaginaServicoLocal } from "@website/content/litoral-norte";

type Props = { pagina: PaginaServicoLocal };

export function ServicoLocalView({ pagina }: Props) {
  return <ServicoLocalTemplate pagina={pagina} />;
}
