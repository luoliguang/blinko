-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "canComment" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canPublish" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "canUseAi" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "deletedAt" TIMESTAMPTZ(6),
ADD COLUMN     "firstLoginAt" TIMESTAMPTZ(6),
ADD COLUMN     "lastActiveAt" TIMESTAMPTZ(6),
ADD COLUMN     "lastLoginAt" TIMESTAMPTZ(6),
ADD COLUMN     "registrationSource" TEXT NOT NULL DEFAULT 'unknown';

-- AlterTable
ALTER TABLE "notes" ADD COLUMN     "moderationState" TEXT NOT NULL DEFAULT 'visible';

-- CreateTable
CREATE TABLE "adminAudit" (
    "id" SERIAL NOT NULL,
    "actorId" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "changes" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adminAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "riskEvent" (
    "id" SERIAL NOT NULL,
    "dedupKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "accountId" INTEGER,
    "detail" TEXT,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(6),
    "resolvedBy" INTEGER,
    "resolution" TEXT,

    CONSTRAINT "riskEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "adminAudit_actorId_id_idx" ON "adminAudit"("actorId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "riskEvent_dedupKey_key" ON "riskEvent"("dedupKey");

-- CreateIndex
CREATE INDEX "riskEvent_resolvedAt_id_idx" ON "riskEvent"("resolvedAt", "id");

-- CreateIndex
CREATE INDEX "riskEvent_accountId_id_idx" ON "riskEvent"("accountId", "id");


-- CreateIndex
CREATE INDEX "accounts_deletedAt_idx" ON "accounts"("deletedAt");

-- CreateIndex
CREATE INDEX "notes_moderationState_isShare_isRecycle_idx" ON "notes"("moderationState", "isShare", "isRecycle");
