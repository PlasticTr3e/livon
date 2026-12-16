import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/auth";
import { isDeveloper } from "@/lib/permissions";
import { ok, notFound, internalError } from "@/lib/api-response";

/**
 * @swagger
 * /api/news/{id}/history:
 *   get:
 *     summary: Ambil riwayat perubahan berita (khusus admin)
 *     tags: [News]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Riwayat perubahan berita berhasil diambil }
 *       401: { description: Autentikasi diperlukan }
 *       403: { description: Akses ditolak }
 *       404: { description: Berita tidak ditemukan }
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser || !isDeveloper(authUser.role)) {
      return NextResponse.json(
        {
          success: false,
          message: authUser
            ? "Akses ditolak. Hanya admin yang dapat melihat riwayat perubahan."
            : "Autentikasi diperlukan. Silakan masuk terlebih dahulu.",
        },
        { status: authUser ? 403 : 401 },
      );
    }

    const { id } = await params;
    const existingNews = await prisma.news.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existingNews) return notFound("Berita tidak ditemukan.");

    const history = await prisma.newsAuditLog.findMany({
      where: { newsId: id },
      orderBy: { createdAt: "desc" },
      include: { user: { select: { id: true, email: true, role: true } } },
    });

    return ok("Riwayat perubahan berita berhasil diambil.", { data: history });
  } catch (error) {
    console.error("[NEWS_HISTORY_GET]", error);
    return internalError(
      "Terjadi kesalahan saat mengambil riwayat perubahan berita.",
    );
  }
}
