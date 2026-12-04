ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "pin_reset_token" text;
--> statement-breakpoint
ALTER TABLE "participants" ADD COLUMN IF NOT EXISTS "pin_reset_expires_at" timestamp with time zone;
