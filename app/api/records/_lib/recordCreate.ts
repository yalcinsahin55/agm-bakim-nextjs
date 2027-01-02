import { enginesCollection, maintenanceTypesCollection, recordsCollection, usersCollection } from "@/lib/dbCollections";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ObjectId, type ClientSession } from "mongodb";
import { getDb, getMongoClient } from "@/lib/mongodb";
import { MongoTransactionsUnavailableError, requiresMongoTransactions, supportsMongoTransactions } from "@/lib/mongoTransactions";
import { getCurrentUser } from "@/lib/auth";
import { recordSchema, formatZodError, type RecordInput } from "@/lib/schemas";
import { writeAuditLog } from "@/lib/audit";
import { refreshUserMaintenanceNotificationsBestEffort } from "@/lib/notifications";
import { ensureAppIndexes } from "@/lib/dbIndexes";
import { buildEngineStateUpdate, recomputeLastMaintenance, snapshotTrackingState } from "@/lib/maintenance";
import { EXTERNAL_SERVICE_TECHNICIAN_ID, EXTERNAL_SERVICE_TECHNICIAN_NAME, canTechnicianWorkOnType, normalizeTechnicianPermissions, normalizeTechnicianType, resolveTechnicianOptions } from "@/lib/technicians";
import { calculateMaintenanceDurationFromDates, normalizeTechnicianContributionDuration } from "@/lib/maintenanceTime";
import { enforceApiRateLimit } from "@/lib/apiRateLimit";
import { legacyMediaTooLarge, LEGACY_MEDIA_LIMIT_LABEL } from "@/lib/mediaValidation";
import { normalizeReportAttachments } from "@/lib/reportAttachments";
import { invalidateMaintenancePanelServerCache } from "@/lib/maintenancePanelServer";
import { isSafeMongoPathSegment } from "@/lib/mongoSecurity";
import type { MaintenanceRecordDocument, MaintenanceTypeDocument } from "@/lib/dbTypes";
import { MAX_RECORD_REQUEST_BYTES, parseJsonBodyLimited } from "@/lib/requestLimits";
import type { MaintenanceTechnicianContribution } from "@/lib/types";
import type { TechnicianOption } from "@/lib/technicians";
import { buildExtraClientRequestId, parseDateOnly } from "./recordRouteHelpers";
import { hasOfflineOwnerMismatch, OFFLINE_OWNER_HEADER } from "@/lib/offlineQueueContract";
import { insertCreatedMaintenanceRecord } from "./recordCreateInsert";
import { getCompletionHourValidationError } from "@/lib/engineHoursRules";
import { appendEngineHistoryEntry, readEngineHistory } from "@/lib/engineHistory";
import type { ComponentTransfer } from "@/lib/types";

export async function postRecord(req: NextRequest) {
  let operationStep = "initialize";
  try {
    operationStep = "connect_db";
    const db = await getDb();
    const usersCol = usersCollection(db);
    const user = await getCurrentUser(req, usersCol);
    if (!user) return NextResponse.json({ error: "Giriş gerekli" }, { status: 401 });
    if (hasOfflineOwnerMismatch(req.headers.get(OFFLINE_OWNER_HEADER), user._id)) {
      return NextResponse.json({ error: "Çevrimdışı kayıt başka kullanıcı oturumunda oluşturulmuş; güvenlik nedeniyle gönderilmedi." }, { status: 403 });
    }
    await ensureAppIndexes(db);
    const currentUser = user;
    if (user.role === "goruntuleyici") {
      return NextResponse.json({ error: "Görüntüleyici rolü bakım tamamlayamaz." }, { status: 403 });
    }
    const rateLimited = await enforceApiRateLimit(req, "records-create", 120, 10 * 60 * 1000, user._id);
    if (rateLimited) return rateLimited;

    operationStep = "parse_request";
    const bodyResult = await parseJsonBodyLimited(req, MAX_RECORD_REQUEST_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.tooLarge ? "Bakım kaydı isteği izin verilen boyutu aşıyor." : "Geçersiz bakım kaydı verisi." },
        { status: bodyResult.tooLarge ? 413 : 400 },
      );
    }
    const body = bodyResult.value;

    // Zod validasyonu: bozuk veri kapıdan geçemez
    const parsed = recordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: formatZodError(parsed.error) }, { status: 400 });
    }

    const {
      client_request_id, engine_id, type_key, type_label, hour_at_completion, previous_working_hours, note, technician_note, delay_reason, delay_note,
      photos_b64, photos, videos, report_attachments, pressure_reading, backdated, record_date, period, extra_types,
      other_technician_ids, other_technician_durations, checklist, completion_confirmation, component_transfers, time_tracking_version,
      maintenance_start_at, maintenance_end_at, technician_source, responsible_technician_id, responsible_technician_duration, external_service_name,
    } = parsed.data as RecordInput;
    const normalizedExtraTypes = extra_types?.length
      ? [...new Map(extra_types.map((item) => [item.type_key, item])).values()]
      : [];

    if (legacyMediaTooLarge(photos_b64, videos)) {
      return NextResponse.json({ error: `Eski base64 medya toplamı ${LEGACY_MEDIA_LIMIT_LABEL} sınırını aşamaz. Fotoğraf/video yüklemelerini Blob üzerinden yapın.` }, { status: 413 });
    }
    if (report_attachments?.some((attachment) => attachment.url.startsWith("offline:"))) {
      return NextResponse.json({ error: "Rapor eklerinden biri henüz senkronize edilmedi. İnternet bağlantısını kontrol edip tekrar deneyin." }, { status: 400 });
    }
    const normalizedReportAttachments = normalizeReportAttachments(report_attachments, user._id);
    if (report_attachments && normalizedReportAttachments.length !== report_attachments.length) {
      return NextResponse.json({ error: "Rapor eklerinden biri geçersiz veya güvenilir Blob URL’si değil." }, { status: 400 });
    }

    operationStep = "load_collections";
    const enginesCol = enginesCollection(db);
    const typesCol = maintenanceTypesCollection(db);
    const recordsCol = recordsCollection(db);

    if (completion_confirmation === true) {
      const checklistComplete = Array.isArray(checklist) && checklist.length > 0 && checklist.every((entry) => entry.completed === true);
      const hasEvidence = Boolean((technician_note || "").trim() || (photos_b64?.length || photos?.length || videos?.length || normalizedReportAttachments.length));
      if (!checklistComplete || !hasEvidence) {
        return NextResponse.json({ error: "Bakım kaydı için kontrol listesi ve en az bir bakım kanıtı gereklidir." }, { status: 400 });
      }
    }

    let maintenanceStartAt: Date | undefined;
    let maintenanceEndAt: Date | undefined;
    let maintenanceDurationMinutes: number | null = null;
    if (time_tracking_version === 2) {
      maintenanceDurationMinutes = calculateMaintenanceDurationFromDates(maintenance_start_at, maintenance_end_at);
      const start = maintenance_start_at ? new Date(maintenance_start_at) : null;
      const end = maintenance_end_at ? new Date(maintenance_end_at) : null;
      if (!maintenanceDurationMinutes || !start || !end || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
        return NextResponse.json({ error: "Bakım başlangıç ve bitiş tarih-saatleri geçerli olmalı; bitiş başlangıçtan sonra olmalıdır." }, { status: 400 });
      }
      maintenanceStartAt = start;
      maintenanceEndAt = end;
    }

    if (client_request_id) {
      const existing = await recordsCol.findOne({ client_request_id }, { projection: { type_label: 1, group_id: 1 } });
      if (existing) return NextResponse.json({ ok: true, duplicate: true, completed: [existing.type_label], group_id: existing.group_id });
    }

    operationStep = "load_engine";
    if (!isSafeMongoPathSegment(engine_id)) return NextResponse.json({ error: "Geçersiz motor kimliği." }, { status: 400 });
    const engine = await enginesCol.findOne({ _id: engine_id });
    if (!engine) return NextResponse.json({ error: "Motor bulunamadı." }, { status: 404 });
    const engineName = engine.name;
    const engineHistory = await readEngineHistory(db, engine_id, engine.history);
    const normalizedPreviousWorkingHours = typeof previous_working_hours === "number" ? previous_working_hours : 0;
    const normalizedComponentTransfers: ComponentTransfer[] = (component_transfers || []).map((transfer) => ({
      ...transfer,
      condition: transfer.condition || "used",
      source_hours: transfer.condition === "new" ? 0 : transfer.source_hours,
      ...(transfer.note ? { note: transfer.note.trim() } : {}),
    }));
    const hourValidationError = getCompletionHourValidationError(hour_at_completion, engine.hours, engineHistory, maintenanceStartAt);
    if (hourValidationError) return NextResponse.json({ error: hourValidationError }, { status: 400 });

    const useExternalService = technician_source === "external_service";
    if (useExternalService && user.role !== "yonetici") {
      return NextResponse.json({ error: "Dış hizmet bakım kaydını yalnızca yöneticiler oluşturabilir." }, { status: 403 });
    }
    if (responsible_technician_duration !== undefined && (user.role !== "yonetici" || useExternalService)) {
      return NextResponse.json({ error: "Sorumlu teknisyen çalışma süresini yalnızca yönetici, iç ekip kayıtlarında girebilir." }, { status: 403 });
    }
    if (user.role === "yonetici" && !useExternalService && (!Number.isFinite(responsible_technician_duration) || Number(responsible_technician_duration) <= 0)) {
      return NextResponse.json({ error: "Yönetici kayıtlarında sorumlu teknisyen için 0’dan büyük çalışma süresi girilmelidir." }, { status: 400 });
    }
    if (!useExternalService && responsible_technician_id !== undefined && user.role !== "yonetici") {
      return NextResponse.json({ error: "Sorumlu teknisyeni bakım tamamlama sırasında yalnızca yöneticiler seçebilir." }, { status: 403 });
    }
    if (useExternalService && Array.isArray(other_technician_ids) && other_technician_ids.length > 0) {
      return NextResponse.json({ error: "Dış hizmet kaydında kayıtlı yardımcı teknisyen seçilemez." }, { status: 400 });
    }
    const externalServiceName = typeof external_service_name === "string" ? external_service_name.trim() : "";
    let responsibleTechnicianId = useExternalService ? EXTERNAL_SERVICE_TECHNICIAN_ID : user._id;
    let responsibleTechnicianName = useExternalService
      ? (externalServiceName ? `${EXTERNAL_SERVICE_TECHNICIAN_NAME} · ${externalServiceName}` : EXTERNAL_SERVICE_TECHNICIAN_NAME)
      : user.full_name;
    let responsibleTechnicianType = useExternalService ? undefined : normalizeTechnicianType(user.technician_type);
    let responsibleTechnicianOption: TechnicianOption | null = useExternalService ? null : { id: user._id, full_name: user.full_name, technician_type: responsibleTechnicianType || normalizeTechnicianType(user.technician_type), ...normalizeTechnicianPermissions(user, responsibleTechnicianType || normalizeTechnicianType(user.technician_type)) };
    if (!useExternalService && typeof responsible_technician_id === "string") {
      const resolvedResponsible = await resolveTechnicianOptions(db, [responsible_technician_id]);
      if (!resolvedResponsible || resolvedResponsible.length !== 1) {
        return NextResponse.json({ error: "Seçilen sorumlu teknisyen aktif veya onaylı değil." }, { status: 400 });
      }
      responsibleTechnicianId = resolvedResponsible[0].id;
      responsibleTechnicianName = resolvedResponsible[0].full_name;
      responsibleTechnicianType = resolvedResponsible[0].technician_type;
      responsibleTechnicianOption = resolvedResponsible[0];
    }
    operationStep = "load_maintenance_types";
    const requestedTypeKeys = [...new Set([type_key, ...normalizedExtraTypes.map((item) => item.type_key)])];
    const maintenanceTypes = await typesCol.find({ _id: { $in: requestedTypeKeys }, is_deleted: { $ne: true } }, { projection: { _id: 1, label: 1, work_domains: 1, allow_electromechanical_support: 1, allow_electromechanical_responsible: 1, engine_states: 1 } }).toArray();
    const maintenanceTypeByKey = new Map<string, MaintenanceTypeDocument>(maintenanceTypes.map((item) => [String(item._id), item]));
    const missingType = requestedTypeKeys.find((key) => !maintenanceTypeByKey.has(key));
    if (missingType) return NextResponse.json({ error: "Seçilen bakım türü bulunamadı." }, { status: 404 });
    const selectedTypes = requestedTypeKeys.map((key) => maintenanceTypeByKey.get(key)).filter((type): type is MaintenanceTypeDocument => type !== undefined);
    if (!useExternalService) {
      const validationRole = user.role === "yonetici" || typeof responsible_technician_id === "string" ? "responsible" : "support";
      if (!responsibleTechnicianOption || !selectedTypes.every((type) => canTechnicianWorkOnType(responsibleTechnicianOption, type, validationRole))) {
        return NextResponse.json({ error: "Seçilen teknisyen, bu bakım türlerinden en az biri için yetkili değil." }, { status: 403 });
      }
    }
    const resolvedOtherTechnicians = useExternalService ? [] : await resolveTechnicianOptions(db, other_technician_ids);
    if (!resolvedOtherTechnicians || resolvedOtherTechnicians.some((technician) => technician.id === responsibleTechnicianId)) {
      return NextResponse.json({ error: "Sorumlu teknisyen yardımcı listesine eklenemez veya seçilen teknisyen geçersiz." }, { status: 400 });
    }
    if (!useExternalService && resolvedOtherTechnicians.some((technician) => !selectedTypes.every((type) => canTechnicianWorkOnType(technician, type, "support")))) {
      return NextResponse.json({ error: "Seçilen yardımcı teknisyenlerden biri bu bakım türü için yetkili değil." }, { status: 403 });
    }
    const otherTechnicians = resolvedOtherTechnicians.map(({ id, full_name, technician_type }) => ({ id, full_name, technician_type }));
    const responsibleDurationMinutes = useExternalService
      ? 0
      : user.role === "yonetici"
        ? Number(responsible_technician_duration)
        : maintenanceDurationMinutes || 0;
    const technicianContributions: MaintenanceTechnicianContribution[] = useExternalService ? [] : [
      { id: responsibleTechnicianId, full_name: responsibleTechnicianName, technician_type: responsibleTechnicianType, contribution_role: "responsible" as const, duration_minutes: responsibleDurationMinutes },
      ...otherTechnicians.map((technician) => ({
        ...technician,
        contribution_role: "support" as const,
        duration_minutes: normalizeTechnicianContributionDuration(other_technician_durations?.[technician.id], maintenanceDurationMinutes ?? 0),
      })),
    ];
    if (!useExternalService && maintenanceDurationMinutes !== null && technicianContributions.some((contribution) => contribution.duration_minutes > maintenanceDurationMinutes)) {
      return NextResponse.json({ error: "Kişi çalışma süresi toplam bakım süresini aşamaz." }, { status: 400 });
    }
    const primaryType = await typesCol.findOne({ _id: type_key }, { projection: { engine_states: 1, engine_scope: 1 } });
    const primaryPreviousTrackingState = snapshotTrackingState(primaryType?.engine_states?.[engine_id]);
    const primaryTrackingAutoCreated = typeof period === "number" && (!primaryType?.engine_states?.[engine_id] || primaryType.engine_states[engine_id]?.tracking_source === "record");
    const shouldConfirmOnCreate = user.role === "yonetici";
    const managerConfirmationStatus = shouldConfirmOnCreate ? "confirmed" : "pending";
    const managerConfirmedAt = shouldConfirmOnCreate ? new Date() : undefined;

    let createdAt = new Date();
    if (backdated && record_date) {
      const parsedRecordDate = parseDateOnly(record_date);
      if (!parsedRecordDate) return NextResponse.json({ error: "Geriye dönük bakım tarihi geçerli bir takvim tarihi olmalıdır." }, { status: 400 });
      createdAt = parsedRecordDate;
    }
    const groupId = new ObjectId().toString();
    const normalizedChecklist = Array.isArray(checklist)
      ? checklist
        .map((item) => ({ label: typeof item.label === "string" ? item.label.trim() : "", completed: item.completed === true }))
        .filter((item): item is { label: string; completed: boolean } => item.label.length > 0)
      : [];

    const insertOneRecord = async (
      tKey: string,
      tLabel: string,
      previousWorkedHours: number,
      isPrimary: boolean,
      trackingAutoCreated = false,
      previousTrackingState?: unknown,
      recordClientRequestId = client_request_id,
      session?: ClientSession,
    ): Promise<void> => {
      await insertCreatedMaintenanceRecord({
        db,
        recordsCol,
        engineId: engine_id,
        engineName,
        hourAtCompletion: hour_at_completion,
        previousWorkedHours,
        maintenanceStartAt: maintenanceStartAt,
        maintenanceEndAt: maintenanceEndAt,
        maintenanceDurationMinutes,
        note,
        technicianNote: technician_note,
        delayReason: delay_reason,
        delayNote: delay_note,
        photosB64: photos_b64,
        photos,
        videos,
        reportAttachments: normalizedReportAttachments,
        componentTransfers: normalizedComponentTransfers,
        checklist: normalizedChecklist,
        completionConfirmation: completion_confirmation === true,
        managerConfirmationStatus,
        shouldConfirmOnCreate,
        managerConfirmedAt,
        user,
        responsibleTechnicianId,
        responsibleTechnicianName,
        responsibleTechnicianType,
        technicianSource: useExternalService ? "external_service" : "internal",
        externalServiceName,
        otherTechnicians,
        technicianContributions,
        clientRequestId: recordClientRequestId,
        createdAt,
        backdated: !!backdated,
        groupId,
        typeKey: tKey,
        typeLabel: tLabel,
        isPrimary,
        trackingAutoCreated,
        previousTrackingState,
        pressureReading: pressure_reading,
        session,
      });
    };

    const mongoClient = await getMongoClient();
    const transactionSupported = await supportsMongoTransactions(db);
    if (!transactionSupported && requiresMongoTransactions()) {
      throw new MongoTransactionsUnavailableError();
    }
    const session = transactionSupported ? mongoClient.startSession() : undefined;
    const completedLabels: string[] = [type_label];
    const createAuditInput = () => ({
      user,
      action: "create" as const,
      entity: "maintenance_record",
      entityId: groupId,
      summary: `${engine.name} için ${completedLabels.join(", ")} bakımı oluşturuldu${shouldConfirmOnCreate ? " ve yönetici tarafından teyit edildi" : "; yönetici teyidi bekleniyor"}`,
      after: { engine_id, type_key, type_label, hour_at_completion, completedLabels, technician_id: responsibleTechnicianId, technician_name: responsibleTechnicianName, technician_source: useExternalService ? "external_service" : "internal", external_service_name: externalServiceName || undefined, other_technician_ids: otherTechnicians.map((technician) => technician.id), responsible_technician_duration: responsibleDurationMinutes, technician_contributions: technicianContributions, report_attachment_count: normalizedReportAttachments.length, completion_confirmation: completion_confirmation === true, manager_confirmation_status: managerConfirmationStatus, manager_confirmed: shouldConfirmOnCreate, confirmation_required: !shouldConfirmOnCreate, maintenance_start_at: maintenanceStartAt, maintenance_end_at: maintenanceEndAt, maintenance_duration_minutes: maintenanceDurationMinutes },
    });

    try {
      const groupedWrite = async () => {
        if (typeof period === "number") {
          operationStep = "update_primary_tracking";
          await typesCol.updateOne(
            { _id: type_key },
            { $set: { ...buildEngineStateUpdate(primaryType?.engine_states, engine_id, { period_hours: period, tracking_source: primaryTrackingAutoCreated ? "record" : "manual" }), engine_scope: primaryType?.engine_scope === "all" ? "all" : "explicit" } },
            { upsert: true, session },
          );
        }

        operationStep = "insert_primary_record";
        await insertOneRecord(type_key, type_label, normalizedPreviousWorkingHours, true, primaryTrackingAutoCreated, primaryPreviousTrackingState, client_request_id, session);

        if (normalizedExtraTypes.length > 0) {
          for (const ex of normalizedExtraTypes) {
            const extraType = await typesCol.findOne(
              { _id: ex.type_key },
              { projection: { engine_states: 1, engine_scope: 1 }, session },
            );
            const extraPreviousTrackingState = snapshotTrackingState(extraType?.engine_states?.[engine_id]);
            const extraTrackingAutoCreated = typeof ex.period === "number" && (!extraType?.engine_states?.[engine_id] || extraType.engine_states[engine_id]?.tracking_source === "record");
            if (typeof ex.period === "number") {
              operationStep = "update_extra_tracking";
              await typesCol.updateOne(
                { _id: ex.type_key },
                { $set: { ...buildEngineStateUpdate(extraType?.engine_states, engine_id, { period_hours: ex.period, tracking_source: extraTrackingAutoCreated ? "record" : "manual" }), engine_scope: extraType?.engine_scope === "all" ? "all" : "explicit" } },
                { upsert: true, session },
              );
            }
            operationStep = "insert_extra_record";
            await insertOneRecord(
              ex.type_key,
              ex.type_label,
              ex.previous_working_hours || 0,
              false,
              extraTrackingAutoCreated,
              extraPreviousTrackingState,
              buildExtraClientRequestId(client_request_id, ex.type_key),
              session,
            );
            completedLabels.push(ex.type_label);
          }
        }

        if (hour_at_completion > engine.hours) {
          operationStep = "update_engine_hours";
          const stamp = new Date();
          const eventDate = maintenanceStartAt instanceof Date ? maintenanceStartAt.toISOString() : typeof maintenanceStartAt === "string" ? maintenanceStartAt : createdAt.toISOString();
          const historyEntry = { date: eventDate, hours: hour_at_completion, load_kw: engine.load_kw || 0, source: "record" as const };
          await enginesCol.updateOne(
            { _id: engine_id, hours: { $lt: hour_at_completion } },
            { $set: { hours: hour_at_completion, updated_at: stamp } },
            { session },
          );
          await appendEngineHistoryEntry(db, engine_id, historyEntry, session);
        }

        if (session) {
          operationStep = "write_audit";
          await writeAuditLog(db, { ...createAuditInput(), session });
        }
      };
      if (session) {
        await session.withTransaction(groupedWrite);
      } else {
        await groupedWrite();
      }
    } finally {
      if (session) await session.endSession();
    }

    if (!session) {
      // A standalone development MongoDB can commit records without transactions.
      // Do not report an already-committed maintenance record as failed if its audit write fails.
      operationStep = "write_audit";
      try {
        await writeAuditLog(db, createAuditInput());
      } catch (auditError) {
        console.warn("Bakım kaydı audit kaydı yazılamadı; kayıt oluşturuldu.", auditError instanceof Error ? auditError.name : "UnknownError");
      }
    }
    invalidateMaintenancePanelServerCache();
    operationStep = "refresh_notifications";
    await refreshUserMaintenanceNotificationsBestEffort(db, user);
    return NextResponse.json({ ok: true, completed: completedLabels, confirmed: shouldConfirmOnCreate, confirmation_required: !shouldConfirmOnCreate });
  } catch (error) {
    if (error instanceof MongoTransactionsUnavailableError) {
      console.error("POST /api/records hizmet kullanılamıyor:", `step=${operationStep}`, "code=TRANSACTIONS_UNAVAILABLE");
      return NextResponse.json(
        { error: "Bakım kaydı hizmeti şu anda kullanılamıyor. Lütfen daha sonra tekrar deneyin.", code: "SERVICE_UNAVAILABLE" },
        { status: 503 },
      );
    }
    const errorCode = typeof error === "object" && error !== null && "code" in error && typeof (error as { code?: unknown }).code === "number"
      ? ` code=${String((error as { code: number }).code)}`
      : "";
    console.error("POST /api/records hatası:", error instanceof Error ? error.name : "UnknownError", `step=${operationStep}${errorCode}`);
    return NextResponse.json({ error: "Bakım kaydı oluşturulurken bir hata oluştu." }, { status: 500 });
  }
}
