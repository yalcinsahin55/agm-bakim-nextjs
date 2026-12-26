import type { Db } from "mongodb";
import type { User } from "@/lib/types";
import { ensureAppIndexes } from "@/lib/dbIndexes";
import { userSessionsCollection } from "@/lib/dbCollections";

export function isActivityAuditEnabled(): boolean {
  return process.env.ACTIVITY_AUDIT_ENABLED !== "false";
}

export async function startUserSession(db: Db, user: Pick<User, "_id" | "full_name" | "role">, sessionId: string): Promise<void> {
  if (!isActivityAuditEnabled()) return;
  await ensureAppIndexes(db);
  const now = new Date();
  await userSessionsCollection(db).insertOne({
    session_id: sessionId,
    user_id: user._id,
    user_name: user.full_name,
    user_role: user.role,
    started_at: now,
    last_seen_at: now,
  });
}

export async function touchUserSession(db: Db, userId: string, sessionId: string, at = new Date()): Promise<void> {
  if (!isActivityAuditEnabled()) return;
  await userSessionsCollection(db).updateOne(
    { session_id: sessionId, user_id: userId, ended_at: { $exists: false } },
    { $set: { last_seen_at: at } },
  );
}

export async function endUserSession(db: Db, userId: string, sessionId: string, at = new Date()): Promise<void> {
  if (!isActivityAuditEnabled()) return;
  const sessions = userSessionsCollection(db);
  const session = await sessions.findOne({ session_id: sessionId, user_id: userId, ended_at: { $exists: false } });
  if (!session) return;
  const startedAt = session.started_at instanceof Date ? session.started_at : new Date(session.started_at);
  const durationSeconds = Math.max(0, Math.floor((at.getTime() - startedAt.getTime()) / 1000));
  await sessions.updateOne(
    { session_id: sessionId, user_id: userId, ended_at: { $exists: false } },
    { $set: { ended_at: at, last_seen_at: at, duration_seconds: durationSeconds, end_reason: "logout" } },
  );
}
