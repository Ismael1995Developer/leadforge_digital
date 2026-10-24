import fs from "node:fs";
import path from "node:path";
import { env } from "./env";
import { logger } from "./logger";
import { WaSession } from "./session";
import type { SessionState } from "./types";

/** Registro de sessões (uma por conta/espaço). Cria sob demanda. */
export class SessionManager {
  private sessions = new Map<string, WaSession>();

  isAllowed(id: string): boolean {
    return env.allowedSessions.includes(id);
  }

  get(id: string): WaSession {
    let session = this.sessions.get(id);
    if (!session) {
      session = new WaSession(id, env.sessionsDir);
      this.sessions.set(id, session);
    }
    return session;
  }

  states(): SessionState[] {
    return env.allowedSessions.map((id) => this.get(id).state());
  }

  /**
   * Retoma automaticamente as sessões que já têm credenciais salvas — importante
   * após um restart do container (Watchtower) para não exigir novo QR.
   */
  async resume(): Promise<void> {
    for (const id of env.allowedSessions) {
      const credsPath = path.join(env.sessionsDir, id, "creds.json");
      if (!fs.existsSync(credsPath)) continue;
      logger.info({ session: id }, "retomando sessão persistida");
      try {
        await this.get(id).start();
      } catch (err) {
        logger.error({ session: id, err }, "falha ao retomar sessão");
      }
    }
  }

  /**
   * Solta sockets, timers e listeners de todas as sessões vivas. Chamado no
   * SIGTERM/SIGINT (o Watchtower recria o container a cada deploy) — sem isso um
   * timer de reconexão podia disparar durante o desligamento.
   */
  shutdown(): void {
    for (const session of this.sessions.values()) session.shutdown();
  }
}
