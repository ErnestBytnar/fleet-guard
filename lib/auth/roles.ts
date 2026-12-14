// Role i ich nazwy w interfejsie. Osobny moduł bez zależności serwerowych, żeby mogły go używać komponenty klienta.
export type Role = "employee" | "accounting" | "admin";

export const ROLE_LABELS: Record<Role, string> = {
  employee: "Pracownik",
  accounting: "Księgowość",
  admin: "Administrator",
};
