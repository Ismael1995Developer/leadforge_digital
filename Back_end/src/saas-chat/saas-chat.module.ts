/** Módulo NestJS do atendimento do chat SaaS (Feature-021.7). */

import { Module } from "@nestjs/common";
import { SaasChatController } from "./saas-chat.controller";

@Module({ controllers: [SaasChatController] })
export class SaasChatModule {}
