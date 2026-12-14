import type { Metadata } from "next";
import { NotFoundView } from "@/components/ui/not-found-view";

export const metadata: Metadata = { title: "Nie znaleziono · Fleet Guard" };

export default function NotFound() {
  return <NotFoundView />;
}
