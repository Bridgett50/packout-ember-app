// Preferred contact method and contact-attempt rules. Call, text, or email only.
// A custom text is refused without a text opt-in consent record and on the $0
// path until an upgraded SMS account is approved. This module never sends a
// message and never reads a .env file.
export type ContactMethod = "call" | "text" | "email";

export type ContactConsent = {
  who_consented: string;
  phone: string;
  consented_at: string;
  method: string;
  words: string;
} | null;

export function isContactMethod(value: string): value is ContactMethod {
  return value === "call" || value === "text" || value === "email";
}

export function smsPathUpgraded(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.PACKOUT_SMS_UPGRADED ?? "").trim().toLowerCase();
  return v === "yes" || v === "1" || v === "true";
}

export function flagTextOnZeroPath(method: ContactMethod, env: Record<string, string | undefined> = process.env): boolean {
  return method === "text" && !smsPathUpgraded(env);
}

export function assertContactAttempt(input: {
  preferred: string;
  channel: string;
  consent: ContactConsent;
  smsUpgraded: boolean;
  customBody?: string;
}): { ok: true; channel: ContactMethod } {
  if (!isContactMethod(input.preferred)) {
    throw new Error("Preferred contact method must be call, text, or email.");
  }
  if (!isContactMethod(input.channel)) {
    throw new Error("Contact channel must be call, text, or email.");
  }
  if (input.channel !== input.preferred) {
    throw new Error(`A ${input.channel} contact is refused when the preferred method is ${input.preferred}.`);
  }
  if (input.channel === "text") {
    const consent = input.consent;
    const hasConsent = Boolean(consent && consent.who_consented.trim() && consent.phone.trim() && consent.consented_at.trim() && consent.words.trim());
    if (!hasConsent) throw new Error("A custom text is refused without a text opt-in consent record.");
    if (!input.smsUpgraded) {
      throw new Error("A custom text is not approved on the $0 path until an upgraded SMS account exists. The job is flagged.");
    }
  }
  return { ok: true, channel: input.channel };
}
