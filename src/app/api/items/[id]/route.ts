// Jeremy Luescher 12/01/2026
//
// API route for a single item: /api/items/[id]
//   DELETE - removes the item from the database
//   PUT    - replaces the item's editable fields (name, type, description,
//            shelf, and level/slot position on that shelf)
//
// Runs on Cloudflare via OpenNext; the D1 database is reached through the
// `DB` binding on the Cloudflare context.

import { getCloudflareContext } from "@opennextjs/cloudflare";

// Always run this route per request. Item data changes constantly, so
// Next.js must never cache or statically render these responses.
export const dynamic = "force-dynamic";

/**
 * DELETE /api/items/[id]
 *
 * Deletes one item by ID.
 *  200 { ok: true }  - item removed
 *  404 { error }     - no item with that ID (already deleted or never existed)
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

        // Parameterized query: the ID is bound, never concatenated into the
        // SQL string, which prevents SQL injection.
        const result = await env.DB
            .prepare("DELETE FROM items WHERE id = ?")
            .bind(id)
            .run();

        // D1 reports how many rows were affected. Zero means nothing matched
        // the ID, so report "not found" instead of a false success.
        if (result.meta.changes === 0) {
            return Response.json(
                { error: "That item no longer exists." },
                { status: 404 }
            );
        }

        return Response.json({ ok: true });
    } catch (error) {
        // Log the full error server-side, but send the client only a
        // generic message so internal details aren't exposed.
        console.error("Failed to remove item:", error);

        return Response.json(
            { error: "The item couldn't be removed." },
            { status: 500 }
        );
    }
}

/**
 * PUT /api/items/[id]
 *
 * Replaces an item's fields. Expects a JSON body shaped like:
 *   {
 *     name: string,        // required, not blank
 *     type: string,        // required, not blank
 *     description: string, // required, may be empty
 *     shelfId: string,     // required, not blank; must reference a saved shelf
 *     level: number,       // required integer; shelf row
 *     slot: number         // required integer; position within the level
 *   }
 *
 *  200 { ok: true }  - item updated
 *  400 { error }     - bad body, failed validation, position outside the
 *                      shelf, or unknown shelf
 *  404 { error }     - no item with that ID
 *  409 { error }     - another item already occupies that level/slot
 *  500 { error }     - unexpected database failure
 */
export async function PUT(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    // ---- 1. Parse the request body ------------------------------------
    // Typed as `unknown` because the client can send anything; every
    // field is checked below before it's trusted.
    let body: unknown;

    try {
        body = await request.json();
    } catch {
        // Body was missing or wasn't valid JSON.
        return Response.json(
            { error: "Send a valid JSON body." },
            { status: 400 }
        );
    }

    // ---- 2. Make sure the body is a plain object -----------------------
    // `typeof null` and `typeof []` are both "object" in JavaScript, so
    // those cases have to be ruled out explicitly.
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return Response.json(
            { error: "Send an item as a JSON object." },
            { status: 400 }
        );
    }

    // Pull out the fields we care about. They're still `unknown` here;
    // the checks below narrow each one to its real type.
    const { name, type, description, shelfId, level, slot } =
        body as Record<string, unknown>;

    // ---- 3. Validate fields --------------------------------------------
    // Each check returns its own message so the UI can tell the user
    // exactly what to fix.

    // Name must be a string with at least one non-space character.
    if (typeof name !== "string" || !name.trim()) {
        return Response.json(
            { error: "Enter an item name. Spaces alone don't count." },
            { status: 400 }
        );
    }

    // Level and slot must be whole numbers (rejects 1.5, "2", NaN, etc.).
    // Whether they actually fit on the shelf is enforced by the database
    // (see the "position outside shelf capacity" handler below).
    if (
        typeof level !== "number" ||
        !Number.isInteger(level) ||
        typeof slot !== "number" ||
        !Number.isInteger(slot)
    ) {
        return Response.json(
            { error: "Choose a whole-number level and position." },
            { status: 400 }
        );
    }

    // Type and shelfId must be non-blank strings. Description must be a
    // string but may be empty, since a description is optional content.
    if (
        typeof type !== "string" ||
        !type.trim() ||
        typeof shelfId !== "string" ||
        !shelfId.trim() ||
        typeof description !== "string"
    ) {
        return Response.json(
            { error: "Provide an item type, shelf ID, and description text." },
            { status: 400 }
        );
    }

    // ---- 4. Write the update -------------------------------------------
    try {
        const { id } = await params;
        const { env } = getCloudflareContext();

        // Overwrite all editable columns in one statement. Values are
        // bound in the same order as the `?` placeholders.
        const result = await env.DB
            .prepare(`
                UPDATE items
                SET name = ?, type = ?, description = ?,
                    shelf_id = ?, level = ?, slot = ?
                WHERE id = ?
            `)
            .bind(
                name.trim(),        // stored without stray leading/trailing spaces
                type,
                description.trim(),
                shelfId,
                level,
                slot,
                id                  // WHERE id = ?
            )
            .run();

        // No rows changed means no item has this ID.
        if (result.meta.changes === 0) {
            return Response.json(
                { error: "That item no longer exists." },
                { status: 404 }
            );
        }

        return Response.json({ ok: true });
    } catch (error) {
        // ---- 5. Translate database constraint errors ---------------------
        // D1/SQLite rejects bad writes with error messages. Known
        // constraint failures are matched by text and turned into
        // friendly 4xx responses; anything else is a real 500.
        const message = error instanceof Error ? error.message : String(error);

        // UNIQUE constraint: another item already holds this
        // shelf/level/slot position.
        if (message.includes("UNIQUE")) {
            return Response.json(
                { error: "That position is occupied. Choose an open position." },
                { status: 409 }
            );
        }

        // Custom error raised by a database trigger when level/slot falls
        // outside the shelf's configured dimensions. This text must match
        // the trigger's RAISE message exactly.
        if (message.includes("position outside shelf capacity")) {
            return Response.json(
                { error: "Choose a level and position inside this shelf." },
                { status: 400 }
            );
        }

        // FOREIGN KEY constraint: shelfId doesn't match any saved shelf.
        if (message.includes("FOREIGN KEY")) {
            return Response.json(
                { error: "That shelf isn't saved yet." },
                { status: 400 }
            );
        }

        // Unexpected failure: log details for debugging, return a
        // generic message to the client.
        console.error("Failed to update item:", error);

        return Response.json(
            { error: "The item couldn't be saved." },
            { status: 500 }
        );
    }
}