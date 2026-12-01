import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { env } = getCloudflareContext();
    const db = env.DB;

    const { results: rooms } = await db
      .prepare("SELECT id, name FROM rooms")
      .all();

    const { results: shelves } = await db
      .prepare(`
        SELECT id, room_id AS roomId, name, levels, slots
        FROM shelves
      `)
      .all();

    const { results: items } = await db
      .prepare(`
        SELECT
          id,
          name,
          type,
          COALESCE(description, '') AS description,
          shelf_id AS shelfId,
          level,
          slot
        FROM items
      `)
      .all();

    return Response.json({ rooms, shelves, items });
  } catch (error) {
    console.error("Failed to load organizer data:", error);

    return Response.json(
      { error: "Organizer data couldn't be loaded." },
      { status: 500 }
    );
  }
}