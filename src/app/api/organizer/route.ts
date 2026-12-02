// Jeremy Luescher 12/01/2026
//
// API route that loads all organizer data in one request.
//   GET - returns every room, shelf, and item so the client can build
//         the full layout (rooms -> shelves -> items) in a single fetch
//
// Runs on Cloudflare via OpenNext; the D1 database is reached through the
// `DB` binding on the Cloudflare context.

import { getCloudflareContext } from "@opennextjs/cloudflare";

// Always run this route per request. The layout changes whenever items
// are added, moved, or removed, so Next.js must never cache this response.
export const dynamic = "force-dynamic";

/**
 * GET - load all organizer data
 *
 * Response shape:
 *   {
 *     rooms:   { id, name }[],
 *     shelves: { id, roomId, name, levels, slots }[],
 *     items:   { id, name, type, description, shelfId, level, slot }[]
 *   }
 *
 * The three lists are returned flat. The client links them together
 * through the foreign keys: shelf.roomId -> room.id and
 * item.shelfId -> shelf.id.
 *
 * Every list has a fixed sort order, so the UI shows rooms, shelves,
 * and items in the same order on every load.
 *
 *  200 { rooms, shelves, items } - data loaded
 *  500 { error }                 - unexpected database failure
 */
export async function GET() {
  try {
    const { env } = getCloudflareContext();
    const db = env.DB;

    // db.batch() sends all three queries to D1 in a single round trip
    // and runs them together as one transaction. That's faster than
    // three separate awaits, and it guarantees a consistent snapshot:
    // an item saved mid-load can't appear without its shelf.
    //
    // Results come back as an array in the same order as the queries.
    const [roomResult, shelfResult, itemResult] = await db.batch([
      // ---- Rooms ------------------------------------------------------
      // Sorted alphabetically by name.
      db.prepare(`
        SELECT id, name
        FROM rooms
        ORDER BY name, id
      `),

      // ---- Shelves ----------------------------------------------------
      // Column aliases (`AS roomId`) convert the database's snake_case
      // names to the camelCase the front end expects, so no mapping is
      // needed in JavaScript. `levels` and `slots` give each shelf's size.
      // Grouped by room, then alphabetical within each room.
      db.prepare(`
        SELECT id, room_id AS roomId, name, levels, slots
        FROM shelves
        ORDER BY room_id, name, id
      `),

      // ---- Items ------------------------------------------------------
      // COALESCE turns a NULL description into an empty string, so the
      // client always gets a string and never has to null-check it.
      // `level` and `slot` give each item's position on its shelf.
      // Grouped by shelf, then in physical order: level, then slot.
      db.prepare(`
        SELECT
          id,
          name,
          type,
          COALESCE(description, '') AS description,
          shelf_id AS shelfId,
          level,
          slot
        FROM items
        ORDER BY shelf_id, level, slot
      `),
    ]);

    // Each batch result holds its rows in `results`.
    const rooms = roomResult.results;
    const shelves = shelfResult.results;
    const items = itemResult.results;

    // Send all three lists together in one JSON object (status 200).
    return Response.json({ rooms, shelves, items });
  } catch (error) {
    // Log the full error server-side, but send the client only a
    // generic message so internal details aren't exposed.
    console.error("Failed to load organizer data:", error);

    return Response.json(
      { error: "Organizer data couldn't be loaded." },
      { status: 500 }
    );
  }
}