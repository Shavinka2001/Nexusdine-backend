import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WhatsAppMode } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

export interface ReceiptLineItem {
  name: string;
  quantity: number;
  totalPrice: number | string;
}

export interface DigitalReceiptOrderDetails {
  orderNumber: string;
  restaurantName?: string;
  branchName?: string;
  tableNumber?: string | null;
  items: ReceiptLineItem[];
  subTotal: number | string;
  taxTotal: number | string;
  serviceCharge: number | string;
  grandTotal: number | string;
  paymentMethod?: string | null;
  currency?: string;
}

export interface WhatsAppCredentials {
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

/** Shape stored under Tenant.settings.whatsappByok */
export interface TenantWhatsAppByokSettings {
  accountSid?: string;
  authToken?: string;
  fromNumber?: string;
}

export interface SendReceiptResult {
  ok: boolean;
  mock: boolean;
  skipped?: boolean;
  reason?: string;
  sid?: string;
  creditsRemaining?: number;
}

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);
  private readonly forceMock: boolean;
  private readonly apiBase: string;
  private readonly envFallback: WhatsAppCredentials | null;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.forceMock =
      this.config.get<string>('WHATSAPP_MOCK')?.toLowerCase() === 'true';
    this.apiBase =
      this.config.get<string>('WHATSAPP_API_BASE')?.trim() ||
      'https://api.twilio.com/2010-04-01';

    const sid = this.config.get<string>('WHATSAPP_ACCOUNT_SID')?.trim();
    const token = this.config.get<string>('WHATSAPP_AUTH_TOKEN')?.trim();
    const from =
      this.config.get<string>('WHATSAPP_FROM_NUMBER')?.trim() ||
      'whatsapp:+14155238886';
    this.envFallback =
      sid && token ? { accountSid: sid, authToken: token, fromNumber: from } : null;

    if (this.forceMock) {
      this.logger.warn('WhatsAppService: WHATSAPP_MOCK=true (console fallback)');
    }
  }

  /**
   * Dispatch a digital receipt using tenant SHARED credits or CUSTOM (BYOK) keys.
   * SHARED path decrements whatsappCredits atomically only when a credit is available.
   */
  async sendDigitalReceipt(
    tenantId: string,
    phone: string,
    customerName: string,
    orderDetails: DigitalReceiptOrderDetails,
    pointsEarned: number,
  ): Promise<SendReceiptResult> {
    const normalized = this.normalizePhone(phone);
    if (!normalized) {
      this.logger.warn(`Skipping WhatsApp receipt — invalid phone: ${phone}`);
      return { ok: false, mock: false, skipped: true, reason: 'invalid_phone' };
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        whatsappMode: true,
        whatsappCredits: true,
        settings: true,
      },
    });

    if (!tenant) {
      this.logger.warn(`Skipping WhatsApp — tenant not found: ${tenantId}`);
      return { ok: false, mock: false, skipped: true, reason: 'tenant_not_found' };
    }

    const body = this.formatReceiptMessage(
      customerName,
      {
        ...orderDetails,
        restaurantName: orderDetails.restaurantName || tenant.name,
      },
      pointsEarned,
    );

    if (tenant.whatsappMode === WhatsAppMode.CUSTOM) {
      return this.dispatchCustom(tenant.id, tenant.settings, normalized, body);
    }

    return this.dispatchShared(tenant.id, tenant.whatsappCredits, normalized, body);
  }

  private async dispatchCustom(
    tenantId: string,
    settings: unknown,
    toPhone: string,
    body: string,
  ): Promise<SendReceiptResult> {
    const creds = this.resolveCustomCredentials(settings);
    if (!creds) {
      this.logger.warn(
        `[WhatsApp CUSTOM] Tenant ${tenantId} missing BYOK credentials — receipt not sent`,
      );
      return {
        ok: false,
        mock: false,
        skipped: true,
        reason: 'missing_custom_credentials',
      };
    }

    return this.dispatchWithCredentials(creds, toPhone, body, {
      mode: 'CUSTOM',
      tenantId,
    });
  }

  private async dispatchShared(
    tenantId: string,
    currentCredits: number,
    toPhone: string,
    body: string,
  ): Promise<SendReceiptResult> {
    if (currentCredits <= 0) {
      this.logger.warn(
        `[WhatsApp SHARED] Tenant ${tenantId} has 0 credits — receipt not sent. Top-up required.`,
      );
      return {
        ok: false,
        mock: false,
        skipped: true,
        reason: 'insufficient_credits',
        creditsRemaining: 0,
      };
    }

    // Atomic debit only when credits remain (prevents races)
    const debited = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.tenant.updateMany({
        where: { id: tenantId, whatsappCredits: { gt: 0 } },
        data: { whatsappCredits: { decrement: 1 } },
      });
      if (updated.count === 0) return null;
      const row = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { whatsappCredits: true },
      });
      return row?.whatsappCredits ?? 0;
    });

    if (debited === null) {
      this.logger.warn(
        `[WhatsApp SHARED] Tenant ${tenantId} credits exhausted during debit race — receipt not sent`,
      );
      return {
        ok: false,
        mock: false,
        skipped: true,
        reason: 'insufficient_credits',
        creditsRemaining: 0,
      };
    }

    const creds = await this.resolveSharedCredentials();
    const result = await this.dispatchWithCredentials(creds, toPhone, body, {
      mode: 'SHARED',
      tenantId,
    });

    if (!result.ok && !result.mock) {
      // Refund credit on hard send failure (not mock)
      await this.prisma.tenant.update({
        where: { id: tenantId },
        data: { whatsappCredits: { increment: 1 } },
      });
      this.logger.warn(
        `[WhatsApp SHARED] Refunded 1 credit to tenant ${tenantId} after send failure`,
      );
      return { ...result, creditsRemaining: debited + 1 };
    }

    return { ...result, creditsRemaining: debited };
  }

  private async resolveSharedCredentials(): Promise<WhatsAppCredentials | null> {
    const global = await this.prisma.globalSetting.findUnique({
      where: { id: 'default' },
    });

    const sid = global?.globalWhatsappSid?.trim();
    const token = global?.globalWhatsappToken?.trim();
    const phone =
      global?.globalWhatsappPhone?.trim() ||
      this.envFallback?.fromNumber ||
      'whatsapp:+14155238886';

    if (sid && token) {
      return { accountSid: sid, authToken: token, fromNumber: phone };
    }

    // Dev fallback to .env when GlobalSetting is empty
    return this.envFallback;
  }

  resolveCustomCredentials(settings: unknown): WhatsAppCredentials | null {
    const byok = this.readByok(settings);
    const sid = byok?.accountSid?.trim();
    const token = byok?.authToken?.trim();
    const from = byok?.fromNumber?.trim();
    if (!sid || !token || !from) return null;
    return {
      accountSid: sid,
      authToken: token,
      fromNumber: from.startsWith('whatsapp:') ? from : `whatsapp:${from}`,
    };
  }

  readByok(settings: unknown): TenantWhatsAppByokSettings | null {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return null;
    }
    const raw = (settings as Record<string, unknown>).whatsappByok;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return raw as TenantWhatsAppByokSettings;
  }

  private async dispatchWithCredentials(
    creds: WhatsAppCredentials | null,
    toPhone: string,
    body: string,
    meta: { mode: string; tenantId: string },
  ): Promise<SendReceiptResult> {
    const useMock = this.forceMock || !creds;

    if (useMock) {
      this.logger.log(
        `[MOCK WhatsApp ${meta.mode} → ${toPhone}] tenant=${meta.tenantId}\n${body}`,
      );
      await this.logUsage(meta.tenantId, 'WHATSAPP', {
        mode: meta.mode,
        mock: true,
      });
      return { ok: true, mock: true };
    }

    const url = `${this.apiBase}/Accounts/${creds!.accountSid}/Messages.json`;
    const params = new URLSearchParams({
      To: `whatsapp:${toPhone}`,
      From: creds!.fromNumber,
      Body: body,
    });

    try {
      const { data } = await firstValueFrom(
        this.http.post<{ sid?: string }>(url, params.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          auth: {
            username: creds!.accountSid,
            password: creds!.authToken,
          },
        }),
      );
      this.logger.log(
        `WhatsApp ${meta.mode} receipt sent to ${toPhone} (sid=${data?.sid ?? 'n/a'})`,
      );
      await this.logUsage(meta.tenantId, 'WHATSAPP', {
        sid: data?.sid,
        mode: meta.mode,
        mock: false,
      });
      return { ok: true, mock: false, sid: data?.sid };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `WhatsApp ${meta.mode} send failed for ${toPhone}: ${message}`,
      );
      return { ok: false, mock: false };
    }
  }

  private async logUsage(
    tenantId: string,
    channel: 'WHATSAPP' | 'SMS',
    meta: Record<string, unknown>,
  ) {
    try {
      await this.prisma.messageUsageLog.create({
        data: {
          tenantId,
          channel,
          meta: meta as object,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to record message usage: ${message}`);
    }
  }

  private formatReceiptMessage(
    customerName: string,
    order: DigitalReceiptOrderDetails,
    pointsEarned: number,
  ): string {
    const currency = order.currency ?? 'LKR';
    const fmt = (v: number | string) =>
      `${currency} ${Number(v).toLocaleString('en-LK', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

    const brand = order.restaurantName?.trim() || 'NexusDine';
    const lines: string[] = [
      `🧾 *${brand} — Digital Receipt*`,
      '',
      `Hello ${customerName.trim() || 'Guest'}!`,
      `Thank you for dining with us.`,
      '',
      `📋 *Order* ${order.orderNumber}`,
    ];

    if (order.branchName) lines.push(`📍 ${order.branchName}`);
    if (order.tableNumber) lines.push(`🪑 Table ${order.tableNumber}`);
    lines.push('────────────────');

    for (const item of order.items) {
      lines.push(
        `• ${item.quantity}× ${item.name} — ${fmt(item.totalPrice)}`,
      );
    }

    lines.push('────────────────');
    lines.push(`Subtotal: ${fmt(order.subTotal)}`);
    if (Number(order.taxTotal) > 0) {
      lines.push(`Tax: ${fmt(order.taxTotal)}`);
    }
    if (Number(order.serviceCharge) > 0) {
      lines.push(`Service charge: ${fmt(order.serviceCharge)}`);
    }
    lines.push(`*Grand Total: ${fmt(order.grandTotal)}*`);

    if (order.paymentMethod) {
      lines.push(`Payment: ${order.paymentMethod}`);
    }

    if (pointsEarned > 0) {
      lines.push('');
      lines.push(`⭐ You earned *${pointsEarned} loyalty points* on this visit!`);
    }

    lines.push('');
    lines.push('_Powered by NexusDine_');
    lines.push('We hope to see you again soon! 🙏');

    return lines.join('\n');
  }

  private normalizePhone(raw: string): string | null {
    const digits = raw.replace(/[^\d+]/g, '');
    if (!digits) return null;

    let phone = digits;
    if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
    if (phone.startsWith('0') && phone.length === 10) {
      phone = `+94${phone.slice(1)}`;
    }
    if (!phone.startsWith('+')) {
      if (phone.length >= 10) phone = `+${phone}`;
      else return null;
    }
    if (phone.length < 11) return null;
    return phone;
  }
}
