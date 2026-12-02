// Jeremy Luescher 12/01/2026
//
// API route for a single room: /api/rooms/[id]
//   DELETE - removes an empty room
//
// A room can only be removed when no shelves are in it. The page already
// blocks this in the UI, but the server checks too so the rule can't be
// bypassed and shelves are never left pointing at a missing room.
//
// Runs on Cloudflare via OpenNext; the D1 database is reached through the
// `DB` binding on the Cloudflare context.

import { getCloudflareContext } from "@opennextjs/cloudflare";

// Always run this route per request; never cache the response.
export const dynamic = "force-dynamic";

/**
 * DELETE /api/rooms/[id]
 *
 * Deletes one room by ID, only if it has no shelves.
 *  200 { ok: true }  - room removed
 *  404 { error }     - no room with that ID
 *  409 { error }     - the room still has shelves in it
 *  500 { error }     - unexpected database failure
 */
export async function DELETE(
    _request: Request, // Unused; the ID comes from the URL, not the body.
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        // In Next.js 15+, route params are delivered as a Promise.
        const { id } = await params;
        const { env } = getCloudflareContext();
        const db = env.DB;

        // Delete only if no shelf references this room. Doing the check
        // and the delete in one statement means a shelf added at the same
        // moment can't slip in between them.
        const result = await db
            .prepare(`
                DELETE FROM rooms
                WHERE id = ?
                  AND NOT EXISTS (SELECT 1 FROM shelves WHERE room_id = ?)
            `)
            .bind(id, id)
            .run();

        if (result.meta.changes > 0) {
            return Response.json({ ok: true });
        }

        // Nothing was deleted. Find out whether the room is missing or
        // just not empty, so the user gets the right message.
        const room = await db
            .prepare("SELECT 1 FROM rooms WHERE id = ?")
            .bind(id)
            .first();

        if (!room) {
            return Response.json(
                { error: "That room no longer exists." },
                { status: 404 }
            );
        }

        return Response.json(
            { error: "Remove the shelves in this room first." },
            { status: 409 }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // FOREIGN KEY constraint: something still references this room.
        // (A backup for the NOT EXISTS check above.)
        if (message.includes("FOREIGN KEY")) {
            return Response.json(
                { error: "Remove the shelves in this room first." },
                { status: 409 }
            );
        }

        // Unexpected failure: log details for debugging, return a
        // generic message to the client.
        console.error("Failed to remove room:", error);

        return Response.json(
            { error: "The room couldn't be removed." },
            { status: 500 }
        );
    }
}