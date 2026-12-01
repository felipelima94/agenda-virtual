CREATE TABLE agenda_versions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  UNIQUE (owner, id)
);
--> statement-breakpoint
CREATE INDEX agenda_versions_owner_seq ON agenda_versions (owner, seq);
