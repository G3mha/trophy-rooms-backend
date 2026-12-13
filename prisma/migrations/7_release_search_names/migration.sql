-- AlterTable
ALTER TABLE "Release" ADD COLUMN     "searchNames" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "Release_searchNames_idx" ON "Release" USING GIN ("searchNames");

