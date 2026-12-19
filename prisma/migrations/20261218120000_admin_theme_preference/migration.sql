CREATE TABLE "AdminThemePreference" (
    "actorId" VARCHAR(200) NOT NULL,
    "themeId" VARCHAR(64) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AdminThemePreference_pkey" PRIMARY KEY ("actorId")
);
