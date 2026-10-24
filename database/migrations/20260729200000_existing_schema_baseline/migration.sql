-- CreateEnum
CREATE TYPE "AccessStatus" AS ENUM ('PENDING', 'REQUESTED', 'RECEIVED', 'ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "AdPlatform" AS ENUM ('FACEBOOK', 'GOOGLE');

-- CreateEnum
CREATE TYPE "ApprovalType" AS ENUM ('NONE', 'INTERNAL', 'CLIENT');

-- CreateEnum
CREATE TYPE "BillingType" AS ENUM ('PROJECT', 'SETUP', 'MONTHLY', 'YEARLY', 'HOURLY', 'UNIT', 'PACKAGE', 'HYBRID', 'CUSTOM', 'PERCENTAGE', 'FIXED_PERCENTAGE', 'SETUP_MONTHLY', 'SETUP_MONTHLY_PERCENTAGE', 'QUOTE');

-- CreateEnum
CREATE TYPE "CampaignLifecycle" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ClientPersonType" AS ENUM ('PF', 'PJ');

-- CreateEnum
CREATE TYPE "ClientStatus" AS ENUM ('LEAD', 'NEGOTIATION', 'ACTIVE', 'PAUSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ComboDiscountType" AS ENUM ('NONE', 'PERCENT', 'FIXED');

-- CreateEnum
CREATE TYPE "ComboStatus" AS ENUM ('ACTIVE', 'ANALYSIS', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ComponentKind" AS ENUM ('HOURS', 'UNIT', 'RECURRING', 'YEARLY');

-- CreateEnum
CREATE TYPE "ContentItemType" AS ENUM ('POST', 'REUNIAO');

-- CreateEnum
CREATE TYPE "ContentPostStatus" AS ENUM ('RASCUNHO', 'APROVADO', 'PUBLICADO');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'SENT', 'SIGNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ContractedServiceStatus" AS ENUM ('ACTIVE', 'PAUSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DealStage" AS ENUM ('NEW_LEAD', 'CONTACTED', 'DIAGNOSIS', 'PROPOSAL_SENT', 'NEGOTIATION', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "EditorialPlanGenerationMode" AS ENUM ('AI', 'MANUAL_RULES');

-- CreateEnum
CREATE TYPE "EditorialPlanItemFormat" AS ENUM ('POST_FEED', 'CARROSSEL', 'REELS', 'STORY');

-- CreateEnum
CREATE TYPE "EditorialPlanItemStatus" AS ENUM ('RASCUNHO', 'EM_PRODUCAO', 'AGUARDANDO_APROVACAO', 'APROVADO', 'AGENDADO', 'PUBLICADO', 'PENDENTE_CONTEUDO');

-- CreateEnum
CREATE TYPE "EditorialPlanStatus" AS ENUM ('ATUAL', 'HISTORICO');

-- CreateEnum
CREATE TYPE "IntegrationPlatform" AS ENUM ('META_ADS', 'FACEBOOK_PAGE', 'INSTAGRAM', 'GOOGLE_BUSINESS', 'GOOGLE_ADS');

-- CreateEnum
CREATE TYPE "IntegrationStatus" AS ENUM ('PENDING', 'CONNECTED', 'ERROR', 'DISABLED');

-- CreateEnum
CREATE TYPE "InvoiceLineType" AS ENUM ('SETUP', 'RECURRING_FEE', 'MEDIA_BUDGET', 'THIRD_PARTY_COST', 'RENEWAL');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InvoiceType" AS ENUM ('RECEIVABLE', 'PAYABLE');

-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('IN_PROGRESS', 'ENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'VIEWED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "Recurrence" AS ENUM ('MONTHLY', 'BIWEEKLY', 'QUARTERLY', 'YEARLY', 'SEMIANNUAL');

-- CreateEnum
CREATE TYPE "ServiceNature" AS ENUM ('AVULSO', 'RECORRENTE', 'HIBRIDO', 'PERSONALIZADO');

-- CreateEnum
CREATE TYPE "ServiceType" AS ENUM ('RECURRING', 'SETUP', 'ONE_OFF', 'CONSULTING', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "SlaKind" AS ENUM ('DELIVERY', 'SUPPORT');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('BACKLOG', 'TODO', 'IN_PROGRESS', 'WAITING_CLIENT', 'REVIEW', 'DONE', 'CANCELLED', 'SOLAR_LEAD', 'SOLAR_TECH_VISIT', 'SOLAR_PROPOSAL', 'SOLAR_NEGOTIATION', 'SOLAR_CONTRACT', 'SOLAR_PROJECT', 'SOLAR_INSTALL', 'SOLAR_DONE');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING', 'RESOLVED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TimeExecutor" AS ENUM ('HUMAN', 'AI', 'SYSTEM', 'MONITORING');

-- CreateEnum
CREATE TYPE "ToolCycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "VinculoTipo" AS ENUM ('SOCIO', 'CLT', 'TERCEIRO');

-- CreateTable
CREATE TABLE "ActivityTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "serviceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "dayOffset" INTEGER NOT NULL DEFAULT 0,
    "teamRoleId" TEXT,
    "dependsOnId" TEXT,
    "slaHours" INTEGER,
    "approvalType" "ApprovalType" NOT NULL DEFAULT 'NONE',
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ActivityTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdBudget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "periodYear" INTEGER NOT NULL,
    "periodMonth" INTEGER NOT NULL,
    "totalBudget" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "facebookBudget" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "googleBudget" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdCampaign" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "platform" "AdPlatform" NOT NULL,
    "name" TEXT NOT NULL,
    "campaignType" TEXT,
    "objective" TEXT,
    "funnelStage" TEXT,
    "audienceGroup" TEXT,
    "kpiPrincipal" TEXT,
    "dailyBudget" DECIMAL(12,2),
    "periodYear" INTEGER NOT NULL,
    "periodMonth" INTEGER NOT NULL,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "externalId" TEXT,
    "lifecycle" "CampaignLifecycle",
    "lifecycleError" TEXT,

    CONSTRAINT "AdCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdDailyEntry" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "spend" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "carts" INTEGER NOT NULL DEFAULT 0,
    "conversions" INTEGER NOT NULL DEFAULT 0,
    "conversionValue" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "costOfSales" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdDailyEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdGoals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "ctrBom" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "ctrOtimo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpcBom" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpcOtimo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpmBom" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpmOtimo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpaBom" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cpaOtimo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdGoals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArchivedReport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'retention',
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "cutoff" TIMESTAMP(3),
    "summary" TEXT,
    "html" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ArchivedReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Automation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT,
    "webhookUrl" TEXT,
    "n8nWorkflowId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Automation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source" TEXT,
    "payload" JSONB,
    "error" TEXT,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BioCreditGrant" (
    "id" TEXT NOT NULL,
    "visitorToken" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "credits" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedToken" TEXT,

    CONSTRAINT "BioCreditGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BioGeneration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "handle" TEXT,
    "activity" TEXT NOT NULL,
    "audience" TEXT,
    "goal" TEXT NOT NULL,
    "style" TEXT NOT NULL,
    "bios" JSONB NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "visitorToken" TEXT NOT NULL,

    CONSTRAINT "BioGeneration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BioNicheExample" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "niche" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "bios" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BioNicheExample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BioVisitor" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "token" TEXT NOT NULL,
    "paidCredits" INTEGER NOT NULL DEFAULT 0,
    "purchaseCount" INTEGER NOT NULL DEFAULT 0,
    "clientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BioVisitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Client" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "companyName" TEXT NOT NULL,
    "contactName" TEXT,
    "whatsapp" TEXT,
    "email" TEXT,
    "website" TEXT,
    "instagram" TEXT,
    "segment" TEXT,
    "status" "ClientStatus" NOT NULL DEFAULT 'LEAD',
    "startDate" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "data" JSONB,
    "cpfCnpj" TEXT,
    "personType" "ClientPersonType",
    "billingBlocked" BOOLEAN NOT NULL DEFAULT false,
    "billingBlockedAt" TIMESTAMP(3),
    "city" TEXT,
    "complement" TEXT,
    "neighborhood" TEXT,
    "state" TEXT,
    "strategic" BOOLEAN NOT NULL DEFAULT false,
    "streetName" TEXT,
    "streetNumber" TEXT,
    "zipCode" TEXT,
    "caseImagePath" TEXT,
    "facebook" TEXT,
    "authorizedUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "budgetLimitMonthly" DECIMAL(12,2),

    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientAccess" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT,
    "platform" TEXT NOT NULL,
    "identifier" TEXT,
    "status" "AccessStatus" NOT NULL DEFAULT 'PENDING',
    "holder" TEXT,
    "url" TEXT,
    "secretEnc" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ClientAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientDocument" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "planId" TEXT,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "supersedesId" TEXT,
    "formatOptions" JSONB,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ClientDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientIntegration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "platform" "IntegrationPlatform" NOT NULL,
    "externalId" TEXT,
    "externalName" TEXT,
    "status" "IntegrationStatus" NOT NULL DEFAULT 'PENDING',
    "config" JSONB,
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ClientIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Combo" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "audience" TEXT,
    "level" TEXT,
    "minPrice" DECIMAL(10,2),
    "idealPrice" DECIMAL(10,2),
    "premiumPrice" DECIMAL(10,2),
    "setupPrice" DECIMAL(10,2),
    "priceNote" TEXT,
    "description" TEXT,
    "status" "ComboStatus" NOT NULL DEFAULT 'ACTIVE',
    "sourceUrl" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "recurrence" "Recurrence",
    "type" "ServiceType" NOT NULL DEFAULT 'RECURRING',
    "autoPricing" BOOLEAN NOT NULL DEFAULT true,
    "discountType" "ComboDiscountType" NOT NULL DEFAULT 'NONE',
    "discountValue" DECIMAL(10,2),

    CONSTRAINT "Combo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComboService" (
    "comboId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "limits" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ComboService_pkey" PRIMARY KEY ("comboId","serviceId")
);

-- CreateTable
CREATE TABLE "CompanyInfo" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "phone" TEXT NOT NULL DEFAULT '',
    "email" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "cpfCnpj" TEXT NOT NULL DEFAULT '',
    "fullAddress" TEXT NOT NULL DEFAULT '',
    "legalName" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "CompanyInfo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComponentTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "kind" "ComponentKind" NOT NULL DEFAULT 'UNIT',
    "hours" DECIMAL(8,2),
    "unitPrice" DECIMAL(10,2),
    "defaultQuantity" INTEGER NOT NULL DEFAULT 1,
    "technicalAreaId" TEXT,
    "consolidatable" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ComponentTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Concessionaria" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "uf" TEXT NOT NULL,
    "sigla" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'distribuidora',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Concessionaria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentPost" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "type" "ContentItemType" NOT NULL DEFAULT 'POST',
    "network" TEXT,
    "description" TEXT,
    "funnel" TEXT,
    "postType" TEXT,
    "status" "ContentPostStatus" NOT NULL DEFAULT 'RASCUNHO',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "externalId" TEXT,
    "publishError" TEXT,
    "publishedAt" TIMESTAMP(3),

    CONSTRAINT "ContentPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentPostMedia" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentPostMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contract" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "proposalId" TEXT,
    "shareToken" TEXT,
    "title" TEXT NOT NULL,
    "duration" "Recurrence" NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "autoRenew" BOOLEAN NOT NULL DEFAULT true,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "totalValue" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "content" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "templateId" TEXT,
    "signedAt" TIMESTAMP(3),
    "signedByDocument" TEXT,
    "signedByName" TEXT,
    "signedIp" TEXT,
    "signedUserAgent" TEXT,
    "signedVersion" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "renewalAdjustmentPct" DECIMAL(10,2),

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractClause" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ContractClause_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "contractId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractedService" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "contractId" TEXT,
    "serviceId" TEXT NOT NULL,
    "serviceName" TEXT NOT NULL,
    "status" "ContractedServiceStatus" NOT NULL DEFAULT 'ACTIVE',
    "startDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "proposalId" TEXT,
    "contentQuotas" JSONB,

    CONSTRAINT "ContractedService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "discountPercentage" INTEGER NOT NULL,
    "minSpend" DECIMAL(10,2),
    "usageLimit" INTEGER,
    "usageCount" INTEGER NOT NULL DEFAULT 0,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditCard" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'particular',
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "lastDigits" TEXT,
    "closingDay" INTEGER,
    "dueDay" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "CreditCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomHoliday" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "monthDay" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomHoliday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "title" TEXT NOT NULL,
    "clientId" TEXT,
    "stage" "DealStage" NOT NULL DEFAULT 'NEW_LEAD',
    "estimatedValue" DECIMAL(10,2),
    "source" TEXT,
    "interest" TEXT,
    "nextAction" TEXT,
    "nextActionAt" TIMESTAMP(3),
    "lossReason" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "budgetMonthly" DECIMAL(10,2),
    "needsProfile" JSONB,

    CONSTRAINT "Deal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'solar',
    "docId" TEXT NOT NULL,
    "concessionaria" TEXT,
    "label" TEXT,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mimeType" TEXT,
    "size" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorialPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "EditorialPlanStatus" NOT NULL DEFAULT 'ATUAL',
    "quotas" JSONB NOT NULL,
    "generationParameters" JSONB NOT NULL,
    "strategicSummary" TEXT,
    "contractedServiceId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "generationMode" "EditorialPlanGenerationMode" NOT NULL DEFAULT 'AI',

    CONSTRAINT "EditorialPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorialPlanItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "planId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "time" TEXT,
    "format" "EditorialPlanItemFormat" NOT NULL,
    "channel" TEXT NOT NULL,
    "pillar" TEXT NOT NULL,
    "objective" TEXT,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "captionIdea" TEXT,
    "cta" TEXT,
    "visualDirection" TEXT,
    "targetAudience" TEXT,
    "hashtags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "seasonalDateId" TEXT,
    "seasonalDateName" TEXT,
    "isContracted" BOOLEAN NOT NULL DEFAULT true,
    "status" "EditorialPlanItemStatus" NOT NULL DEFAULT 'RASCUNHO',
    "designerNotes" TEXT,
    "socialMediaNotes" TEXT,
    "scriptSummary" TEXT,
    "reelHook" TEXT,
    "reelStructure" TEXT,
    "reelScenes" JSONB,
    "reelDurationSeconds" INTEGER,
    "reelCta" TEXT,
    "storyFrameCount" INTEGER,
    "storyFrames" JSONB,
    "manuallyAdded" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "contentPostId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "approvalDeadline" TIMESTAMP(3),
    "assigneeId" TEXT,
    "assigneeName" TEXT,
    "productionDeadline" TIMESTAMP(3),
    "relatedProduct" TEXT,

    CONSTRAINT "EditorialPlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EditorialReminderSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sendHour" INTEGER NOT NULL DEFAULT 8,
    "advanceDays" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EditorialReminderSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT,
    "type" "InvoiceType" NOT NULL DEFAULT 'RECEIVABLE',
    "description" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "recurringSpawned" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT,
    "proposalId" TEXT,
    "toolId" TEXT,
    "recurrenceCadence" "Recurrence",
    "userSpaceRoleId" TEXT,
    "chargeSentAt" TIMESTAMP(3),
    "paymentId" TEXT,
    "shareToken" TEXT,
    "contractId" TEXT,
    "lineType" "InvoiceLineType",
    "recurringGroupId" TEXT,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Meeting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "taskId" TEXT,
    "templateRef" TEXT,
    "title" TEXT NOT NULL,
    "status" "MeetingStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "answers" JSONB,
    "items" JSONB,
    "notes" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Meeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MeetingTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "questions" JSONB NOT NULL,
    "defaultItems" JSONB NOT NULL,
    "builtinSlug" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MeetingTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "channel" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "N8nConnection" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "baseUrl" TEXT NOT NULL,
    "apiKeyEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "N8nConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingDocument" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnboardingDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingSubmission" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT,
    "dealId" TEXT,
    "answers" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnboardingSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'mercadopago',
    "externalId" TEXT,
    "status" TEXT NOT NULL,
    "statusDetail" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "description" TEXT,
    "method" TEXT,
    "payerEmail" TEXT,
    "reference" TEXT,
    "metadata" JSONB,
    "rawPayload" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PricingSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "productiveHoursMonth" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "defaultMargin" DECIMAL(5,4) NOT NULL DEFAULT 0.35,
    "minimumMargin" DECIMAL(5,4) NOT NULL DEFAULT 0.20,
    "operationalReserve" DECIMAL(5,4) NOT NULL DEFAULT 0.10,
    "defaultTaxRate" DECIMAL(5,4) NOT NULL DEFAULT 0.06,
    "defaultCommission" DECIMAL(5,4) NOT NULL DEFAULT 0,
    "roundingRule" INTEGER NOT NULL DEFAULT 10,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "roundingMode" TEXT NOT NULL DEFAULT 'MULT_10',
    "space" TEXT NOT NULL DEFAULT 'marketing',

    CONSTRAINT "PricingSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'solar',
    "code" TEXT,
    "title" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "serviceType" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "concessionaria" TEXT,
    "uf" TEXT,
    "clientId" TEXT,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "data" JSONB,
    "stagesOverride" JSONB,
    "reworkReason" TEXT,
    "reworkFrom" TEXT,
    "dueDate" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectDocument" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "clientId" TEXT,
    "fileName" TEXT,
    "filePath" TEXT,
    "mimeType" TEXT,
    "size" INTEGER,

    CONSTRAINT "ProjectDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "clientId" TEXT,
    "dealId" TEXT,
    "title" TEXT NOT NULL,
    "items" JSONB,
    "discount" DECIMAL(10,2),
    "total" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "status" "ProposalStatus" NOT NULL DEFAULT 'DRAFT',
    "validUntil" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "shareToken" TEXT,
    "billingCadence" "Recurrence",
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "calculationSnapshot" JSONB,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "realizedCost" DECIMAL(12,2),
    "realizedHours" DECIMAL(8,2),
    "acceptedAt" TIMESTAMP(3),
    "acceptedIp" TEXT,
    "acceptedUserAgent" TEXT,
    "acceptedVersion" INTEGER,
    "paymentMethod" TEXT,

    CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProposalVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "proposalId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProposalVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Service" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "category" TEXT,
    "type" "ServiceType" NOT NULL DEFAULT 'RECURRING',
    "recurrence" "Recurrence",
    "minPrice" DECIMAL(10,2),
    "idealPrice" DECIMAL(10,2),
    "premiumPrice" DECIMAL(10,2),
    "priceNote" TEXT,
    "description" TEXT,
    "checklist" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sourceUrl" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "billingType" "BillingType",
    "categoryId" TEXT,
    "commercialDescription" TEXT,
    "complexityId" TEXT,
    "defaultHours" DECIMAL(8,2),
    "directCosts" DECIMAL(10,2),
    "includedRevisions" INTEGER,
    "internalDescription" TEXT,
    "minimumDeliveryDays" INTEGER,
    "slaId" TEXT,
    "standardDeliveryDays" INTEGER,
    "technicalAreaId" TEXT,
    "nature" "ServiceNature",
    "priceOverrideReason" TEXT,
    "marketAvgPrice" DECIMAL(10,2),
    "marketMaxPrice" DECIMAL(10,2),
    "marketMinPrice" DECIMAL(10,2),
    "priceVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceAddon" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL(10,2),
    "hours" DECIMAL(8,2),
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceAddon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceComponent" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ComponentKind" NOT NULL DEFAULT 'UNIT',
    "hours" DECIMAL(8,2),
    "unitPrice" DECIMAL(10,2),
    "defaultQuantity" INTEGER NOT NULL DEFAULT 1,
    "technicalAreaId" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "consolidatable" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ServiceComponent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceContractClause" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "clauseId" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceContractClause_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServicePriceVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "serviceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "minPrice" DECIMAL(10,2) NOT NULL,
    "idealPrice" DECIMAL(10,2) NOT NULL,
    "premiumPrice" DECIMAL(10,2) NOT NULL,
    "baseCostPerHour" DECIMAL(10,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServicePriceVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SlaProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "kind" "SlaKind" NOT NULL DEFAULT 'DELIVERY',
    "additionalPct" DECIMAL(5,4) NOT NULL DEFAULT 0,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "SlaProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpaceBrand" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "logoData" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpaceBrand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpaceFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpaceFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "clientId" TEXT,
    "status" "TaskStatus" NOT NULL DEFAULT 'BACKLOG',
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "dueDate" TIMESTAMP(3),
    "nextAction" TEXT,
    "nextActionAt" TIMESTAMP(3),
    "checklist" JSONB,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "estimatedMinutes" INTEGER,
    "trackedSeconds" INTEGER NOT NULL DEFAULT 0,
    "assigneeId" TEXT,
    "approvalType" "ApprovalType" NOT NULL DEFAULT 'NONE',
    "contractId" TEXT,
    "dependsOnId" TEXT,
    "slaHours" INTEGER,
    "teamRoleId" TEXT,
    "proposalId" TEXT,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskTimeEntry" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "taskId" TEXT NOT NULL,
    "executor" "TimeExecutor" NOT NULL DEFAULT 'HUMAN',
    "seconds" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "autoStopped" BOOLEAN NOT NULL DEFAULT false,
    "editReason" TEXT,
    "editedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskTimeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamRole" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "currentUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "TeamRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ticket" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "category" TEXT,
    "subject" TEXT,
    "description" TEXT,
    "requesterName" TEXT NOT NULL,
    "requesterEmail" TEXT NOT NULL,
    "requesterPhone" TEXT,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "priorityRequested" "Priority",
    "desiredDate" TIMESTAMP(3),
    "cep" TEXT,
    "address" TEXT,
    "addressNumber" TEXT,
    "complement" TEXT,
    "neighborhood" TEXT,
    "city" TEXT,
    "state" TEXT,
    "consent" BOOLEAN NOT NULL DEFAULT false,
    "consentAt" TIMESTAMP(3),
    "status" "TicketStatus" NOT NULL DEFAULT 'OPEN',
    "internalNotes" TEXT,
    "source" TEXT NOT NULL DEFAULT 'public',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Ticket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tool" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL DEFAULT 'marketing',
    "name" TEXT NOT NULL,
    "category" TEXT,
    "cost" DECIMAL(10,2) NOT NULL,
    "cycle" "ToolCycle" NOT NULL DEFAULT 'MONTHLY',
    "dueDay" INTEGER,
    "clientId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "creditCardId" TEXT,

    CONSTRAINT "Tool_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Admin',
    "role" TEXT NOT NULL DEFAULT 'admin',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "spaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "twoFactorBackupCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
    "twoFactorSecret" TEXT,
    "whatsappSpaces" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSpaceRole" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "tipo" "VinculoTipo" NOT NULL,
    "cargo" TEXT,
    "salary" DECIMAL(10,2),
    "profitSharePercent" DECIMAL(5,2),
    "dueDay" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "departamentos" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "UserSpaceRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaChat" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isGroup" BOOLEAN NOT NULL DEFAULT false,
    "unread" INTEGER NOT NULL DEFAULT 0,
    "lastText" TEXT NOT NULL DEFAULT '',
    "lastFromMe" BOOLEAN NOT NULL DEFAULT false,
    "lastMessageAt" TIMESTAMP(3),
    "muted" BOOLEAN NOT NULL DEFAULT false,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "customName" TEXT,
    "clientId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaChat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaContact" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "jid" TEXT NOT NULL,
    "name" TEXT,
    "notify" TEXT,
    "clientId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaFlow" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaFlowInstance" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "stepIndex" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'running',
    "nextSendAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaFlowInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaFlowStep" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "waitMinutes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaFlowStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaInboxConversation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'novo',
    "department" TEXT NOT NULL DEFAULT 'comercial',
    "assigneeId" TEXT,
    "assigneeName" TEXT,
    "assignedAt" TIMESTAMP(3),
    "assignedById" TEXT,
    "tagNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastInboundAt" TIMESTAMP(3),
    "lastOutboundAt" TIMESTAMP(3),
    "lastAwayAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaInboxConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaInboxEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaInboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaInboxNote" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "WaInboxNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaInboxSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "departments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "autoAssign" BOOLEAN NOT NULL DEFAULT true,
    "awayEnabled" BOOLEAN NOT NULL DEFAULT false,
    "awayMessage" TEXT NOT NULL DEFAULT 'Ola! Recebemos sua mensagem fora do nosso horario de atendimento. Assim que o time voltar, seguimos por aqui.',
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "businessHours" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaInboxSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaInboxTag" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaInboxTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "chatRowId" TEXT NOT NULL,
    "chatJid" TEXT NOT NULL,
    "waMessageId" TEXT NOT NULL,
    "fromMe" BOOLEAN NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL,
    "text" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "pushName" TEXT,
    "mimetype" TEXT,
    "fileName" TEXT,
    "ackStatus" INTEGER,
    "quotedId" TEXT,
    "quotedText" TEXT,
    "quotedFromMe" BOOLEAN,
    "quotedType" TEXT,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "reactions" JSONB,
    "linkPreview" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaQuickReply" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "shortcut" TEXT,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaQuickReply_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkSchedule" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "workStart" TEXT NOT NULL DEFAULT '08:00',
    "workEnd" TEXT NOT NULL DEFAULT '18:00',
    "breaks" JSONB,
    "autoPause" BOOLEAN NOT NULL DEFAULT true,
    "autoCloseAtEnd" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActivityTemplate_serviceId_idx" ON "ActivityTemplate"("serviceId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "AdBudget_clientId_periodYear_periodMonth_key" ON "AdBudget"("clientId" ASC, "periodYear" ASC, "periodMonth" ASC);

-- CreateIndex
CREATE INDEX "AdBudget_tenantId_space_periodYear_periodMonth_idx" ON "AdBudget"("tenantId" ASC, "space" ASC, "periodYear" ASC, "periodMonth" ASC);

-- CreateIndex
CREATE INDEX "AdCampaign_tenantId_space_clientId_periodYear_periodMonth_p_idx" ON "AdCampaign"("tenantId" ASC, "space" ASC, "clientId" ASC, "periodYear" ASC, "periodMonth" ASC, "platform" ASC);

-- CreateIndex
CREATE INDEX "AdDailyEntry_campaignId_date_idx" ON "AdDailyEntry"("campaignId" ASC, "date" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "AdDailyEntry_campaignId_date_key" ON "AdDailyEntry"("campaignId" ASC, "date" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "AdGoals_clientId_key" ON "AdGoals"("clientId" ASC);

-- CreateIndex
CREATE INDEX "AdGoals_tenantId_space_idx" ON "AdGoals"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE INDEX "ArchivedReport_tenantId_space_createdAt_idx" ON "ArchivedReport"("tenantId" ASC, "space" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Automation_tenantId_space_active_idx" ON "Automation"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "AutomationRun_automationId_runAt_idx" ON "AutomationRun"("automationId" ASC, "runAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "BioCreditGrant_paymentId_key" ON "BioCreditGrant"("paymentId" ASC);

-- CreateIndex
CREATE INDEX "BioCreditGrant_visitorToken_idx" ON "BioCreditGrant"("visitorToken" ASC);

-- CreateIndex
CREATE INDEX "BioGeneration_tenantId_space_idx" ON "BioGeneration"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "BioGeneration_token_key" ON "BioGeneration"("token" ASC);

-- CreateIndex
CREATE INDEX "BioGeneration_visitorToken_idx" ON "BioGeneration"("visitorToken" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "BioNicheExample_niche_key" ON "BioNicheExample"("niche" ASC);

-- CreateIndex
CREATE INDEX "BioNicheExample_tenantId_space_active_idx" ON "BioNicheExample"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "BioVisitor_tenantId_space_idx" ON "BioVisitor"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "BioVisitor_token_key" ON "BioVisitor"("token" ASC);

-- CreateIndex
CREATE INDEX "Client_tenantId_space_status_idx" ON "Client"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "ClientAccess_tenantId_space_status_idx" ON "ClientAccess"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "ClientDocument_planId_idx" ON "ClientDocument"("planId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ClientDocument_supersedesId_key" ON "ClientDocument"("supersedesId" ASC);

-- CreateIndex
CREATE INDEX "ClientDocument_tenantId_space_clientId_createdAt_idx" ON "ClientDocument"("tenantId" ASC, "space" ASC, "clientId" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ClientIntegration_clientId_platform_key" ON "ClientIntegration"("clientId" ASC, "platform" ASC);

-- CreateIndex
CREATE INDEX "ClientIntegration_tenantId_space_clientId_idx" ON "ClientIntegration"("tenantId" ASC, "space" ASC, "clientId" ASC);

-- CreateIndex
CREATE INDEX "Combo_tenantId_space_status_idx" ON "Combo"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "CompanyInfo_tenantId_key" ON "CompanyInfo"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "ComponentTemplate_tenantId_space_active_idx" ON "ComponentTemplate"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Concessionaria_tenantId_sigla_key" ON "Concessionaria"("tenantId" ASC, "sigla" ASC);

-- CreateIndex
CREATE INDEX "Concessionaria_tenantId_uf_active_idx" ON "Concessionaria"("tenantId" ASC, "uf" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "ContentPost_tenantId_space_clientId_date_idx" ON "ContentPost"("tenantId" ASC, "space" ASC, "clientId" ASC, "date" ASC);

-- CreateIndex
CREATE INDEX "ContentPostMedia_postId_idx" ON "ContentPostMedia"("postId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Contract_shareToken_key" ON "Contract"("shareToken" ASC);

-- CreateIndex
CREATE INDEX "Contract_tenantId_space_status_idx" ON "Contract"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "ContractClause_tenantId_idx" ON "ContractClause"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "ContractTemplate_tenantId_idx" ON "ContractTemplate"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "ContractVersion_contractId_version_idx" ON "ContractVersion"("contractId" ASC, "version" ASC);

-- CreateIndex
CREATE INDEX "ContractVersion_tenantId_idx" ON "ContractVersion"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "ContractedService_tenantId_space_clientId_idx" ON "ContractedService"("tenantId" ASC, "space" ASC, "clientId" ASC);

-- CreateIndex
CREATE INDEX "Coupon_tenantId_space_active_idx" ON "Coupon"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Coupon_tenantId_space_code_key" ON "Coupon"("tenantId" ASC, "space" ASC, "code" ASC);

-- CreateIndex
CREATE INDEX "CreditCard_tenantId_space_active_idx" ON "CreditCard"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "CustomHoliday_tenantId_idx" ON "CustomHoliday"("tenantId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "CustomHoliday_tenantId_monthDay_nome_key" ON "CustomHoliday"("tenantId" ASC, "monthDay" ASC, "nome" ASC);

-- CreateIndex
CREATE INDEX "Deal_tenantId_space_stage_position_idx" ON "Deal"("tenantId" ASC, "space" ASC, "stage" ASC, "position" ASC);

-- CreateIndex
CREATE INDEX "DocTemplate_tenantId_space_docId_concessionaria_active_idx" ON "DocTemplate"("tenantId" ASC, "space" ASC, "docId" ASC, "concessionaria" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "EditorialPlan_tenantId_space_clientId_year_month_idx" ON "EditorialPlan"("tenantId" ASC, "space" ASC, "clientId" ASC, "year" ASC, "month" ASC);

-- CreateIndex
CREATE INDEX "EditorialPlan_tenantId_space_clientId_year_month_status_idx" ON "EditorialPlan"("tenantId" ASC, "space" ASC, "clientId" ASC, "year" ASC, "month" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "EditorialPlanItem_contentPostId_key" ON "EditorialPlanItem"("contentPostId" ASC);

-- CreateIndex
CREATE INDEX "EditorialPlanItem_planId_idx" ON "EditorialPlanItem"("planId" ASC);

-- CreateIndex
CREATE INDEX "EditorialPlanItem_tenantId_space_clientId_date_idx" ON "EditorialPlanItem"("tenantId" ASC, "space" ASC, "clientId" ASC, "date" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "EditorialReminderSettings_tenantId_key" ON "EditorialReminderSettings"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "Invoice_recurringGroupId_idx" ON "Invoice"("recurringGroupId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_shareToken_key" ON "Invoice"("shareToken" ASC);

-- CreateIndex
CREATE INDEX "Invoice_tenantId_space_type_status_idx" ON "Invoice"("tenantId" ASC, "space" ASC, "type" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "Meeting_tenantId_space_status_idx" ON "Meeting"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "MeetingTemplate_tenantId_space_active_idx" ON "MeetingTemplate"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "MessageTemplate_tenantId_space_category_idx" ON "MessageTemplate"("tenantId" ASC, "space" ASC, "category" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "N8nConnection_tenantId_key" ON "N8nConnection"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "OnboardingDocument_submissionId_idx" ON "OnboardingDocument"("submissionId" ASC);

-- CreateIndex
CREATE INDEX "OnboardingSubmission_dealId_idx" ON "OnboardingSubmission"("dealId" ASC);

-- CreateIndex
CREATE INDEX "OnboardingSubmission_tenantId_space_idx" ON "OnboardingSubmission"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash" ASC);

-- CreateIndex
CREATE INDEX "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId" ASC);

-- CreateIndex
CREATE INDEX "Payment_externalId_idx" ON "Payment"("externalId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_externalId_key" ON "Payment"("externalId" ASC);

-- CreateIndex
CREATE INDEX "Payment_tenantId_status_idx" ON "Payment"("tenantId" ASC, "status" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "PricingSettings_tenantId_space_key" ON "PricingSettings"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE INDEX "Project_tenantId_space_flow_stage_position_idx" ON "Project"("tenantId" ASC, "space" ASC, "flow" ASC, "stage" ASC, "position" ASC);

-- CreateIndex
CREATE INDEX "ProjectDocument_clientId_idx" ON "ProjectDocument"("clientId" ASC);

-- CreateIndex
CREATE INDEX "ProjectDocument_projectId_idx" ON "ProjectDocument"("projectId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Proposal_shareToken_key" ON "Proposal"("shareToken" ASC);

-- CreateIndex
CREATE INDEX "Proposal_tenantId_space_status_idx" ON "Proposal"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "ProposalVersion_proposalId_version_idx" ON "ProposalVersion"("proposalId" ASC, "version" ASC);

-- CreateIndex
CREATE INDEX "ProposalVersion_tenantId_idx" ON "ProposalVersion"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "Service_tenantId_space_active_idx" ON "Service"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "ServiceAddon_serviceId_idx" ON "ServiceAddon"("serviceId" ASC);

-- CreateIndex
CREATE INDEX "ServiceComponent_serviceId_idx" ON "ServiceComponent"("serviceId" ASC);

-- CreateIndex
CREATE INDEX "ServiceContractClause_clauseId_idx" ON "ServiceContractClause"("clauseId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceContractClause_serviceId_clauseId_key" ON "ServiceContractClause"("serviceId" ASC, "clauseId" ASC);

-- CreateIndex
CREATE INDEX "ServiceContractClause_serviceId_idx" ON "ServiceContractClause"("serviceId" ASC);

-- CreateIndex
CREATE INDEX "ServicePriceVersion_serviceId_version_idx" ON "ServicePriceVersion"("serviceId" ASC, "version" ASC);

-- CreateIndex
CREATE INDEX "ServicePriceVersion_tenantId_idx" ON "ServicePriceVersion"("tenantId" ASC);

-- CreateIndex
CREATE INDEX "SlaProfile_tenantId_space_active_idx" ON "SlaProfile"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE INDEX "SpaceBrand_tenantId_space_idx" ON "SpaceBrand"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "SpaceBrand_tenantId_space_key" ON "SpaceBrand"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE INDEX "SpaceFile_tenantId_space_createdAt_idx" ON "SpaceFile"("tenantId" ASC, "space" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "Task_assigneeId_idx" ON "Task"("assigneeId" ASC);

-- CreateIndex
CREATE INDEX "Task_proposalId_idx" ON "Task"("proposalId" ASC);

-- CreateIndex
CREATE INDEX "Task_tenantId_space_status_position_idx" ON "Task"("tenantId" ASC, "space" ASC, "status" ASC, "position" ASC);

-- CreateIndex
CREATE INDEX "TaskTimeEntry_taskId_idx" ON "TaskTimeEntry"("taskId" ASC);

-- CreateIndex
CREATE INDEX "TaskTimeEntry_tenantId_space_startedAt_idx" ON "TaskTimeEntry"("tenantId" ASC, "space" ASC, "startedAt" ASC);

-- CreateIndex
CREATE INDEX "TeamRole_tenantId_space_idx" ON "TeamRole"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "TeamRole_tenantId_space_name_key" ON "TeamRole"("tenantId" ASC, "space" ASC, "name" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "Ticket_tenantId_space_number_key" ON "Ticket"("tenantId" ASC, "space" ASC, "number" ASC);

-- CreateIndex
CREATE INDEX "Ticket_tenantId_space_status_idx" ON "Ticket"("tenantId" ASC, "space" ASC, "status" ASC);

-- CreateIndex
CREATE INDEX "Tool_tenantId_space_active_idx" ON "Tool"("tenantId" ASC, "space" ASC, "active" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "UserSpaceRole_userId_space_key" ON "UserSpaceRole"("userId" ASC, "space" ASC);

-- CreateIndex
CREATE INDEX "WaChat_tenantId_space_archived_lastMessageAt_idx" ON "WaChat"("tenantId" ASC, "space" ASC, "archived" ASC, "lastMessageAt" ASC);

-- CreateIndex
CREATE INDEX "WaChat_tenantId_space_clientId_idx" ON "WaChat"("tenantId" ASC, "space" ASC, "clientId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaChat_tenantId_space_jid_key" ON "WaChat"("tenantId" ASC, "space" ASC, "jid" ASC);

-- CreateIndex
CREATE INDEX "WaContact_tenantId_space_clientId_idx" ON "WaContact"("tenantId" ASC, "space" ASC, "clientId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaContact_tenantId_space_jid_key" ON "WaContact"("tenantId" ASC, "space" ASC, "jid" ASC);

-- CreateIndex
CREATE INDEX "WaFlow_tenantId_space_idx" ON "WaFlow"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaFlowInstance_flowId_chatId_key" ON "WaFlowInstance"("flowId" ASC, "chatId" ASC);

-- CreateIndex
CREATE INDEX "WaFlowInstance_space_status_nextSendAt_idx" ON "WaFlowInstance"("space" ASC, "status" ASC, "nextSendAt" ASC);

-- CreateIndex
CREATE INDEX "WaFlowStep_flowId_order_idx" ON "WaFlowStep"("flowId" ASC, "order" ASC);

-- CreateIndex
CREATE INDEX "WaInboxConversation_tagNames_idx" ON "WaInboxConversation" USING GIN ("tagNames" array_ops);

-- CreateIndex
CREATE INDEX "WaInboxConversation_tenantId_space_assigneeId_idx" ON "WaInboxConversation"("tenantId" ASC, "space" ASC, "assigneeId" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaInboxConversation_tenantId_space_chatJid_key" ON "WaInboxConversation"("tenantId" ASC, "space" ASC, "chatJid" ASC);

-- CreateIndex
CREATE INDEX "WaInboxConversation_tenantId_space_idx" ON "WaInboxConversation"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE INDEX "WaInboxConversation_tenantId_space_status_department_idx" ON "WaInboxConversation"("tenantId" ASC, "space" ASC, "status" ASC, "department" ASC);

-- CreateIndex
CREATE INDEX "WaInboxEvent_tenantId_space_chatJid_createdAt_idx" ON "WaInboxEvent"("tenantId" ASC, "space" ASC, "chatJid" ASC, "createdAt" ASC);

-- CreateIndex
CREATE INDEX "WaInboxNote_tenantId_space_chatJid_createdAt_idx" ON "WaInboxNote"("tenantId" ASC, "space" ASC, "chatJid" ASC, "createdAt" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaInboxSettings_tenantId_space_key" ON "WaInboxSettings"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE INDEX "WaInboxTag_tenantId_space_idx" ON "WaInboxTag"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaInboxTag_tenantId_space_name_key" ON "WaInboxTag"("tenantId" ASC, "space" ASC, "name" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WaMessage_chatRowId_waMessageId_key" ON "WaMessage"("chatRowId" ASC, "waMessageId" ASC);

-- CreateIndex
CREATE INDEX "WaMessage_tenantId_space_chatJid_timestamp_idx" ON "WaMessage"("tenantId" ASC, "space" ASC, "chatJid" ASC, "timestamp" ASC);

-- CreateIndex
CREATE INDEX "WaQuickReply_tenantId_space_idx" ON "WaQuickReply"("tenantId" ASC, "space" ASC);

-- CreateIndex
CREATE UNIQUE INDEX "WorkSchedule_userId_key" ON "WorkSchedule"("userId" ASC);

-- AddForeignKey
ALTER TABLE "ActivityTemplate" ADD CONSTRAINT "ActivityTemplate_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdBudget" ADD CONSTRAINT "AdBudget_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdDailyEntry" ADD CONSTRAINT "AdDailyEntry_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdGoals" ADD CONSTRAINT "AdGoals_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientAccess" ADD CONSTRAINT "ClientAccess_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientDocument" ADD CONSTRAINT "ClientDocument_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientDocument" ADD CONSTRAINT "ClientDocument_planId_fkey" FOREIGN KEY ("planId") REFERENCES "EditorialPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientDocument" ADD CONSTRAINT "ClientDocument_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "ClientDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientIntegration" ADD CONSTRAINT "ClientIntegration_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComboService" ADD CONSTRAINT "ComboService_comboId_fkey" FOREIGN KEY ("comboId") REFERENCES "Combo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComboService" ADD CONSTRAINT "ComboService_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPost" ADD CONSTRAINT "ContentPost_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPostMedia" ADD CONSTRAINT "ContentPostMedia_postId_fkey" FOREIGN KEY ("postId") REFERENCES "ContentPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersion" ADD CONSTRAINT "ContractVersion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractedService" ADD CONSTRAINT "ContractedService_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialPlan" ADD CONSTRAINT "EditorialPlan_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialPlanItem" ADD CONSTRAINT "EditorialPlanItem_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialPlanItem" ADD CONSTRAINT "EditorialPlanItem_contentPostId_fkey" FOREIGN KEY ("contentPostId") REFERENCES "ContentPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EditorialPlanItem" ADD CONSTRAINT "EditorialPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "EditorialPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "OnboardingSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingSubmission" ADD CONSTRAINT "OnboardingSubmission_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_dealId_fkey" FOREIGN KEY ("dealId") REFERENCES "Deal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProposalVersion" ADD CONSTRAINT "ProposalVersion_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceAddon" ADD CONSTRAINT "ServiceAddon_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceComponent" ADD CONSTRAINT "ServiceComponent_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceContractClause" ADD CONSTRAINT "ServiceContractClause_clauseId_fkey" FOREIGN KEY ("clauseId") REFERENCES "ContractClause"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceContractClause" ADD CONSTRAINT "ServiceContractClause_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServicePriceVersion" ADD CONSTRAINT "ServicePriceVersion_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTimeEntry" ADD CONSTRAINT "TaskTimeEntry_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tool" ADD CONSTRAINT "Tool_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tool" ADD CONSTRAINT "Tool_creditCardId_fkey" FOREIGN KEY ("creditCardId") REFERENCES "CreditCard"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSpaceRole" ADD CONSTRAINT "UserSpaceRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaFlowInstance" ADD CONSTRAINT "WaFlowInstance_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "WaFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaFlowStep" ADD CONSTRAINT "WaFlowStep_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "WaFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaMessage" ADD CONSTRAINT "WaMessage_chatRowId_fkey" FOREIGN KEY ("chatRowId") REFERENCES "WaChat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkSchedule" ADD CONSTRAINT "WorkSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
