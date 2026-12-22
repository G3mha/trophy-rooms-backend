-- Name, bio, picture and social handles move to a record of their own, one per
-- login, which Shiny Radar shares. This only adds and copies: the old columns
-- and "UserSocialLink" stay until the code that reads them is gone.

-- CreateTable
CREATE TABLE "SharedProfile" (
    "supabaseId" TEXT NOT NULL,
    "name" TEXT,
    "bio" TEXT,
    "avatarPath" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharedProfile_pkey" PRIMARY KEY ("supabaseId")
);

-- CreateTable
CREATE TABLE "SharedProfileLink" (
    "id" TEXT NOT NULL,
    "supabaseId" TEXT NOT NULL,
    "network" "SocialNetwork" NOT NULL,
    "handle" TEXT NOT NULL,

    CONSTRAINT "SharedProfileLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SharedProfileLink_supabaseId_network_key" ON "SharedProfileLink"("supabaseId", "network");

-- Copied before the foreign key below, which needs a profile for every user
INSERT INTO "SharedProfile" ("supabaseId", "name", "bio", "avatarPath", "createdAt", "updatedAt")
SELECT "supabaseId", "name", "bio", "avatarPath", "createdAt", "updatedAt" FROM "User";

INSERT INTO "SharedProfileLink" ("id", "supabaseId", "network", "handle")
SELECT link."id", person."supabaseId", link."network", link."handle"
FROM "UserSocialLink" link JOIN "User" person ON person."id" = link."userId";

-- AddForeignKey
ALTER TABLE "SharedProfileLink" ADD CONSTRAINT "SharedProfileLink_supabaseId_fkey" FOREIGN KEY ("supabaseId") REFERENCES "SharedProfile"("supabaseId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_supabaseId_fkey" FOREIGN KEY ("supabaseId") REFERENCES "SharedProfile"("supabaseId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Like every table (0_baseline): only the backend's own connection reads them,
-- so RLS goes on with no policies, and Supabase's Data API roles lose the
-- grants it gives new tables. Plain Postgres has neither role.
ALTER TABLE "SharedProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SharedProfileLink" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "SharedProfile", "SharedProfileLink" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "SharedProfile", "SharedProfileLink" FROM authenticated;
  END IF;
END $$;
