import { Prisma } from '@prisma/client';

export interface BranchTaxRates {
  vat: number;
  sscl: number;
  serviceCharge: number;
}

export function parseBranchTaxConfig(raw: unknown): BranchTaxRates {
  const cfg =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const toRate = (value: unknown, fallback = 0) => {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return n;
  };

  return {
    vat: toRate(cfg.vat, 0),
    sscl: toRate(cfg.sscl, 0),
    serviceCharge: toRate(cfg.serviceCharge, 0),
  };
}

/** Money helpers using Prisma.Decimal (2dp half-up) */
export function money(value: number | string | Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function calculateOrderTotals(
  subTotalInput: Prisma.Decimal,
  rates: BranchTaxRates,
) {
  const subTotal = money(subTotalInput);
  const vatAmount = money(subTotal.mul(rates.vat).div(100));
  const ssclAmount = money(subTotal.mul(rates.sscl).div(100));
  const taxTotal = money(vatAmount.add(ssclAmount));
  const serviceCharge = money(subTotal.mul(rates.serviceCharge).div(100));
  const grandTotal = money(subTotal.add(taxTotal).add(serviceCharge));

  return {
    subTotal,
    taxTotal,
    serviceCharge,
    grandTotal,
    breakdown: {
      vatRate: rates.vat,
      ssclRate: rates.sscl,
      serviceChargeRate: rates.serviceCharge,
      vatAmount,
      ssclAmount,
    },
  };
}
