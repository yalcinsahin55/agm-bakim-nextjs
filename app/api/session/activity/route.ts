import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getCurrentUser, SESSION_COOKIE, verifySessionTokenDetails } from "@/lib/auth";
import { usersCollection } from "@/lib/dbCollections";
import { getDb } from "@/lib/mongodb";
import { writeAuditLog } from "@/lib/audit";
import { normalizeTrackedMenuPath } from "@/lib/menuActivity";
import { canAccessRoute } from "@/lib/permissions";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { isActivityAuditEnabled, touchUserSession } from "@/lib/userSessions";
import { parseJsonBodyLimited } from "@/lib/requestLimits";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isActivityAuditEnabled()) return NextResponse.json({ ok: true, tracking: false });

  try {
    const db = await getDb();
    const user = await getCurrentUser(req, usersCollection(db));
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });

    const limited = await enforceApiRateLimit(req, "session-activity", 120, 10 * 60 * 1000, user._id);
    if (limited) return limited;

    const parsedBody = await parseJsonBodyLimited(req, 2_048);
    if (!parsedBody.ok) {
      return NextResponse.json({ error: parsedBody.tooLarge ? "Etkinlik isteği çok büyük." : "Geçersiz etkinlik verisi." }, { status: parsedBody.tooLarge ? 413 : 400 });
    }
    const body = parsedBody.value as { kind?: unknown; pathname?: unknown } | null;
    if (!body || (body.kind !== "view" && body.kind !== "heartbeat")) {
      return NextResponse.json({ error: "Geçersiz etkinlik türü." }, { status: 400 });
    }

    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = token ? await verifySessionTokenDetails(token) : null;
    if (session?.sessionId) {
      try {
        await touchUserSession(db, user._id, session.sessionId);
      } catch (error) {
        console.error("Oturum etkinliği güncellenemedi:", error instanceof Error ? error.name : "UnknownError");
      }
    }

    if (body.kind === "view") {
      const menu = normalizeTrackedMenuPath(body.pathname);
      if (!menu || !canAccessRoute(user.role, menu.path)) {
        return NextResponse.json({ error: "Menü kaydı geçersiz." }, { status: 400 });
      }
      try {
        await writeAuditLog(db, {
          user,
          action: "menu_view",
          entity: "menu",
          entityId: menu.path,
          summary: `${user.full_name} “${menu.label}” menüsünü açtı`,
        });
      } catch (error) {
        // Telemetri hatası sayfa gezinmesini veya API yanıtını engellemez.
        console.error("Menü ziyareti kaydedilemedi:", error instanceof Error ? error.name : "UnknownError");
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Oturum etkinliği işlenemedi:", error instanceof Error ? error.name : "UnknownError");
    // Bu endpoint yalnızca ek telemetri içindir; geçici hata uygulama kullanımını kesmez.
    return NextResponse.json({ ok: true, tracking: false });
  }
}
