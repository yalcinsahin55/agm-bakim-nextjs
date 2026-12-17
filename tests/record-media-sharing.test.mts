import assert from "node:assert/strict";
import test from "node:test";
import { shareGroupRecordMedia } from "../app/api/records/[id]/_lib/recordMediaSharing.ts";

test("group detail shares primary media while preserving the selected maintenance record", () => {
  const reportAttachment = {
    id: "attachment-1",
    url: "/private/report.pdf",
    filename: "bakim-raporu.pdf",
    mime: "application/pdf" as const,
    size: 1024,
    uploaded_at: "2026-12-17T10:00:00.000Z",
  };
  const secondaryRecord = {
    _id: "secondary-record",
    type_key: "electrical",
    type_label: "Elektrik Bakımı",
    photos: [] as string[],
    photos_b64: [] as string[],
    videos: [] as string[],
    report_attachments: [],
    checklist: [{ label: "Kablo kontrolü", completed: true }],
  };
  const primaryRecord = {
    _id: "primary-record",
    photos: ["/media/photo.jpg"],
    photos_b64: ["base64-photo"],
    videos: ["/media/video.mp4"],
    report_attachments: [reportAttachment],
  };

  const result = shareGroupRecordMedia(secondaryRecord, primaryRecord);

  assert.equal(result._id, "secondary-record");
  assert.equal(result.type_key, "electrical");
  assert.equal(result.type_label, "Elektrik Bakımı");
  assert.deepEqual(result.checklist, [{ label: "Kablo kontrolü", completed: true }]);
  assert.equal(result.media_record_id, "primary-record");
  assert.deepEqual(result.photos, ["/media/photo.jpg"]);
  assert.deepEqual(result.photos_b64, ["base64-photo"]);
  assert.deepEqual(result.videos, ["/media/video.mp4"]);
  assert.deepEqual(result.report_attachments, [reportAttachment]);
  assert.deepEqual(secondaryRecord.photos, [], "the source record must not be mutated");
  assert.deepEqual(primaryRecord.report_attachments, [reportAttachment], "media remains stored on the primary record only");
});
