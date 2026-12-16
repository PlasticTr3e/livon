import { canManage } from "@/lib/permissions";
import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { ok, notFound, internalError } from "@/lib/api-response";
import {
  deleteExpenseReport,
  ExpenseNotDeletableError,
  ExpenseNotFoundError,
} from "@/services/finance/finance-service";

export const dynamic = "force-dynamic";

type RouteProps = {
  params: Promise<{ id: string }>;
};

export async function DELETE(req: NextRequest, { params }: RouteProps) {
  try {
    const authUser = await getAuthUser(req);
    if (!authUser) {
      return NextResponse.json(
        { success: false, message: "Unauthorized access" },
        { status: 401 },
      );
    }

    if (!canManage(authUser.role)) {
      return NextResponse.json(
        {
          success: false,
          message: "Forbidden.",
        },
        { status: 403 },
      );
    }

    const { id } = await params;
    const deleted = await deleteExpenseReport(id);

    return ok("Laporan pengel", { data: deleted });
  } catch (error: unknown) {
    if (error instanceof ExpenseNotFoundError) {
      return notFound(error.message);
    }
    if (error instanceof ExpenseNotDeletableError) {
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 409 },
      );
    }
    console.error("[FINANCE_EXPENSE_DELETE]", error);
    return internalError("An error occurred while deleting expense report.");
  }
}
