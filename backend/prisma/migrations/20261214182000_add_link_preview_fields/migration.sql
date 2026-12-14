-- Add link preview metadata used by direct and group messages.
ALTER TABLE "Message" ADD COLUMN "linkPreview" JSONB;
ALTER TABLE "GroupMessage" ADD COLUMN "linkPreview" JSONB;
