// ஒரு வரிக்கு ஒரு JSON object — admin-core / OmzzaCloud logs-இல் வடிகட்ட, பகுப்பாய்வு செய்ய எளிது.
// Secrets, முழு email முகவரிகள் போன்றவற்றை இங்கே அனுப்பக் கூடாது (maskEmail பயன்படுத்தவும்).

type Level = "debug" | "info" | "warn" | "error";

export function log(level: Level, event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, event, ...fields, at: new Date().toISOString() });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}
