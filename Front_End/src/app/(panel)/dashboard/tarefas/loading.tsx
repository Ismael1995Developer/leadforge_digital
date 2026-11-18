import { PanelPage } from "@frontend/components/panel/PanelPage";
import { PanelSkeleton } from "@frontend/components/panel/shared/PanelSkeleton";

// Aparece na hora ao navegar, enquanto o servidor resolve a página (Feature-045.1).
export default function Loading() {
  return (
    <PanelPage>
      <PanelSkeleton variant="board" label="Carregando quadro de tarefas" />
    </PanelPage>
  );
}
