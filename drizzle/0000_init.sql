CREATE TABLE "cache_entries" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "holdings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"symbol" varchar(20) NOT NULL,
	"name" varchar(200) DEFAULT '' NOT NULL,
	"shares" numeric(20, 8) NOT NULL,
	"avg_cost" numeric(20, 6) NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "limit_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"symbol" varchar(20) NOT NULL,
	"name" varchar(200) DEFAULT '' NOT NULL,
	"trade_type" varchar(4) NOT NULL,
	"shares" numeric(20, 8) NOT NULL,
	"limit_price" numeric(20, 6) NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"reserved_amount" numeric(20, 2),
	"status" varchar(10) DEFAULT 'PENDING' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"filled_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"checked_through" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "portfolio_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"cash" numeric(20, 2) NOT NULL,
	"reserved" numeric(20, 2) DEFAULT '0' NOT NULL,
	"allocated" numeric(20, 2) DEFAULT '0' NOT NULL,
	"holdings_value" numeric(20, 2) NOT NULL,
	"cost_basis" numeric(20, 2) DEFAULT '0' NOT NULL,
	"total_value" numeric(20, 2) NOT NULL,
	"contributed" numeric(20, 2) NOT NULL,
	"prices_missing" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"symbol" varchar(20) NOT NULL,
	"condition" varchar(10) NOT NULL,
	"target_price" numeric(20, 6) NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"triggered" boolean DEFAULT false NOT NULL,
	"triggered_at" timestamp with time zone,
	"triggered_price" numeric(20, 6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"user_agent" varchar(200) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "throttles" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"symbol" varchar(20) NOT NULL,
	"name" varchar(200) DEFAULT '' NOT NULL,
	"trade_type" varchar(4) NOT NULL,
	"shares" numeric(20, 8) NOT NULL,
	"price" numeric(20, 6) NOT NULL,
	"total" numeric(20, 2) NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"settled_amount" numeric(20, 2),
	"settled_currency" varchar(3) DEFAULT '' NOT NULL,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"notify_price_alerts" boolean DEFAULT true NOT NULL,
	"notify_trade_confirmations" boolean DEFAULT true NOT NULL,
	"notify_weekly_report" boolean DEFAULT false NOT NULL,
	"notify_market_news" boolean DEFAULT true NOT NULL,
	"default_order_type" varchar(10) DEFAULT 'MARKET' NOT NULL,
	"confirm_trades" boolean DEFAULT true NOT NULL,
	"show_profit_loss" boolean DEFAULT true NOT NULL,
	"compact_mode" boolean DEFAULT false NOT NULL,
	"theme" varchar(10) DEFAULT 'DARK' NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"market" varchar(10) DEFAULT 'US' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"username" varchar(30) NOT NULL,
	"email" varchar(254) NOT NULL,
	"password_hash" text NOT NULL,
	"is_email_verified" boolean DEFAULT false NOT NULL,
	"email_verification_token_hash" text,
	"email_verification_sent_at" timestamp with time zone,
	"password_reset_token_hash" text,
	"password_reset_sent_at" timestamp with time zone,
	"password_changed_at" timestamp with time zone,
	"buying_power" numeric(20, 2) DEFAULT '100000.00' NOT NULL,
	"initial_balance" numeric(20, 2) DEFAULT '100000.00' NOT NULL,
	"last_reset_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "watchlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"symbol" varchar(20) NOT NULL,
	"name" varchar(200) DEFAULT '' NOT NULL,
	"starred" boolean DEFAULT false NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "limit_orders" ADD CONSTRAINT "limit_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_snapshots" ADD CONSTRAINT "portfolio_snapshots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trades" ADD CONSTRAINT "trades_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist" ADD CONSTRAINT "watchlist_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cache_entries_expires_idx" ON "cache_entries" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "holdings_user_symbol_uq" ON "holdings" USING btree ("user_id","symbol");--> statement-breakpoint
CREATE INDEX "limit_orders_user_idx" ON "limit_orders" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "limit_orders_status_idx" ON "limit_orders" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "snapshots_user_date_uq" ON "portfolio_snapshots" USING btree ("user_id","date");--> statement-breakpoint
CREATE INDEX "snapshots_date_idx" ON "portfolio_snapshots" USING btree ("date");--> statement-breakpoint
CREATE INDEX "price_alerts_user_idx" ON "price_alerts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "trades_user_time_idx" ON "trades" USING btree ("user_id","executed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "watchlist_user_symbol_uq" ON "watchlist" USING btree ("user_id","symbol");