CREATE TABLE "ai_usage" (
	"auth_id" text NOT NULL,
	"month" text NOT NULL,
	"used" integer NOT NULL,
	CONSTRAINT "ai_usage_auth_id_month_pk" PRIMARY KEY("auth_id","month")
);
