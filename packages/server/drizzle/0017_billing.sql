CREATE TABLE "billing" (
	"auth_id" text PRIMARY KEY NOT NULL,
	"reference" text NOT NULL,
	"package" text NOT NULL,
	"status" text NOT NULL,
	"sandbox" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_cancellations" (
	"reference" text PRIMARY KEY NOT NULL,
	"auth_id" text NOT NULL,
	"sandbox" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_id" text NOT NULL,
	"package" text NOT NULL,
	"token" text NOT NULL,
	"html" text,
	"expires_at" timestamp with time zone NOT NULL,
	"abandoned" boolean DEFAULT false NOT NULL,
	"sandbox" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "billing_checkouts_auth_id_idx" ON "billing_checkouts" USING btree ("auth_id");