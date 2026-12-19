CREATE TABLE `counters` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`count` integer NOT NULL,
	CONSTRAINT "counters_owner_id_length" CHECK(length("counters"."owner_id") <= 64),
	CONSTRAINT "counters_title_length" CHECK(length("counters"."title") <= 200),
	CONSTRAINT "counters_count_range" CHECK("counters"."count" BETWEEN -1000000 AND 1000000)
);
--> statement-breakpoint
CREATE TABLE `editors` (
	`id` text PRIMARY KEY NOT NULL,
	`bob` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `todos` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`completed` integer NOT NULL,
	CONSTRAINT "todos_owner_id_length" CHECK(length("todos"."owner_id") <= 64),
	CONSTRAINT "todos_title_length" CHECK(length("todos"."title") <= 200)
);
