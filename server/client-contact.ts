// Contact the client to offer and confirm the inspection. Calls go through the
// Twilio trial helper with a fake transport on the $0 path. Email is recorded
// in an outbox. Custom texts do not complete the contacted step until SMS is
// upgraded. muse-ember-1.0 may draft a script; this module never makes a live
// Ember call.
import { canCompleteContactedStep } from "./intake-pipeline.ts";
import { flagTextOnZeroPath, type ContactMethod } from "./contact.ts";
import { assertCallTwiml, DIAL_VENDOR, twilioForcedFailure, type TwilioCall, type TwilioText } from "./voice/twilio.ts";

export const contactScriptModel = "muse-ember-1.0";

export type InspectionAppointment = {
  status: string;
  starts_at: string;
  ends_at: string;
  with: string;
  location: string;
  notes: string;
};

export type ContactTransport = {
  calls: TwilioCall[];
  emails: { to: string; body: string }[];
  texts: TwilioText[];
  failCalls?: boolean;
  placeCall(call: TwilioCall): Promise<void>;
  sendEmail(email: { to: string; body: string }): Promise<void>;
  sendSms(text: TwilioText): Promise<void>;
};

export function createMemoryTransport(opts: { failCalls?: boolean } = {}): ContactTransport {
  const calls: TwilioCall[] = [];
  const emails: { to: string; body: string }[] = [];
  const texts: TwilioText[] = [];
  return {
    calls,
    emails,
    texts,
    failCalls: opts.failCalls,
    async placeCall(call) {
      if (opts.failCalls || twilioForcedFailure()) throw new Error("Twilio trial call failed (fake).");
      assertCallTwiml(call.twiml);
      calls.push(call);
    },
    async sendEmail(email) {
      emails.push(email);
    },
    async sendSms(text) {
      texts.push(text);
    },
  };
}

export function draftInspectionScript(input: { appointment: InspectionAppointment }): { model: string; live: false; text: string } {
  return {
    model: contactScriptModel,
    live: false,
    text: `This is a MOCK inspection offer for ${input.appointment.starts_at}.`,
  };
}

export type ContactResult = {
  ok: boolean;
  called: boolean;
  emailed: boolean;
  texted: boolean;
  contacted: boolean;
  logged: boolean;
  flagged_text_unproven?: boolean;
  appointment: InspectionAppointment | null;
  vendor?: string;
  error?: string;
};

export async function contactClient(
  input: {
    method: ContactMethod | string;
    to: string;
    twiml?: string;
    body?: string;
    appointment: InspectionAppointment;
    smsUpgraded?: boolean;
  },
  transport: ContactTransport = createMemoryTransport(),
): Promise<ContactResult> {
  const method = input.method as ContactMethod;
  const base: ContactResult = { ok: false, called: false, emailed: false, texted: false, contacted: false, logged: true, appointment: null };
  if (method === "text" && !input.smsUpgraded) {
    return { ...base, flagged_text_unproven: flagTextOnZeroPath("text"), error: "A custom text does not complete the contacted step on the $0 path." };
  }
  if (!canCompleteContactedStep({ method, channel: method, smsUpgraded: Boolean(input.smsUpgraded) })) {
    return { ...base, flagged_text_unproven: method === "text", error: "The contacted step cannot be completed by that method on the $0 path." };
  }
  try {
    if (method === "call") {
      await transport.placeCall({ to: input.to, twiml: assertCallTwiml(String(input.twiml ?? "")) });
      return { ok: true, called: true, emailed: false, texted: false, contacted: true, logged: true, appointment: input.appointment, vendor: DIAL_VENDOR };
    }
    if (method === "email") {
      await transport.sendEmail({ to: input.to, body: String(input.body ?? draftInspectionScript({ appointment: input.appointment }).text) });
      return { ok: true, called: false, emailed: true, texted: false, contacted: true, logged: true, appointment: input.appointment, vendor: "email" };
    }
    return { ...base, error: "Unsupported contact method." };
  } catch (e) {
    return { ...base, error: (e as Error).message };
  }
}
