import type { ObjectId } from "mongodb";
import type { ReportAttachment, VideoRef } from "@/lib/types";

type RecordMediaFields = {
  photos_b64?: string[];
  photos?: string[];
  videos?: Array<VideoRef | string>;
  report_attachments?: ReportAttachment[];
};

type RecordWithId = RecordMediaFields & { _id?: string | ObjectId };

/**
 * Adds the canonical record's media to a detail response without changing the
 * selected maintenance type or writing/copying any media to the database.
 */
export function shareGroupRecordMedia<
  TRecord extends { _id?: string | ObjectId },
  TMedia extends RecordWithId,
>(record: TRecord, mediaOwner: TMedia): TRecord & Required<RecordMediaFields> & { media_record_id: string } {
  const ownerId = mediaOwner._id ?? record._id;
  return {
    ...record,
    photos_b64: mediaOwner.photos_b64 ?? [],
    photos: mediaOwner.photos ?? [],
    videos: mediaOwner.videos ?? [],
    report_attachments: mediaOwner.report_attachments ?? [],
    media_record_id: ownerId?.toString() ?? "",
  };
}
