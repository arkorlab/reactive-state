CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`can_edit` integer NOT NULL,
	CONSTRAINT "memberships_project_id_length" CHECK(length("memberships"."project_id") <= 64),
	CONSTRAINT "memberships_user_id_length" CHECK(length("memberships"."user_id") <= 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_project_user` ON `memberships` (`project_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `project_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`memo` text NOT NULL,
	CONSTRAINT "project_notes_project_id_length" CHECK(length("project_notes"."project_id") <= 64),
	CONSTRAINT "project_notes_user_id_length" CHECK(length("project_notes"."user_id") <= 64),
	CONSTRAINT "project_notes_memo_length" CHECK(length("project_notes"."memo") <= 2000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `project_notes_project_user` ON `project_notes` (`project_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`published` integer NOT NULL,
	`internal_note` text NOT NULL,
	CONSTRAINT "projects_owner_id_length" CHECK(length("projects"."owner_id") <= 64),
	CONSTRAINT "projects_title_length" CHECK(length("projects"."title") <= 200),
	CONSTRAINT "projects_internal_note_length" CHECK(length("projects"."internal_note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE `todos` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`completed` integer NOT NULL,
	`estimate` integer NOT NULL,
	CONSTRAINT "todos_project_id_length" CHECK(length("todos"."project_id") <= 64),
	CONSTRAINT "todos_title_length" CHECK(length("todos"."title") <= 200),
	CONSTRAINT "todos_estimate_range" CHECK("todos"."estimate" BETWEEN 0 AND 1000000)
);
--> statement-breakpoint
CREATE INDEX `todos_project` ON `todos` (`project_id`);