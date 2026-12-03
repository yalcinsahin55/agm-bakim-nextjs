import { FIELDS } from "../_lib/types";
import type { EquipmentInfo, FieldKey, FieldValues } from "../_lib/types";
import EquipmentFieldInputs from "./EquipmentFieldInputs";

interface EquipmentInfoCardProps {
  item: EquipmentInfo;
  isEditing: boolean;
  canEdit: boolean;
  editFields: FieldValues;
  saving: boolean;
  onStartEdit: (item: EquipmentInfo) => void;
  onFieldChange: (key: FieldKey, value: string) => void;
  onCancelEdit: () => void;
  onSave: () => void;
}

export default function EquipmentInfoCard({ item, isEditing, canEdit, editFields, saving, onStartEdit, onFieldChange, onCancelEdit, onSave }: EquipmentInfoCardProps) {
  return (
    <div className={`bg-panel border rounded-card p-3.5 transition-all ${isEditing ? "border-teal/40" : "border-border hover:border-borderlt"}`}>
      <div className="flex items-center justify-between mb-1.5">
        <div className="text-[13.5px] font-bold text-text">{item.engine_name || "İsimsiz Motor"}</div>
        {!isEditing && (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <a
              href={`/api/equipment-info/${encodeURIComponent(item._id)}/export?format=xlsx`}
              download
              aria-label={`${item.engine_name || "Motor"} bilgi kartını Excel olarak indir`}
              className="rounded-lg border border-teal/40 bg-teal/10 px-2 py-1 text-[10px] font-bold text-teal transition hover:bg-teal/20"
            >Excel</a>
            <a
              href={`/api/equipment-info/${encodeURIComponent(item._id)}/export?format=pdf`}
              download
              aria-label={`${item.engine_name || "Motor"} bilgi kartını PDF olarak indir`}
              className="rounded-lg border border-amber/40 bg-amber/10 px-2 py-1 text-[10px] font-bold text-amber transition hover:bg-amber/20"
            >PDF</a>
            {canEdit && (
              <button onClick={() => onStartEdit(item)} className="rounded-lg border border-teal/40 px-2.5 py-1 text-[11px] font-bold text-teal transition hover:bg-teal/10">Düzenle</button>
            )}
          </div>
        )}
      </div>

      {isEditing ? (
        <div className="animate-fade-in">
          <EquipmentFieldInputs values={editFields} onChange={onFieldChange} />
          <div className="flex gap-2 mt-3">
            <button onClick={onCancelEdit} className="flex-1 py-2 rounded-lg border border-border text-muted font-bold text-[12px] hover:bg-panel2 transition">Vazgeç</button>
            <button onClick={onSave} disabled={saving} className="flex-1 py-2 rounded-lg bg-teal text-on-teal font-bold text-[12px] disabled:opacity-50 hover:brightness-110 transition">
              {saving ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 border-2 border-on-teal/40 border-t-on-teal rounded-full animate-spin" />
                  Kaydediliyor...
                </span>
              ) : " Kaydet"}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {FIELDS.map(([key, label]) => item[key] ? (
            <div key={key} className="text-[11px]">
              <span className="text-faint">{label}: </span>
              <span className="text-muted">{item[key]}</span>
            </div>
          ) : null)}
        </div>
      )}
    </div>
  );
}
