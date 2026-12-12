-- AlterTable
ALTER TABLE "Achievement" ADD COLUMN     "steamApiName" TEXT;

-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "steamAppId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Achievement_achievementSetId_steamApiName_key" ON "Achievement"("achievementSetId", "steamApiName");

