import { spawnSync } from "node:child_process";

// Caminho de um script .sh no formato que o `bash` do PATH consegue abrir,
// para os testes que executam scripts reais (gate-fingerprint, guard-gitlinks).
// O bash do PATH nesta máquina pode ser o WSL. Ele não abre `C:/...`
// (sai 127, stdout vazio). `wslpath` devolve `/mnt/<disco>/...`. No Linux
// não há letra de disco e o caminho do teste permanece o do próprio sistema.
export function scriptParaBash(abs: string): string {
  const forward = abs.replace(/\\/g, "/");
  if (!/^[A-Za-z]:\//.test(forward)) return forward;
  const uname = spawnSync("bash", ["-c", "uname -a"], { encoding: "utf8" });
  if (!(uname.stdout || "").toLowerCase().includes("microsoft")) return forward;
  const translated = spawnSync("wsl.exe", ["wslpath", "-u", forward], {
    encoding: "utf8",
  });
  const mnt = translated.status === 0 ? translated.stdout.trim() : "";
  return mnt.startsWith("/mnt/") ? mnt : forward;
}
