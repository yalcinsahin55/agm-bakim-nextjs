//  Ortak tip tanımları — tüm uygulama bu tipleri kullanacak

export type Role = "yonetici" | "planlamaci" | "teknisyen" | "goruntuleyici";
export type TechnicianType = "mekanik" | "elektromekanik";
export type WorkDomain = "mechanical" | "electrical" | "commissioning";

export interface TechnicianPermissions {
  can_be_responsible: boolean;
  can_be_support: boolean;
  allowed_work_domains: WorkDomain[];
}

export interface User {
  _id: string;
  stable_id?: string;
  full_name: string;
  email?: string;
  phone?: string;
  phone_normalized?: string;
  password_hash: string;
  role: Role;
  active: boolean;
  approved?: boolean;
  session_version?: number;
  bootstrap_key?: string;
  technician_type?: TechnicianType;
  can_be_responsible?: boolean;
  can_be_support?: boolean;
  allowed_work_domains?: WorkDomain[];
  created_at: Date | string;
}

export interface EngineHistoryEntry {
  date: string;
  hours: number;
  load_kw: number;
  source?: "excel" | "manual" | "record";
}

export interface Engine {
  _id: string;
  stable_id?: string;
  name: string;
  hours: number;
  load_kw: number;
  forecast_daily_hours?: number;
  updated_at: Date | string;
  history: EngineHistoryEntry[];
}

export interface EngineState {
  last_maintenance_hour: number;
  period_hours: number;
  tracking_source?: "manual" | "record";
  tracking_revision?: number;
}

export interface MaintenanceType {
  _id: string;
  key: string;
  label: string;
  default_period_hours: number;
  engine_scope?: "explicit" | "all";
  work_domains?: WorkDomain[];
  allow_electromechanical_support?: boolean;
  allow_electromechanical_responsible?: boolean;
  is_deleted?: boolean;
  deleted_at?: string | Date;
  engine_states: Record<string, EngineState>;
}

export interface VideoRef {
  url?: string;
  data_b64?: string;
  filename?: string;
  mime?: string;
}

export interface MaintenanceTechnicianContribution {
  id: string;
  full_name: string;
  technician_type?: TechnicianType;
  contribution_role: "responsible" | "support";
  duration_minutes: number;
}

export interface ReportAttachment {
  id: string;
  url: string;
  filename: string;
  mime: "application/pdf" | "application/vnd.ms-excel" | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" | "application/msword" | "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  size: number;
  uploaded_at: Date | string;
  uploaded_by_id?: string;
}

export interface ComponentTransfer {
  id: string;
  component_name: string;
  condition: "new" | "used";
  source_engine_id?: string;
  source_engine_name?: string;
  source_hours: number;
  installed_hours: number;
  note?: string;
}

export interface MaintenanceRecord {
  _id: string;
  engine_id: string;
  engine_name: string;
  type_key: string;
  type_label: string;
  hour_at_completion: number;
  previous_working_hours?: number;
  time_tracking_version?: 2;
  maintenance_start_at?: Date | string;
  maintenance_end_at?: Date | string;
  maintenance_duration_minutes?: number;
  note?: string;
  technician_note?: string;
  delay_reason?: "planned" | "parts" | "availability" | "technical" | "weather" | "external" | "other";
  delay_note?: string;
  photos_b64?: string[];
  photos?: string[];
  videos?: (VideoRef | string)[];
  report_attachments?: ReportAttachment[];
  component_transfers?: ComponentTransfer[];
  pressure_reading?: number;
  technician_id: string;
  technician_name: string;
  technician_source?: "internal" | "external_service";
  external_service_name?: string;
  other_technician_ids?: string[];
  other_technicians?: Array<{ id: string; full_name: string; technician_type?: TechnicianType }>;
  technician_contributions?: MaintenanceTechnicianContribution[];
  checklist?: Array<{ label: string; completed: boolean }>;
  completion_confirmed_at?: Date | string;
  manager_confirmation_status?: "pending" | "confirmed";
  manager_confirmed_at?: Date | string;
  manager_confirmed_by_id?: string;
  manager_confirmed_by_name?: string;
  manager_confirmed_by_role?: Role;
  created_at: Date | string;
  backdated?: boolean;
  group_id?: string;
  grouped_with?: string | null;
}

export interface PressureReading {
  _id?: string;
  engine_id: string;
  engine_name: string;
  reading_date: Date | string;
  load_kw: number | null;
  pressure_bar: number | null;
  status?: string | null;
  new_type?: boolean;
  note?: string | null;
  uploaded_by?: string;
  created_at?: Date | string;
}

export interface EquipmentInfo {
  _id?: string;
  stable_id?: string;
  engine_name: string;
  kaver_tipi?: string;
  hava_filtresi?: string;
  krankcase?: string;
  esanjor_tipi?: string;
  dungs?: string;
  radyator_tipi?: string;
  alternator_tipi?: string;
  not?: string;
}

export interface SessionUser {
  id: string;
  full_name: string;
  role: Role;
}

export type NotificationStatus = "gecikmis" | "kritik" | "yaklasiyor" | "system";

export interface Notification {
  _id?: string;
  user_id: string;
  type: "maintenance" | "system";
  status: NotificationStatus;
  title: string;
  message: string;
  href?: string;
  dedupe_key?: string;
  read_at?: Date | string | null;
  created_at: Date | string;
  updated_at?: Date | string;
  /** Bildirimin kullanıcıya yeni bir olay olarak son üretildiği zaman. */
  last_notified_at?: Date | string;
  /** Liste sıralaması için kalıcı ve indexlenebilir olay zamanı. */
  sort_at?: Date | string;
}
