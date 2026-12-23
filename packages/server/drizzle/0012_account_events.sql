CREATE TABLE "account_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_id" text NOT NULL,
	"event" text NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_events_event" CHECK ("account_events"."event" in ('terms_accepted', 'data_copied', 'data_imported', 'client_erased', 'data_erased'))
);
--> statement-breakpoint
CREATE INDEX "account_events_auth_id_created_at_idx" ON "account_events" USING btree ("auth_id","created_at");