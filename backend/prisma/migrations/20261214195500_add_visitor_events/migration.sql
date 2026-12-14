CREATE TABLE "VisitorEvent" (
    "id" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "pageUrl" TEXT,
    "pageTitle" TEXT,
    "metadata" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitorEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VisitorEvent_visitorId_occurredAt_idx" ON "VisitorEvent"("visitorId", "occurredAt" DESC);
CREATE INDEX "VisitorEvent_type_occurredAt_idx" ON "VisitorEvent"("type", "occurredAt" DESC);

ALTER TABLE "VisitorEvent"
  ADD CONSTRAINT "VisitorEvent_visitorId_fkey"
  FOREIGN KEY ("visitorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
