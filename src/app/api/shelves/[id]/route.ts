// Jeremy Luescher 12/01/2026
//
// API route for a single shelf: /api/shelves/[id]
//   DELETE - removes an empty shelf
//
// A shelf can only be removed when no items are on it. The page already
// blocks this in the UI, but the server checks too so the rule can't be
// bypassed and items are never left pointing at a missing shelf.
//
// Runs on Cloudflare via OpenNext; the D1 database is reached through the
// `DB` binding on the Cloudflare context.

import { getCloudflareContext } from "@opennextjs/cloudflare";

// Always run this route per request; never cache the response.
export const dynamic = "force-dynamic";

/**
 * DELETE /api/shelves/[id]
 *
 * Deletes one shelf by ID, only if it has no items.
 *  200 { ok: true }  - shelf removed
 *  404 { error }     - no shelf with that ID
 *  409 { error }     - the shelf still has items on it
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

        // Delete only if no item references this shelf. Doing the check
        // and the delete in one statement means an item added at the same
        // moment can't slip in between them.
        const result = await db
            .prepare(`
                DELETE FROM shelves
                WHERE id = ?
                  AND NOT EXISTS (SELECT 1 FROM items WHERE shelf_id = ?)
            `)
            .bind(id, id)
            .run();

        if (result.meta.changes > 0) {
            return Response.json({ ok: true });
        }

        // Nothing was deleted. Find out whether the shelf is missing or
        // just not empty, so the user gets the right message.
        const shelf = await db
            .prepare("SELECT 1 FROM shelves WHERE id = ?")
            .bind(id)
            .first();

        if (!shelf) {
            return Response.json(
                { error: "That shelf no longer exists." },
                { status: 404 }
            );
        }

        return Response.json(
            { error: "Remove the items on this shelf first." },
            { status: 409 }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        // FOREIGN KEY constraint: something still references this shelf.
        // (A backup for the NOT EXISTS check above.)
        if (message.includes("FOREIGN KEY")) {
            return Response.json(
                { error: "Remove the items on this shelf first." },
                { status: 409 }
            );
        }

        // Unexpected failure: log details for debugging, return a
        // generic message to the client.
        console.error("Failed to remove shelf:", error);

        return Response.json(
            { error: "The shelf couldn't be removed." },
            { status: 500 }
        );
    }
}