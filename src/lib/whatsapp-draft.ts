export type BackupWorkerSummary = {
  name: string;
  hub: string;
  appointment_fee_inr: number;
  slot_hold_amount_inr: number;
  freshness?: { state: string; label: string };
};

export type CancellationWhatsAppDraftInput = {
  customerName: string;
  cancelledWorkerName: string;
  hubDisplayName: string;
  date: string;
  slotTime: string;
  frozenAppointmentFeeInr: number;
  frozenSlotHoldInr: number;
  backupWorkers: BackupWorkerSummary[];
};

export function buildCancellationWhatsAppDraft(
  input: CancellationWhatsAppDraftInput,
): string {
  const {
    customerName,
    cancelledWorkerName,
    hubDisplayName,
    date,
    slotTime,
    frozenAppointmentFeeInr,
    frozenSlotHoldInr,
    backupWorkers,
  } = input;

  const holdText =
    frozenSlotHoldInr === 0
      ? "Koi slot-hold nahi laga tha (₹0), isliye koi refund nahi chahiye."
      : `Frozen simulated slot-hold ₹${frozenSlotHoldInr} safe hai aur refundable hai.`;

  const balance = frozenAppointmentFeeInr - frozenSlotHoldInr;

  let backupSection = "";
  if (backupWorkers.length > 0) {
    backupSection = "\n\nBackup options (same hub):\n";
    backupWorkers.slice(0, 2).forEach((bw, i) => {
      const holdLabel =
        bw.slot_hold_amount_inr === 0
          ? "Pay full on visit"
          : `Hold ₹${bw.slot_hold_amount_inr}`;
      const freshnessNote =
        bw.freshness?.state === "unconfirmed_stale"
          ? " (stale - recently unconfirmed)"
          : "";
      backupSection += `${i + 1}. ${bw.name} - ${bw.hub} - ₹${bw.appointment_fee_inr} fee, ${holdLabel}${freshnessNote}\n`;
    });
  }

  return `Namaste ${customerName},

${cancelledWorkerName} (${hubDisplayName}) aapke liye ${date} ke ${slotTime} slot mein available nahi hain — winter fog/illness ki wajah se. Maafi chahte hain.

${holdText}
Balance payable on visit: ₹${balance}

${backupSection}Kripya confirm karein jab aap rebook karwana chahte hain. Koi silent auto-rebooking nahi hoga — aapki confirmation ke baad hi koi naya slot lock hoga.

Dhanyavad,
Chowksetu Winter`;
}
