// Every page and API route needs the team passcode (src/lib/auth.ts). Without a valid session,
// pages redirect to /login and API routes answer 401. Server Functions and the CSV export also
// check the session themselves; this is the first line, not the only one.
import { NextResponse, type NextRequest } from "next/server";
import { configuredPasscode, readSessionValue, SESSION_COOKIE } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  const session = await readSessionValue(request.cookies.get(SESSION_COOKIE)?.value, configuredPasscode());
  if (session) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  }
  const login = new URL("/login", request.url);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Not: the sign-in page, Next's static files and images, the favicon, and the cron routes
  // (those check CRON_SECRET themselves).
  matcher: ["/((?!login|_next/static|_next/image|favicon\\.ico|api/cron/).*)"],
};
