"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth/viewer";
import { syncErrorLabel } from "@/lib/tessie/labels";
import { runTessieSync } from "@/lib/tessie/run";

export type SyncActionState = { error: string } | null;

// „Synchronizuj teraz” (D-004): tylko admin. Formularz nie ma pól, więc nie ma czego walidować; zapis i tak robi
// serwer kluczem secret przez record_tessie_sync, a ponowne uruchomienie nie tworzy duplikatów. Kontrola roli
// chroni token Tessie przed zużywaniem limitu zapytań przez inne osoby.
export async function syncTessieNow(): Promise<SyncActionState> {
  const viewer = await getViewer();
  if (viewer.role !== "admin") return { error: "Synchronizację uruchamia administrator floty." };
  const result = await runTessieSync({ trigger: "manual", actorId: viewer.id });
  if (!result.ok) {
    revalidatePath("/tessie");
    if (result.reason === "not_configured") {
      return { error: "Synchronizacja z Tessie nie jest skonfigurowana (TESSIE_MODE, klucz serwera). Skontaktuj się z osobą wdrażającą aplikację." };
    }
    return { error: result.reason === "sync_failed" ? syncErrorLabel(result.code ?? null) : "Nie udało się zsynchronizować. Spróbuj ponownie za chwilę." };
  }
  revalidatePath("/tessie");
  revalidatePath("/alerty");
  redirect(`/tessie?zsynchronizowano=1&alerty=${result.alertsNew ?? -1}`);
}
