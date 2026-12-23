CREATE TABLE "record_changes" (
	"owner_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"collection" text NOT NULL,
	"record_id" uuid NOT NULL,
	"deleted" boolean NOT NULL,
	"previous" jsonb,
	"changed_at" timestamp with time zone NOT NULL,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_changes_owner_id_collection_record_id_revision_pk" PRIMARY KEY("owner_id","collection","record_id","revision")
);--> statement-breakpoint
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "client_conditions" DROP CONSTRAINT "client_conditions_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "client_goals" DROP CONSTRAINT "client_goals_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "client_medications" DROP CONSTRAINT "client_medications_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "client_recommendations" DROP CONSTRAINT "client_recommendations_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "meal_plans" DROP CONSTRAINT "meal_plans_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "measurements" DROP CONSTRAINT "measurements_client_id_clients_id_fk";--> statement-breakpoint
ALTER TABLE "plan_meal_items" DROP CONSTRAINT "plan_meal_items_plan_meal_id_plan_meals_id_fk";--> statement-breakpoint
ALTER TABLE "plan_meal_items" DROP CONSTRAINT "plan_meal_items_food_id_foods_id_fk";--> statement-breakpoint
ALTER TABLE "plan_meals" DROP CONSTRAINT "plan_meals_meal_plan_id_meal_plans_id_fk";--> statement-breakpoint
ALTER TABLE "plan_meals" DROP CONSTRAINT "plan_meals_meal_type_id_meal_types_id_fk";--> statement-breakpoint
ALTER TABLE "recipe_ingredients" DROP CONSTRAINT "recipe_ingredients_recipe_id_foods_id_fk";--> statement-breakpoint
ALTER TABLE "recipe_ingredients" DROP CONSTRAINT "recipe_ingredients_food_id_foods_id_fk";--> statement-breakpoint
DROP INDEX "client_goals_one_open_per_client";--> statement-breakpoint
DROP INDEX "clients_owner_id_idx";--> statement-breakpoint
DROP INDEX "foods_owner_id_idx";--> statement-breakpoint
DROP INDEX "meal_types_owner_id_idx";--> statement-breakpoint
DROP INDEX "plan_meals_plan_day_type_unique";--> statement-breakpoint
ALTER TABLE "plan_meals" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "plan_meal_items" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
UPDATE "plan_meals" SET "owner_id" = p."owner_id" FROM "meal_plans" p WHERE p."id" = "plan_meals"."meal_plan_id";--> statement-breakpoint
UPDATE "plan_meal_items" SET "owner_id" = m."owner_id" FROM "plan_meals" m WHERE m."id" = "plan_meal_items"."plan_meal_id";--> statement-breakpoint
UPDATE "recipe_ingredients" SET "owner_id" = f."owner_id" FROM "foods" f WHERE f."id" = "recipe_ingredients"."recipe_id";--> statement-breakpoint
ALTER TABLE "plan_meals" ALTER COLUMN "owner_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "plan_meal_items" ALTER COLUMN "owner_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ALTER COLUMN "owner_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_owner_id_id_unique" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "foods" ADD CONSTRAINT "foods_owner_id_id_unique" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "meal_plans" ADD CONSTRAINT "meal_plans_owner_id_id_unique" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "meal_types" ADD CONSTRAINT "meal_types_owner_id_id_unique" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "plan_meals" ADD CONSTRAINT "plan_meals_owner_id_id_unique" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "record_changes" ADD CONSTRAINT "record_changes_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "record_changes_owner_revision_idx" ON "record_changes" USING btree ("owner_id","revision");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_conditions" ADD CONSTRAINT "client_conditions_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_goals" ADD CONSTRAINT "client_goals_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_medications" ADD CONSTRAINT "client_medications_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_recommendations" ADD CONSTRAINT "client_recommendations_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_plans" ADD CONSTRAINT "meal_plans_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_owner_id_client_id_clients_owner_id_id_fk" FOREIGN KEY ("owner_id","client_id") REFERENCES "public"."clients"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_meal_items" ADD CONSTRAINT "plan_meal_items_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_meal_items" ADD CONSTRAINT "plan_meal_items_owner_id_plan_meal_id_plan_meals_owner_id_id_fk" FOREIGN KEY ("owner_id","plan_meal_id") REFERENCES "public"."plan_meals"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_meal_items" ADD CONSTRAINT "plan_meal_items_owner_id_food_id_foods_owner_id_id_fk" FOREIGN KEY ("owner_id","food_id") REFERENCES "public"."foods"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_meals" ADD CONSTRAINT "plan_meals_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_meals" ADD CONSTRAINT "plan_meals_owner_id_meal_plan_id_meal_plans_owner_id_id_fk" FOREIGN KEY ("owner_id","meal_plan_id") REFERENCES "public"."meal_plans"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_meals" ADD CONSTRAINT "plan_meals_owner_id_meal_type_id_meal_types_owner_id_id_fk" FOREIGN KEY ("owner_id","meal_type_id") REFERENCES "public"."meal_types"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_owner_id_recipe_id_foods_owner_id_id_fk" FOREIGN KEY ("owner_id","recipe_id") REFERENCES "public"."foods"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_owner_id_food_id_foods_owner_id_id_fk" FOREIGN KEY ("owner_id","food_id") REFERENCES "public"."foods"("owner_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_meals_plan_day_type_idx" ON "plan_meals" USING btree ("meal_plan_id","day_number","meal_type_id");
