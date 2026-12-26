import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { type Filter } from "mongodb";
import { getCurrentUser } from "@/lib/auth";
import { usersCollection, userSessionsCollection } from "@/lib/dbCollections";
import type { UserSessionDocument } from "@/lib/dbTypes";
import { getDb } from "@/lib/mongodb";
import { canManageUsers } from "@/lib/permissions";
import { ensureAppIndexes } from "@/lib/dbIndexes";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";

export const dynamic = "force-dynamic";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function GET(req: NextRequest) {
  const db = await getDb();
  const user = await getCurrentUser(req, usersCollection(db));
  if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  if (!canManageUsers(user.role)) return NextResponse.json({ error: "Bu kayıtları görme yetkiniz yok." }, { status: 403 });

  const limited = await enforceApiRateLimit(req, "user-session-read", 120, 10 * 60 * 1000, user._id);
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const page = Math.max(Number.parseInt(searchParams.get("page") || "1", 10) || 1, 1);
  const pageSize = Math.min(Math.max(Number.parseInt(searchParams.get("page_size") || "25", 10) || 25, 1), 100);
  const search = (searchParams.get("q") || "").trim().slice(0, 100);
  const from = (searchParams.get("from") || "").trim();
  const to = (searchParams.get("to") || "").trim();
  const query: Filter<UserSessionDocument> = {};

  if (search) {
    const pattern = { $regex: escapeRegex(search), $options: "i" };
    query.$or = [{ user_name: pattern }, { user_id: pattern }];
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from) || /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    query.started_at = {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) query.started_at.$gte = new Date(`${from}T00:00:00.000Z`);
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) query.started_at.$lte = new Date(`${to}T23:59:59.999Z`);
  }

  await ensureAppIndexes(db);
  const sessions = userSessionsCollection(db);
  const [items, total] = await Promise.all([
    sessions.find(query).sort({ started_at: -1 }).skip((page - 1) * pageSize).limit(pageSize).toArray(),
    sessions.countDocuments(query),
  ]);
  const now = Date.now();
  const data = items.map((item) => {
    const startedAt = item.started_at instanceof Date ? item.started_at : new Date(item.started_at);
    const lastSeenAt = item.last_seen_at instanceof Date ? item.last_seen_at : new Date(item.last_seen_at);
    const endedAt = item.ended_at ? (item.ended_at instanceof Date ? item.ended_at : new Date(item.ended_at)) : null;
    const stale = !endedAt && now - lastSeenAt.getTime() > 3 * 60 * 1000;
    const end = endedAt || (stale ? lastSeenAt : new Date(now));
    const durationSeconds = typeof item.duration_seconds === "number"
      ? item.duration_seconds
      : Math.max(0, Math.floor((end.getTime() - startedAt.getTime()) / 1000));
    return {
      ...item,
      _id: item._id?.toString() || item.session_id,
      status: endedAt ? "ended" : stale ? "inactive" : "active",
      duration_seconds: durationSeconds,
      estimated: !endedAt,
      end_reason: item.end_reason || (stale ? "inactive" : null),
    };
  });

  return NextResponse.json({ items: data, total, page, pageSize, totalPages: Math.max(Math.ceil(total / pageSize), 1) });
}
