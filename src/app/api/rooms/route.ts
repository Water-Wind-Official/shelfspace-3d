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
            { error: "Send a room as a JSON object." },
            { status: 400 }
        );
    }

    const { id, name } = body as Record<string, unknown>;

    if (typeof id !== "string" || !id.trim()) {
        return Response.json(
            { error: "Provide a room ID." },
            { status: 400 }
        );
    }

    if (typeof name !== "string" || !name.trim()) {
        return Response.json(
            { error: "Give the room a name. Spaces alone don't count." },
            { status: 400 }
        );
    }

    try {
        const { env } = getCloudflareContext();

        await env.DB
            .prepare("INSERT INTO rooms (id, name) VALUES (?, ?)")
            .bind(id, name.trim())
            .run();

        return Response.json({ ok: true }, { status: 201 });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("UNIQUE")) {
            return Response.json(
                { error: "That room name is already in use." },
                { status: 409 }
            );
        }

        console.error("Failed to save room:", error);

        return Response.json(
            { error: "The room couldn't be saved." },
            { status: 500 }
        );
    }
}