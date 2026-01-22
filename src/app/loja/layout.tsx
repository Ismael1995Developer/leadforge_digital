import { HeaderLoja } from "./components/HeaderLoja";
import { Footer } from "@/components/layout/Footer";
import { CouponPopupManager } from "@/components/shared/CouponPopupManager";

export default function LojaLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <HeaderLoja />
      <main>{children}</main>
      <Footer />
      <CouponPopupManager />
    </>
  );
}
