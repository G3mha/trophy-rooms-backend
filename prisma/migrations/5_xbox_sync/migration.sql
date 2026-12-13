-- CreateEnum
CREATE TYPE "ExternalSource" AS ENUM ('XBOX', 'PSN');

-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "xboxTitleId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "xboxSyncedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ExternalAchievement" (
    "id" TEXT NOT NULL,
    "achievementId" TEXT NOT NULL,
    "source" "ExternalSource" NOT NULL,
    "externalId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalAchievement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalAchievement_source_externalId_idx" ON "ExternalAchievement"("source", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalAchievement_achievementId_source_externalId_key" ON "ExternalAchievement"("achievementId", "source", "externalId");

-- AddForeignKey
ALTER TABLE "ExternalAchievement" ADD CONSTRAINT "ExternalAchievement_achievementId_fkey" FOREIGN KEY ("achievementId") REFERENCES "Achievement"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Like every table (0_baseline): only the backend's own connection reads it,
-- so RLS goes on with no policies, and Supabase's Data API roles lose the
-- grants it gives new tables. Plain Postgres has neither role.
ALTER TABLE "ExternalAchievement" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "ExternalAchievement" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "ExternalAchievement" FROM authenticated;
  END IF;
END $$;
