-- DropIndex
DROP INDEX "User_raUlid_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "raApiKey" TEXT;


-- Links made with a Motto code have no key, so those people link again
UPDATE "User" SET "raUlid" = NULL, "raUsername" = NULL WHERE "raUlid" IS NOT NULL AND "raApiKey" IS NULL;
