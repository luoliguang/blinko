ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "disabledAt" TIMESTAMPTZ(6);
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 0;
UPDATE "accounts" SET "tokenVersion" = 1 WHERE "tokenVersion" = 0;
