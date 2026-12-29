CREATE TABLE tp_workspaces (
  owner TEXT PRIMARY KEY NOT NULL,
  version INTEGER NOT NULL CHECK(version > 0),
  data TEXT NOT NULL CHECK(json_valid(data)),
  updated INTEGER NOT NULL
);
