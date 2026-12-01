ALTER TABLE agenda_versions ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX agenda_versions_owner_sealed_seq ON agenda_versions (owner, sealed, seq);
--> statement-breakpoint
CREATE TABLE agenda_vaults (
  owner TEXT PRIMARY KEY,
  config TEXT NOT NULL,
  proof_hash TEXT NOT NULL,
  epoch INTEGER NOT NULL DEFAULT 1,
  ready INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE agenda_devices (
  token_hash TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  epoch INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX agenda_devices_owner ON agenda_devices (owner);
