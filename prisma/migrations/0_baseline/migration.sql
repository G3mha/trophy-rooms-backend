-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateEnum
CREATE TYPE "AchievementSetType" AS ENUM ('OFFICIAL', 'COMPLETIONIST', 'CUSTOM');

-- CreateEnum
CREATE TYPE "AchievementSetVisibility" AS ENUM ('PRIVATE', 'PUBLIC');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'TRUSTED', 'ADMIN');

-- CreateEnum
CREATE TYPE "AchievementTier" AS ENUM ('BRONZE', 'SILVER', 'GOLD', 'PLATINUM');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('BACKLOG', 'PLAYING', 'PAUSED', 'COMPLETED', 'DROPPED');

-- CreateEnum
CREATE TYPE "Region" AS ENUM ('NORTH_AMERICA', 'EUROPE', 'JAPAN', 'KOREA', 'ASIA', 'AUSTRALIA', 'BRAZIL', 'WORLDWIDE', 'OTHER');

-- CreateEnum
CREATE TYPE "DLCType" AS ENUM ('DLC', 'EXPANSION', 'FREE_UPDATE');

-- CreateEnum
CREATE TYPE "GameType" AS ENUM ('BASE_GAME', 'FANGAME', 'ROM_HACK', 'MOD');

-- CreateEnum
CREATE TYPE "GameRelationKind" AS ENUM ('REMAKE_OF', 'BASED_ON');

-- CreateEnum
CREATE TYPE "PlatformKind" AS ENUM ('CONSOLE', 'HANDHELD', 'HYBRID', 'PC', 'MOBILE', 'OTHER');

-- CreateEnum
CREATE TYPE "PlayMethod" AS ENUM ('NATIVE', 'BACKWARD_COMPATIBLE', 'OFFICIAL_EMULATION', 'FPGA', 'EMULATOR', 'STREAMING');

-- CreateEnum
CREATE TYPE "Subscription" AS ENUM ('NINTENDO_SWITCH_ONLINE', 'PLAYSTATION_PLUS', 'XBOX_GAME_PASS', 'APPLE_ARCADE', 'OTHER');

-- CreateEnum
CREATE TYPE "ProductFormat" AS ENUM ('DISC', 'CARTRIDGE', 'CARD', 'DOWNLOAD_CODE', 'DIGITAL');

-- CreateEnum
CREATE TYPE "BuylistPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "ItemCondition" AS ENUM ('MINT', 'NEAR_MINT', 'VERY_GOOD', 'GOOD', 'FAIR', 'POOR');

-- CreateEnum
CREATE TYPE "ShowcaseList" AS ENUM ('ALL_TIME', 'PLATINUMS', 'COLLECTION');

-- CreateEnum
CREATE TYPE "SocialNetwork" AS ENUM ('X', 'BLUESKY', 'INSTAGRAM', 'TIKTOK', 'YOUTUBE', 'TWITCH', 'DISCORD', 'STEAM', 'PSN', 'XBOX', 'NINTENDO');

-- CreateEnum
CREATE TYPE "SellListItemStatus" AS ENUM ('ACTIVE', 'SOLD', 'REMOVED');

-- CreateTable
CREATE TABLE "Game" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "searchTitle" TEXT,
    "igdbId" INTEGER,
    "description" TEXT,
    "coverUrl" TEXT,
    "developer" TEXT,
    "publisher" TEXT,
    "genre" TEXT,
    "firstReleaseDate" TIMESTAMP(3),
    "type" "GameType" NOT NULL DEFAULT 'BASE_GAME',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Game_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameRelation" (
    "id" TEXT NOT NULL,
    "fromGameId" TEXT NOT NULL,
    "toGameId" TEXT NOT NULL,
    "kind" "GameRelationKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameRelation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Edition" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Edition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Release" (
    "id" TEXT NOT NULL,
    "editionId" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "igdbId" INTEGER,
    "coverUrl" TEXT,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseDate" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "region" "Region" NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReleaseDate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DLC" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "type" "DLCType" NOT NULL DEFAULT 'DLC',
    "description" TEXT,
    "coverUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DLC_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Platform" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "kind" "PlatformKind" NOT NULL DEFAULT 'CONSOLE',
    "hasReleases" BOOLEAN NOT NULL DEFAULT true,
    "description" TEXT,
    "consolePictureUrl" TEXT,
    "promotionalPictures" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Platform_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformRelease" (
    "id" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "releaseDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformCompatibility" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "playsId" TEXT NOT NULL,
    "method" "PlayMethod" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformCompatibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "format" "ProductFormat" NOT NULL,
    "storefront" TEXT,
    "region" "Region" NOT NULL,
    "variant" TEXT,
    "serial" TEXT,
    "barcode" TEXT,
    "releaseDate" TIMESTAMP(3),
    "mediaCount" INTEGER NOT NULL DEFAULT 1,
    "contents" TEXT[],
    "frontImagePath" TEXT,
    "backImagePath" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AchievementSet" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "AchievementSetType" NOT NULL DEFAULT 'OFFICIAL',
    "visibility" "AchievementSetVisibility" NOT NULL DEFAULT 'PRIVATE',
    "countsTowardTrophy" BOOLEAN NOT NULL DEFAULT true,
    "gameId" TEXT NOT NULL,
    "dlcId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AchievementSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Achievement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "iconUrl" TEXT,
    "tier" "AchievementTier" NOT NULL DEFAULT 'BRONZE',
    "achievementSetId" TEXT NOT NULL,
    -- Hand-edited: Prisma declares the column but can't express the expression
    "search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce("title", '') || ' ' || coalesce("description", ''))) STORED,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Achievement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "supabaseId" TEXT NOT NULL,
    "email" TEXT,
    "name" TEXT,
    "bio" TEXT,
    "avatarPath" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Copy" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "hasDisc" BOOLEAN NOT NULL DEFAULT false,
    "hasBox" BOOLEAN NOT NULL DEFAULT false,
    "hasManual" BOOLEAN NOT NULL DEFAULT false,
    "hasExtras" BOOLEAN NOT NULL DEFAULT false,
    "isSealed" BOOLEAN NOT NULL DEFAULT false,
    "condition" "ItemCondition",
    "purchasePrice" DOUBLE PRECISION,
    "purchasedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Copy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Run" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "deviceId" TEXT,
    "method" "PlayMethod",
    "copyId" TEXT,
    "subscription" "Subscription",
    "status" "RunStatus" NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunAchievement" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "achievementId" TEXT NOT NULL,
    "earnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RunAchievement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trophy" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "earnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Trophy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlaySession" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "playedOn" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlaySession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuylistItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "productId" TEXT,
    "releaseId" TEXT,
    "priority" "BuylistPriority" NOT NULL DEFAULT 'MEDIUM',
    "targetPrice" DOUBLE PRECISION,
    "notes" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuylistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SellListItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "copyId" TEXT NOT NULL,
    "price" DOUBLE PRECISION,
    "status" "SellListItemStatus" NOT NULL DEFAULT 'ACTIVE',
    "listingUrl" TEXT,
    "notes" TEXT,
    "salePrice" DOUBLE PRECISION,
    "soldAt" TIMESTAMP(3),
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SellListItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserSocialLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "network" "SocialNetwork" NOT NULL,
    "handle" TEXT NOT NULL,

    CONSTRAINT "UserSocialLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfileShowcaseEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "list" "ShowcaseList" NOT NULL,
    "gameId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ProfileShowcaseEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_DLCReleases" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_DLCReleases_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_EditionDLCs" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_EditionDLCs_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_ProductDLCs" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ProductDLCs_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_ProductReleases" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ProductReleases_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_AchievementSetReleases" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_AchievementSetReleases_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "Game_slug_key" ON "Game"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Game_igdbId_key" ON "Game"("igdbId");

-- CreateIndex
CREATE INDEX "Game_type_idx" ON "Game"("type");

-- CreateIndex
CREATE INDEX "Game_searchTitle_idx" ON "Game"("searchTitle");

-- CreateIndex
CREATE INDEX "Game_title_idx" ON "Game" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "GameRelation_toGameId_idx" ON "GameRelation"("toGameId");

-- CreateIndex
CREATE UNIQUE INDEX "GameRelation_fromGameId_toGameId_kind_key" ON "GameRelation"("fromGameId", "toGameId", "kind");

-- CreateIndex
CREATE INDEX "Edition_name_idx" ON "Edition" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "Edition_gameId_slug_key" ON "Edition"("gameId", "slug");

-- CreateIndex
CREATE INDEX "Release_platformId_idx" ON "Release"("platformId");

-- CreateIndex
CREATE INDEX "Release_igdbId_idx" ON "Release"("igdbId");

-- CreateIndex
CREATE UNIQUE INDEX "Release_editionId_platformId_key" ON "Release"("editionId", "platformId");

-- CreateIndex
CREATE UNIQUE INDEX "ReleaseDate_releaseId_region_key" ON "ReleaseDate"("releaseId", "region");

-- CreateIndex
CREATE INDEX "DLC_name_idx" ON "DLC" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "DLC_gameId_slug_key" ON "DLC"("gameId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Platform_name_key" ON "Platform"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Platform_slug_key" ON "Platform"("slug");

-- CreateIndex
CREATE INDEX "PlatformRelease_platformId_idx" ON "PlatformRelease"("platformId");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformRelease_platformId_region_key" ON "PlatformRelease"("platformId", "region");

-- CreateIndex
CREATE INDEX "PlatformCompatibility_playsId_idx" ON "PlatformCompatibility"("playsId");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformCompatibility_deviceId_playsId_method_key" ON "PlatformCompatibility"("deviceId", "playsId", "method");

-- CreateIndex
CREATE INDEX "Product_platformId_idx" ON "Product"("platformId");

-- CreateIndex
CREATE INDEX "Product_barcode_idx" ON "Product"("barcode");

-- CreateIndex
CREATE INDEX "Product_createdByUserId_idx" ON "Product"("createdByUserId");

-- CreateIndex
CREATE INDEX "Product_name_idx" ON "Product" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "AchievementSet_dlcId_idx" ON "AchievementSet"("dlcId");

-- CreateIndex
CREATE INDEX "AchievementSet_createdByUserId_idx" ON "AchievementSet"("createdByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "AchievementSet_gameId_title_type_createdByUserId_key" ON "AchievementSet"("gameId", "title", "type", "createdByUserId");

-- CreateIndex
CREATE INDEX "Achievement_search_vector_idx" ON "Achievement" USING GIN ("search_vector");

-- CreateIndex
CREATE UNIQUE INDEX "Achievement_achievementSetId_title_key" ON "Achievement"("achievementSetId", "title");

-- CreateIndex
CREATE UNIQUE INDEX "User_supabaseId_key" ON "User"("supabaseId");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_supabaseId_idx" ON "User"("supabaseId");

-- CreateIndex
CREATE INDEX "Copy_userId_idx" ON "Copy"("userId");

-- CreateIndex
CREATE INDEX "Copy_productId_idx" ON "Copy"("productId");

-- CreateIndex
CREATE INDEX "Run_userId_releaseId_idx" ON "Run"("userId", "releaseId");

-- CreateIndex
CREATE INDEX "Run_userId_status_idx" ON "Run"("userId", "status");

-- CreateIndex
CREATE INDEX "Run_releaseId_idx" ON "Run"("releaseId");

-- CreateIndex
CREATE INDEX "Run_deviceId_idx" ON "Run"("deviceId");

-- CreateIndex
CREATE INDEX "Run_copyId_idx" ON "Run"("copyId");

-- CreateIndex
CREATE INDEX "RunAchievement_achievementId_idx" ON "RunAchievement"("achievementId");

-- CreateIndex
CREATE UNIQUE INDEX "RunAchievement_runId_achievementId_key" ON "RunAchievement"("runId", "achievementId");

-- CreateIndex
CREATE INDEX "Trophy_releaseId_idx" ON "Trophy"("releaseId");

-- CreateIndex
CREATE INDEX "Trophy_runId_idx" ON "Trophy"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "Trophy_userId_releaseId_key" ON "Trophy"("userId", "releaseId");

-- CreateIndex
CREATE INDEX "PlaySession_runId_playedOn_idx" ON "PlaySession"("runId", "playedOn");

-- CreateIndex
CREATE INDEX "BuylistItem_productId_idx" ON "BuylistItem"("productId");

-- CreateIndex
CREATE INDEX "BuylistItem_releaseId_idx" ON "BuylistItem"("releaseId");

-- CreateIndex
CREATE UNIQUE INDEX "BuylistItem_userId_productId_key" ON "BuylistItem"("userId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "BuylistItem_userId_releaseId_key" ON "BuylistItem"("userId", "releaseId");

-- CreateIndex
CREATE INDEX "SellListItem_userId_status_idx" ON "SellListItem"("userId", "status");

-- CreateIndex
CREATE INDEX "SellListItem_copyId_idx" ON "SellListItem"("copyId");

-- CreateIndex
CREATE UNIQUE INDEX "SellListItem_userId_copyId_key" ON "SellListItem"("userId", "copyId");

-- CreateIndex
CREATE UNIQUE INDEX "UserSocialLink_userId_network_key" ON "UserSocialLink"("userId", "network");

-- CreateIndex
CREATE INDEX "ProfileShowcaseEntry_gameId_idx" ON "ProfileShowcaseEntry"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "ProfileShowcaseEntry_userId_list_gameId_key" ON "ProfileShowcaseEntry"("userId", "list", "gameId");

-- CreateIndex
CREATE INDEX "_DLCReleases_B_index" ON "_DLCReleases"("B");

-- CreateIndex
CREATE INDEX "_EditionDLCs_B_index" ON "_EditionDLCs"("B");

-- CreateIndex
CREATE INDEX "_ProductDLCs_B_index" ON "_ProductDLCs"("B");

-- CreateIndex
CREATE INDEX "_ProductReleases_B_index" ON "_ProductReleases"("B");

-- CreateIndex
CREATE INDEX "_AchievementSetReleases_B_index" ON "_AchievementSetReleases"("B");

-- AddForeignKey
ALTER TABLE "GameRelation" ADD CONSTRAINT "GameRelation_fromGameId_fkey" FOREIGN KEY ("fromGameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameRelation" ADD CONSTRAINT "GameRelation_toGameId_fkey" FOREIGN KEY ("toGameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Edition" ADD CONSTRAINT "Edition_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_editionId_fkey" FOREIGN KEY ("editionId") REFERENCES "Edition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "Platform"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseDate" ADD CONSTRAINT "ReleaseDate_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DLC" ADD CONSTRAINT "DLC_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformRelease" ADD CONSTRAINT "PlatformRelease_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "Platform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformCompatibility" ADD CONSTRAINT "PlatformCompatibility_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Platform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformCompatibility" ADD CONSTRAINT "PlatformCompatibility_playsId_fkey" FOREIGN KEY ("playsId") REFERENCES "Platform"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "Platform"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AchievementSet" ADD CONSTRAINT "AchievementSet_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AchievementSet" ADD CONSTRAINT "AchievementSet_dlcId_fkey" FOREIGN KEY ("dlcId") REFERENCES "DLC"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AchievementSet" ADD CONSTRAINT "AchievementSet_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Achievement" ADD CONSTRAINT "Achievement_achievementSetId_fkey" FOREIGN KEY ("achievementSetId") REFERENCES "AchievementSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Copy" ADD CONSTRAINT "Copy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Copy" ADD CONSTRAINT "Copy_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Platform"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "Copy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunAchievement" ADD CONSTRAINT "RunAchievement_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RunAchievement" ADD CONSTRAINT "RunAchievement_achievementId_fkey" FOREIGN KEY ("achievementId") REFERENCES "Achievement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trophy" ADD CONSTRAINT "Trophy_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trophy" ADD CONSTRAINT "Trophy_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trophy" ADD CONSTRAINT "Trophy_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlaySession" ADD CONSTRAINT "PlaySession_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuylistItem" ADD CONSTRAINT "BuylistItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuylistItem" ADD CONSTRAINT "BuylistItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuylistItem" ADD CONSTRAINT "BuylistItem_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SellListItem" ADD CONSTRAINT "SellListItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SellListItem" ADD CONSTRAINT "SellListItem_copyId_fkey" FOREIGN KEY ("copyId") REFERENCES "Copy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserSocialLink" ADD CONSTRAINT "UserSocialLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileShowcaseEntry" ADD CONSTRAINT "ProfileShowcaseEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileShowcaseEntry" ADD CONSTRAINT "ProfileShowcaseEntry_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "Game"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DLCReleases" ADD CONSTRAINT "_DLCReleases_A_fkey" FOREIGN KEY ("A") REFERENCES "DLC"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DLCReleases" ADD CONSTRAINT "_DLCReleases_B_fkey" FOREIGN KEY ("B") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_EditionDLCs" ADD CONSTRAINT "_EditionDLCs_A_fkey" FOREIGN KEY ("A") REFERENCES "DLC"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_EditionDLCs" ADD CONSTRAINT "_EditionDLCs_B_fkey" FOREIGN KEY ("B") REFERENCES "Edition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ProductDLCs" ADD CONSTRAINT "_ProductDLCs_A_fkey" FOREIGN KEY ("A") REFERENCES "DLC"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ProductDLCs" ADD CONSTRAINT "_ProductDLCs_B_fkey" FOREIGN KEY ("B") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ProductReleases" ADD CONSTRAINT "_ProductReleases_A_fkey" FOREIGN KEY ("A") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ProductReleases" ADD CONSTRAINT "_ProductReleases_B_fkey" FOREIGN KEY ("B") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_AchievementSetReleases" ADD CONSTRAINT "_AchievementSetReleases_A_fkey" FOREIGN KEY ("A") REFERENCES "AchievementSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_AchievementSetReleases" ADD CONSTRAINT "_AchievementSetReleases_B_fkey" FOREIGN KEY ("B") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written from here on: what schema.prisma can't express. Prisma's diff
-- doesn't see it, so later migrations won't try to drop it.

-- A buylist item hunts exactly one of a product or a release
ALTER TABLE "BuylistItem" ADD CONSTRAINT "BuylistItem_product_xor_release" CHECK (("productId" IS NULL) <> ("releaseId" IS NULL));

-- Only the backend's own connection reads these tables, so RLS goes on with
-- no policies. A loop rather than a list, so it also covers Prisma's join
-- tables and _prisma_migrations, which a shadow database doesn't have.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- Supabase grants its Data API roles every new public table; take that back.
-- Plain Postgres has neither role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
  END IF;
END $$;
