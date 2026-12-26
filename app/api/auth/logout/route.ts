import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, getCurrentUser, verifySessionTokenDetails } from "@/lib/auth";
import { getDb } from "@/lib/mongodb";
import { usersCollection } from "@/lib/dbCollections";
import { endUserSession, isActivityAuditEnabled } from "@/lib/userSessions";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (isActivityAuditEnabled()) {
    try {
      const db = await getDb();
      const user = await getCurrentUser(req, usersCollection(db));
      const token = req.cookies.get(SESSION_COOKIE)?.value;
      const session = token ? await verifySessionTokenDetails(token) : null;
      if (user && session?.sessionId) await endUserSession(db, user._id, session.sessionId);
    } catch (error) {
      // İzleme kaydı başarısız olsa bile kullanıcı güvenli biçimde çıkış yapabilmelidir.
      console.error("Oturum kapanışı kaydedilemedi:", error instanceof Error ? error.name : "UnknownError");
    }
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });
  return res;
}
