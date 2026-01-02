import { HeaderProdutosDigitais } from "./components/HeaderProdutosDigitais";
import { Footer } from "@/components/layout/Footer";

export default function ProdutosDigitaisLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <HeaderProdutosDigitais />
      <main>{children}</main>
      <Footer />
    </>
  );
}

