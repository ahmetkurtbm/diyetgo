ALTER TABLE "record_changes" ADD COLUMN "touched" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "record_changes" ADD COLUMN "device" uuid;--> statement-breakpoint
CREATE INDEX "client_goals_owner_id_id_idx" ON "client_goals" USING btree ("owner_id","id");--> statement-breakpoint
CREATE INDEX "measurements_owner_id_id_idx" ON "measurements" USING btree ("owner_id","id");--> statement-breakpoint
CREATE INDEX "plan_meal_items_owner_id_id_idx" ON "plan_meal_items" USING btree ("owner_id","id");--> statement-breakpoint
CREATE INDEX "recipe_ingredients_owner_id_id_idx" ON "recipe_ingredients" USING btree ("owner_id","id");