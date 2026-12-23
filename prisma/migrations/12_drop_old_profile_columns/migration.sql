-- 11_shared_profile copied these into "SharedProfile" and "SharedProfileLink".
-- Deploy the backend built from this schema first: older ones still select them.

-- DropForeignKey
ALTER TABLE "UserSocialLink" DROP CONSTRAINT "UserSocialLink_userId_fkey";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "avatarPath",
DROP COLUMN "bio",
DROP COLUMN "name";

-- DropTable
DROP TABLE "UserSocialLink";
