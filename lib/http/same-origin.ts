// Route handler z zapisem (POST z formularza tej samej strony): nagłówek Origin musi wskazywać ten sam host co
// żądanie (jak kontrola Server Actions: Origin kontra Host). request.url bywa przepisany przez serwer, więc
// porównujemy z nagłówkiem Host (x-forwarded-host za proxy Vercel). Przeglądarka nie pozwala stronie obcej ustawić
// tych nagłówków, a ciasteczka sesji (SameSite=Lax) i tak nie idą w obcym POST.
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
