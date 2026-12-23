-- Mevcut hesaplar: örnek hesap yerel deneme hesabına ('demo'), diğerleri kendi kimliğine bağlanır.
ALTER TABLE "users" ADD COLUMN "auth_id" text;--> statement-breakpoint
UPDATE "users" SET "auth_id" = CASE WHEN "id" = '0000000a-0000-4000-8000-000000000001' THEN 'demo' ELSE "id"::text END;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "auth_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_auth_id_unique" UNIQUE("auth_id");
