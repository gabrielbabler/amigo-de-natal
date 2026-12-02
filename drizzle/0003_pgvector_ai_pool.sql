CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
ALTER TABLE "participants" ALTER COLUMN "vip_unlocked" SET DEFAULT true;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tag_embeddings" (
	"tags_key" text PRIMARY KEY NOT NULL,
	"embedding" vector(768) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_template_pool" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"generation_type" "ai_generation_type" NOT NULL,
	"mode" "group_mode" NOT NULL,
	"tags_key" text NOT NULL,
	"normalized_tags" text[] NOT NULL,
	"embedding" vector(768) NOT NULL,
	"model" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_template_pool_lookup_idx" ON "ai_template_pool" USING btree ("generation_type","mode","tags_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_template_pool_embedding_idx" ON "ai_template_pool" USING hnsw ("embedding" vector_cosine_ops);
--> statement-breakpoint
ALTER TABLE "ai_generations" ADD COLUMN IF NOT EXISTS "template_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_generations" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'gemini_live' NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_generations" ADD COLUMN IF NOT EXISTS "similarity_score" real;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_template_id_ai_template_pool_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."ai_template_pool"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_generations_group_template_idx" ON "ai_generations" USING btree ("group_id","template_id");
