-- AlterEnum
ALTER TYPE "ExternalSource" ADD VALUE 'RETROACHIEVEMENTS';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "raSyncedAt" TIMESTAMP(3),
ADD COLUMN     "raUlid" TEXT,
ADD COLUMN     "raUsername" TEXT;

-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "raGameId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "User_raUlid_key" ON "User"("raUlid");

