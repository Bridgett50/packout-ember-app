// Twilio trial voice and SMS helpers. The $0 path uses a fake transport or a
// recorded fixture. This module never reads a .env file and never dials live.
export const DIAL_VENDOR = "Twilio";
export const TRIAL_SMS_TEMPLATES = ["sms_appointment_reminders"] as const;
export type TrialSmsTemplate = (typeof TRIAL_SMS_TEMPLATES)[number];

export type TwilioCall = { to: string; twiml: string; from?: string };
export type TwilioText = { to: string; template?: string; body?: string };

export type SmsSink = { texts: TwilioText[]; send(text: TwilioText): Promise<void> };

export function isTrialSmsTemplate(value: string): value is TrialSmsTemplate {
  return (TRIAL_SMS_TEMPLATES as readonly string[]).includes(value);
}

export function isVerifiedUsNumber(phone: string): boolean {
  const digits = phone.replace(/[^\d]/g, "");
  return digits.length === 11 && digits.startsWith("1");
}

export function twilioFakeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.PACKOUT_TWILIO_FAKE ?? env.APP_MODE ?? "").trim().toLowerCase();
  return v === "yes" || v === "true" || v === "1" || v === "replay";
}

export function twilioForcedFailure(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.PACKOUT_TWILIO_FAIL ?? "").trim().toLowerCase();
  return v === "yes" || v === "true" || v === "1";
}

export function assertCallTwiml(twiml: string): string {
  const text = String(twiml ?? "");
  if (!/<(Say|Play)\b/i.test(text)) {
    throw new Error("A trial call must use custom TwiML <Say> or <Play>.");
  }
  return text;
}

export function assertTrialSms(input: { to: string; template?: string; body?: string; trial: boolean; verifiedUs: boolean }): { template: TrialSmsTemplate } {
  if (input.trial && input.body && input.body.trim()) {
    throw new Error("A custom SMS body is refused on the Twilio trial path. Use a named template.");
  }
  const template = String(input.template ?? "").trim();
  if (input.trial && !isTrialSmsTemplate(template)) {
    throw new Error("A trial SMS, if sent at all, must use a named Twilio template such as sms_appointment_reminders.");
  }
  if (input.trial && !input.verifiedUs) {
    throw new Error("A trial SMS can only be sent to a verified US number.");
  }
  return { template: template as TrialSmsTemplate };
}

export function createMemorySms(): SmsSink {
  const texts: TwilioText[] = [];
  return {
    texts,
    async send(text) {
      texts.push(text);
    },
  };
}

export async function sendTrialSms(input: { to: string; template?: string; body?: string; trial: boolean; verifiedUs: boolean }, sink: SmsSink = createMemorySms()): Promise<{ ok: true; template: TrialSmsTemplate }> {
  const allowed = assertTrialSms(input);
  await sink.send({ to: input.to, template: allowed.template, body: "" });
  return { ok: true, template: allowed.template };
}
