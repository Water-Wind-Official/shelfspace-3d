import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

export async function DELETE(
    _request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const { env } = getCloudflareContext();

        const result = await env.DB
            .prepare("DELETE FROM items WHERE id = ?")
            .bind(id)
            .run();

        if (result.meta.changes === 0) {
            return Response.json(
                { error: "That item no longer exists." },
                { status: 404 }
            );
        }

        return Response.json({ ok: true });
    } catch (error) {
        console.error("Failed to remove item:", error);

        return Response.json(
            { error: "The item couldn't be removed." },
            { status: 500 }
        );
    }
}

export async function PUT(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    let body: unknown;

    try {
        body = await request.json();
    } catch {
        return Response.json(
            { error: "Send a valid JSON body." },
            { status: 400 }
        );
    }

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return Response.json(
            { error: "Send an item as a JSON object." },
            { status: 400 }
        );
    }

    const { name, type, description, shelfId, level, slot } =
        body as Record<string, unknown>;

    if (typeof name !== "string" || !name.trim()) {
        return Response.json(
            { error: "Enter an item name. Spaces alone don't count." },
            { status: 400 }
        );
    }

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

    try {
        const { id } = await params;
        const { env } = getCloudflareContext();

        const result = await env.DB
            .prepare(`
                UPDATE items
                SET name = ?, type = ?, description = ?,
                    shelf_id = ?, level = ?, slot = ?
                WHERE id = ?
            `)
            .bind(
                name.trim(),
                type,
                description.trim(),
                shelfId,
                level,
                slot,
                id
            )
            .run();

        if (result.meta.changes === 0) {
            return Response.json(
                { error: "That item no longer exists." },
                { status: 404 }
            );
        }

        return Response.json({ ok: true });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("UNIQUE")) {
            return Response.json(
                { error: "That position is occupied. Choose an open position." },
                { status: 409 }
            );
        }

        if (message.includes("position outside shelf capacity")) {
            return Response.json(
                { error: "Choose a level and position inside this shelf." },
                { status: 400 }
            );
        }

        if (message.includes("FOREIGN KEY")) {
            return Response.json(
                { error: "That shelf isn't saved yet." },
                { status: 400 }
            );
        }

        console.error("Failed to update item:", error);

        return Response.json(
            { error: "The item couldn't be saved." },
            { status: 500 }
        );
    }
}