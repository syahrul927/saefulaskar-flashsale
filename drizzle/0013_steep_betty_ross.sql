ALTER TABLE "pg-drizzle_session_product" ADD COLUMN "item_group_id" integer;--> statement-breakpoint
ALTER TABLE "pg-drizzle_session_product" ADD COLUMN "product_name" text;--> statement-breakpoint
CREATE INDEX "session_product_session_group_idx" ON "pg-drizzle_session_product" USING btree ("session_id","item_group_id");