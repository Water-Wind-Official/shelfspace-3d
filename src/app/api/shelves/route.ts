import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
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
            { error: "Send a shelf as a JSON object." },
            { status: 400 }
        );
    }

    const { id, roomId, name, levels, slots } =
        body as Record<string, unknown>;

    if (
        typeof id !== "string" ||
        !id.trim() ||
        typeof roomId !== "string" ||
        !roomId.trim()
    ) {
        return Response.json(
            { error: "Provide a shelf ID and room ID." },
            { status: 400 }
        );
    }

    if (typeof name !== "string" || !name.trim()) {
        return Response.json(
            { error: "Give the shelf a name. Spaces alone don't count." },
            { status: 400 }
        );
    }

    if (
        typeof levels !== "number" ||
        !Number.isInteger(levels) ||
        levels < 1 ||
        levels > 6 ||
        typeof slots !== "number" ||
        !Number.isInteger(slots) ||
        slots < 1 ||
        slots > 8
    ) {
        return Response.json(
            { error: "Use 1 to 6 levels and 1 to 8 positions per level." },
            { status: 400 }
        );
    }

    try {
        const { env } = getCloudflareContext();

        await env.DB
            .prepare(`
                INSERT INTO shelves (id, room_id, name, levels, slots)
                VALUES (?, ?, ?, ?, ?)
            `)
            .bind(id, roomId, name.trim(), levels, slots)
            .run();

        return Response.json({ ok: true }, { status: 201 });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("UNIQUE")) {
            return Response.json(
                { error: "That shelf name is already in this room." },
                { status: 409 }
            );
        }

        if (message.includes("FOREIGN KEY")) {
            return Response.json(
                { error: "That room isn't saved yet." },
                { status: 400 }
            );
        }

        console.error("Failed to save shelf:", error);

        return Response.json(
            { error: "The shelf couldn't be saved." },
            { status: 500 }
        );
    }
}