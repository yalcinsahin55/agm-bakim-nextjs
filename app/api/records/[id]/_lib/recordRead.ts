import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { recordsCollection, usersCollection } from "@/lib/dbCollections";
import { getDb } from "@/lib/mongodb";
import { getCurrentUser } from "@/lib/auth";
import { ensureAppIndexes } from "@/lib/dbIndexes";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { parseRecordId, type RecordRouteContext } from "./recordDetailHelpers";
import { shareGroupRecordMedia } from "./recordMediaSharing";

export async function getRecord(req: NextRequest, { params }: RecordRouteContext) {
  const { id } = await params;
  const db = await getDb();
  const usersCol = usersCollection(db);
  const user = await getCurrentUser(req, usersCol);
  if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
  const rateLimited = await enforceApiRateLimit(req, "records-read-single", 240, 10 * 60 * 1000, user._id);
  if (rateLimited) return rateLimited;
  await ensureAppIndexes(db);

  const recordId = parseRecordId(id);
  if (!recordId) return NextResponse.json({ error: "Geçersiz kayıt kimliği." }, { status: 400 });
  const includeMedia = req.nextUrl.searchParams.get("include_media") === "true";
  const recordsCol = recordsCollection(db);
  const record = await recordsCol.findOne(
    { _id: recordId },
    includeMedia ? undefined : { projection: { photos_b64: 0, videos: 0 } },
  );
  if (!record) return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });
  let responseRecord = record;
  if (includeMedia) {
    let mediaOwner = record;
    if (record.group_id && typeof record.grouped_with === "string") {
      const primaryRecord = await recordsCol.findOne(
        { group_id: record.group_id, grouped_with: null },
        { projection: { photos_b64: 1, photos: 1, videos: 1, report_attachments: 1 } },
      );
      if (primaryRecord) mediaOwner = primaryRecord;
    }
    responseRecord = shareGroupRecordMedia(record, mediaOwner);
  }
  if (req.nextUrl.searchParams.get("include_group") === "true" && record.group_id) {
    const groupTypes = await recordsCol.find(
      { group_id: record.group_id },
      { projection: { type_key: 1, type_label: 1 }, limit: 50 },
    ).toArray();
    return NextResponse.json({
      ...responseRecord,
      group_types: groupTypes
        .filter((item) => typeof item.type_key === "string" && typeof item.type_label === "string")
        .map((item) => ({ type_key: item.type_key, type_label: item.type_label })),
    });
  }
  return NextResponse.json(responseRecord);
}
