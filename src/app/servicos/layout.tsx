import { HeaderServicos } from "./components/HeaderServicos";
import { Footer } from "@/components/layout/Footer";

export default function ServicosLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <HeaderServicos />
      <main>{children}</main>
      <Footer />
    </>
  );
}

