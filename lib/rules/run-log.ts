// Kod błędu do rejestru uruchomień reguł (D-059): tylko kod PostgREST/Postgres albo nazwa klasy błędu, nigdy
// treść komunikatu (mogłaby zawierać dane). Zgodny z ograniczeniem kolumny rule_runs.error_code.
const CODE = /^[A-Za-z0-9_:-]{1,40}$/;

export function errorCodeOf(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  if (CODE.test(code)) return code;
  const name = error instanceof Error ? error.name : "unknown";
  return CODE.test(name) ? name : "unknown";
}
