import { FlowPlano } from "@frontend/components/flow/FlowPlano";
import { SaldoIaCliente } from "@frontend/components/flow/SaldoIaCliente";

export default function FlowPlanoPage() {
  return (
    <div className="space-y-6">
      <FlowPlano />
      <SaldoIaCliente productKey="leadforge_flow" />
    </div>
  );
}
