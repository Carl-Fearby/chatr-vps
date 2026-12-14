ALTER TABLE "User"
  ADD COLUMN "visitorAssignedToId" TEXT,
  ADD COLUMN "visitorStatus" TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN "visitorTags" JSONB;

CREATE TABLE "VisitorNote" (
  "id" TEXT NOT NULL,
  "visitorId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VisitorNote_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VisitorNote_visitorId_createdAt_idx" ON "VisitorNote"("visitorId", "createdAt" DESC);
ALTER TABLE "User" ADD CONSTRAINT "User_visitorAssignedToId_fkey" FOREIGN KEY ("visitorAssignedToId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "VisitorNote" ADD CONSTRAINT "VisitorNote_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VisitorNote" ADD CONSTRAINT "VisitorNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
