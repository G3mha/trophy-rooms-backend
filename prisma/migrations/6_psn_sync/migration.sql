-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "psnCommunicationId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "psnAccountId" TEXT,
ADD COLUMN     "psnOnlineId" TEXT,
ADD COLUMN     "psnSyncedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "User_psnAccountId_key" ON "User"("psnAccountId");

