-- ShelfSpace 3D: D1 (SQLite) schema matching the current prototype's data model
-- Room -> Shelf -> Item; an item's address is (shelf_id, level, slot), zero-based like the app.
-- D1 enforces foreign keys by default; PRAGMA foreign_keys is not needed (and cannot be changed in D1).

CREATE TABLE rooms (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0)
);
CREATE UNIQUE INDEX rooms_name_unique ON rooms (name COLLATE NOCASE);

CREATE TABLE shelves (
  id      TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),          -- room cannot be deleted while it has shelves
  name    TEXT NOT NULL CHECK (length(trim(name)) > 0),
  levels  INTEGER NOT NULL CHECK (levels >= 1),
  slots   INTEGER NOT NULL CHECK (slots  >= 1)         -- positions per level
);
CREATE UNIQUE INDEX shelves_name_per_room ON shelves (room_id, name COLLATE NOCASE);

CREATE TABLE items (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  type        TEXT NOT NULL CHECK (type IN ('Book','Gemstone','Painting','Model','Other')),
  description TEXT,
  shelf_id    TEXT NOT NULL REFERENCES shelves(id),    -- shelf cannot be deleted while it holds items
  level       INTEGER NOT NULL CHECK (level >= 0),     -- zero-based; UI shows level + 1
  slot        INTEGER NOT NULL CHECK (slot  >= 0),
  UNIQUE (shelf_id, level, slot)                       -- one item per position, even under concurrent writes
);
CREATE INDEX items_by_name ON items (name COLLATE NOCASE);

-- level/slot must fall inside the destination shelf (cross-table rule, so a trigger)
CREATE TRIGGER items_within_shelf_insert BEFORE INSERT ON items
WHEN NEW.level >= (SELECT levels FROM shelves WHERE id = NEW.shelf_id)
  OR NEW.slot  >= (SELECT slots  FROM shelves WHERE id = NEW.shelf_id)
BEGIN SELECT RAISE(ABORT, 'position outside shelf capacity'); END;

CREATE TRIGGER items_within_shelf_update BEFORE UPDATE OF shelf_id, level, slot ON items
WHEN NEW.level >= (SELECT levels FROM shelves WHERE id = NEW.shelf_id)
  OR NEW.slot  >= (SELECT slots  FROM shelves WHERE id = NEW.shelf_id)
BEGIN SELECT RAISE(ABORT, 'position outside shelf capacity'); END;

-- capacity changes must not strand existing items
CREATE TRIGGER shelves_capacity_guard BEFORE UPDATE OF levels, slots ON shelves
WHEN EXISTS (SELECT 1 FROM items WHERE shelf_id = NEW.id AND (level >= NEW.levels OR slot >= NEW.slots))
BEGIN SELECT RAISE(ABORT, 'shelf capacity would exclude existing items'); END;
