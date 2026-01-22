import { HeaderServicos } from "./components/HeaderServicos";
import { Footer } from "@/components/layout/Footer";
import { CouponPopupManager } from "@/components/shared/CouponPopupManager";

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
      <CouponPopupManager />
    </>
  );
}
