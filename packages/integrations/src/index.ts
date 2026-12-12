/**
 * Provider contracts. Every external service sits behind one of these so it can be swapped, faked in
 * tests, and run against sandboxes only until go-live is approved. Implementations arrive in:
 * M3 (Daraja, payment links), M4 (eTIMS), M6 (OCR), M7 (messaging).
 *
 * Rules for every adapter:
 *  - credentials come from env / Supabase secrets, never from code;
 *  - a `mode` of 'sandbox' | 'production', defaulting to sandbox; production needs explicit approval;
 *  - every inbound callback is stored raw before processing, and processing is idempotent.
 */

export type Mode = 'sandbox' | 'production';
export type Cents = number;

/** Result of a call that may be retried by the job queue. */
export type Outcome<T> =
  { ok: true; value: T } | { ok: false; retryable: boolean; code: string; message: string };

// ---------- M-Pesa (Safaricom Daraja) ----------
export interface StkPushRequest {
  phone: string; // 2547XXXXXXXX
  amount: Cents; // whole shillings on the wire; adapters convert
  accountReference: string; // invoice number
  description: string;
}
export interface DarajaClient {
  readonly mode: Mode;
  stkPush(
    r: StkPushRequest,
  ): Promise<Outcome<{ checkoutRequestId: string; merchantRequestId: string }>>;
  transactionStatus(
    mpesaReceipt: string,
  ): Promise<Outcome<{ status: 'completed' | 'failed' | 'pending'; raw: unknown }>>;
  b2cPayment(r: {
    phone: string;
    amount: Cents;
    remarks: string;
    occasion?: string;
  }): Promise<Outcome<{ conversationId: string }>>;
}

// ---------- KRA eTIMS (OSCU, VSCU stub) ----------
export interface EtimsInvoiceAck {
  cuInvoiceNo: string;
  signature: string;
  internalData: string;
  qrCodeUrl: string;
  receivedAt: string;
}
export interface EtimsAdapter {
  readonly mode: Mode;
  readonly kind: 'OSCU' | 'VSCU';
  initialiseDevice(branchId: string): Promise<Outcome<{ deviceSerial: string }>>;
  registerItem(item: {
    code: string;
    name: string;
    classificationCode: string;
    packagingUnit: string;
    quantityUnit: string;
    taxType: string;
    price: Cents;
  }): Promise<Outcome<void>>;
  registerCustomer(c: { pin: string; name: string }): Promise<Outcome<void>>;
  submitSale(doc: {
    kind: 'invoice' | 'creditnote';
    number: string;
    originalNumber?: string;
    payload: unknown;
  }): Promise<Outcome<EtimsInvoiceAck>>;
  fetchPurchases(since: string): Promise<Outcome<unknown[]>>;
}

// ---------- Messaging (WhatsApp Cloud API, Africa's Talking SMS, email) ----------
export interface MessageProvider {
  readonly channel: 'whatsapp' | 'sms' | 'email';
  readonly mode: Mode;
  send(m: {
    to: string;
    template: string;
    params: Record<string, string>;
    attachmentUrl?: string;
  }): Promise<Outcome<{ providerId: string }>>;
}

// ---------- Online payment links (Pesapal or Paystack first) ----------
export interface PaymentLinkProvider {
  readonly name: string;
  readonly mode: Mode;
  createLink(r: {
    amount: Cents;
    currency: string;
    reference: string;
    description: string;
    customerEmail?: string;
    customerPhone?: string;
  }): Promise<Outcome<{ url: string; providerRef: string }>>;
  verify(providerRef: string): Promise<Outcome<{ paid: boolean; amount: Cents }>>;
}

// ---------- Receipt OCR ----------
export interface OcrProvider {
  readonly name: string;
  extract(
    image: Uint8Array,
    mime: string,
  ): Promise<
    Outcome<{ supplier?: string; date?: string; total?: Cents; kraPin?: string; cuNumber?: string }>
  >;
}

export { verifyStandardWebhook, signStandardWebhook } from './webhooks';
export { africasTalkingSms, type AfricasTalkingConfig } from './sms/africastalking';
