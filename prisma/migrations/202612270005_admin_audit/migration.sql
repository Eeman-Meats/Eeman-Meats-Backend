CREATE TABLE "eeman_api"."AdminAudit" (
 "id" UUID NOT NULL, "actorId" UUID NOT NULL, "action" VARCHAR(60) NOT NULL,
 "targetId" VARCHAR(80) NOT NULL, "before" JSONB, "after" JSONB,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "AdminAudit_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "AdminAudit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "eeman_api"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AdminAudit_createdAt_actorId_idx" ON "eeman_api"."AdminAudit"("createdAt", "actorId");
