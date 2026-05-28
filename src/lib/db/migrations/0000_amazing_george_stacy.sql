CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `calendar_block` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`spot_id` text NOT NULL,
	`match_score_id` text,
	`start_time` integer NOT NULL,
	`end_time` integer NOT NULL,
	`status` text NOT NULL,
	`locked_by_user` integer DEFAULT false NOT NULL,
	`google_event_id` text,
	`google_calendar_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`match_score_id`) REFERENCES `match_score`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_block_user_start` ON `calendar_block` (`user_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `conditions_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`spot_id` text,
	`data` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_profile_user` ON `conditions_profile` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_profile_spot` ON `conditions_profile` (`spot_id`);--> statement-breakpoint
CREATE TABLE `forecast_snapshot` (
	`id` text PRIMARY KEY NOT NULL,
	`spot_id` text NOT NULL,
	`source` text NOT NULL,
	`valid_at` integer NOT NULL,
	`swell_height_m` real,
	`swell_period_s` real,
	`swell_direction_deg` real,
	`wind_wave_height_m` real,
	`wind_speed_kts` real,
	`wind_direction_deg` real,
	`tide_height_m` real,
	`tide_state` text,
	`swell_energy_kjm2` real,
	`raw_payload` text,
	`fetched_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_snapshot_spot_valid` ON `forecast_snapshot` (`spot_id`,`valid_at`);--> statement-breakpoint
CREATE INDEX `idx_snapshot_spot_source` ON `forecast_snapshot` (`spot_id`,`source`);--> statement-breakpoint
CREATE TABLE `match_score` (
	`id` text PRIMARY KEY NOT NULL,
	`spot_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`forecast_snapshot_id` text,
	`slot_start` integer NOT NULL,
	`slot_end` integer NOT NULL,
	`status` text NOT NULL,
	`score` integer NOT NULL,
	`reasoning` text,
	`computed_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `conditions_profile`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`forecast_snapshot_id`) REFERENCES `forecast_snapshot`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_score_spot_slot` ON `match_score` (`spot_id`,`slot_start`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE TABLE `spot` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`timezone` text,
	`coast_facing_deg` real,
	`is_area` integer DEFAULT false NOT NULL,
	`area_spot_id` text,
	`priority` text DEFAULT 'favorite' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`area_spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`area_spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_spot_user` ON `spot` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_spot_area` ON `spot` (`area_spot_id`);--> statement-breakpoint
CREATE TABLE `sun_time` (
	`id` text PRIMARY KEY NOT NULL,
	`spot_id` text NOT NULL,
	`date` integer NOT NULL,
	`sunrise_utc` integer NOT NULL,
	`sunset_utc` integer NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`spot_id`) REFERENCES `spot`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_sun_time_spot_date` ON `sun_time` (`spot_id`,`date`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`image` text,
	`email_verified` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `user_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`default_calendar_id` text,
	`forecast_horizon_days` integer DEFAULT 14 NOT NULL,
	`locale` text DEFAULT 'de' NOT NULL,
	`auto_sync_enabled` integer DEFAULT false NOT NULL,
	`auto_sync_interval_hours` integer DEFAULT 3 NOT NULL,
	`last_auto_sync_at` integer,
	`max_sessions_per_day` integer DEFAULT 2 NOT NULL,
	`session_duration_minutes` integer DEFAULT 120 NOT NULL,
	`onboarding_completed_at` integer,
	`time_windows` text,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
