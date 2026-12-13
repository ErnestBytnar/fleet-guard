import { redirect } from "next/navigation";
import { canDrive, getViewer } from "@/lib/auth/viewer";

// Start: pracownik od razu na formularzu rezerwacji (ścieżka ≤ 30 s bez dodatkowego kroku), księgowość na zajętości.
export default async function HomePage() {
  const viewer = await getViewer();
  redirect(canDrive(viewer.role) ? "/rezerwuj" : "/zajetosc");
}
