import { revalidatePath } from "next/cache";
import { connection } from "next/server";

import { guardModuleRoute } from "@/lib/access";
import { deniedStatus } from "@/lib/account-context";
import { deleteQueuedOutreachContact } from "@/lib/outreach";

/**
 * Atomically deletes a queued (unprocessed) contact from an outreach campaign.
 * Returns HTTP 409 (`contact_already_processed`) if the contact was already sent, failed,
 * or claimed by the worker (`strike_error = 'processing'`).
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; contactId: string }> },
) {
  await connection();
  try {
    const gate = await guardModuleRoute("leads");
    if (!gate.ok) return gate.response;
    const { id, contactId } = await params;

    const result = await deleteQueuedOutreachContact(gate.access.userId, id, contactId);
    if (!result.ok) {
      return Response.json(
        {
          code: result.code,
          error: result.error,
          ...(result.currentStatus ? { status: result.currentStatus } : {}),
        },
        { status: result.status, headers: { "Cache-Control": "no-store" } },
      );
    }

    revalidatePath("/leads/whatsapp");
    revalidatePath(`/leads/${id}`);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Не удалось удалить контакт." },
      { status: deniedStatus(error), headers: { "Cache-Control": "no-store" } },
    );
  }
}
