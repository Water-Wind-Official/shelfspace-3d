import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

export async function DELETE(
    _request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;
        const { env } = getCloudflareContext();
        const db = env.DB;

        const result = await db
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