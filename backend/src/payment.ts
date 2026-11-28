// போலிக் கட்டணம் — உண்மையான payment சேவை எதுவும் அழைக்கப்படுவதில்லை.
// சோதனைக்கான கட்டுப்பாடுகள் (customer email-இல்):
//   +decline → எப்போதும் மறுப்பு,  +approve → எப்போதும் ஏற்பு,  +slow → 6 விநாடி தாமதம்,  +crash → exception
// இல்லையெனில் PAYMENT_DECLINE_RATE விகிதத்தில் சீரற்ற மறுப்பு.

export type PaymentResult =
  | { ok: true; reference: string }
  | { ok: false; reason: "card_declined" | "insufficient_funds" | "gateway_timeout" };

const DECLINE_REASONS = ["card_declined", "insufficient_funds", "gateway_timeout"] as const;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function randomUnit(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0]! / 2 ** 32;
}

function reference(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return "sim_" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function charge(email: string, delayMs: number, declineRate: number): Promise<PaymentResult> {
  const tag = email.toLowerCase().split("@")[0] ?? "";
  await sleep(tag.includes("+slow") ? 6000 : delayMs);
  if (tag.includes("+crash")) throw new Error("Simulated payment gateway crash");
  if (tag.includes("+approve")) return { ok: true, reference: reference() };
  if (tag.includes("+decline") || randomUnit() < declineRate) {
    return { ok: false, reason: DECLINE_REASONS[Math.floor(randomUnit() * DECLINE_REASONS.length)]! };
  }
  return { ok: true, reference: reference() };
}
