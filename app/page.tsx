import { redirect } from "next/navigation";
import { canDrive, getViewer } from "@/lib/auth/viewer";

// Start: pracownik i admin od razu na formularzu rezerwacji (ścieżka ≤ 30 s bez dodatkowego kroku), księgowość na
// alertach; konto bez roli na zajętości (układ pokaże „Brak dostępu”).
export default async function HomePage() {
  const viewer = await getViewer();
  redirect(canDrive(viewer.role) ? "/rezerwuj" : viewer.role === "accounting" ? "/alerty" : "/zajetosc");
}
