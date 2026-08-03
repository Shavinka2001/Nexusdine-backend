import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertCustomerDto } from './dto/upsert-customer.dto';

function normalizePhone(phone: string) {
  const digits = phone.replace(/[\s()-]/g, '');
  if (digits.startsWith('+94')) return `0${digits.slice(3)}`;
  if (digits.startsWith('94') && digits.length === 11) return `0${digits.slice(2)}`;
  return digits;
}

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  private customerSelect = {
    id: true,
    tenantId: true,
    name: true,
    phone: true,
    email: true,
    loyaltyPoints: true,
    createdAt: true,
    updatedAt: true,
  } satisfies Prisma.CustomerSelect;

  async upsert(tenantId: string, dto: UpsertCustomerDto) {
    const phone = normalizePhone(dto.phone);
    const email = dto.email?.trim().toLowerCase() || null;

    return this.prisma.customer.upsert({
      where: {
        tenantId_phone: { tenantId, phone },
      },
      create: {
        tenantId,
        name: dto.name.trim(),
        phone,
        email,
      },
      update: {
        name: dto.name.trim(),
        email,
      },
      select: this.customerSelect,
    });
  }

  async findAll(tenantId: string, q?: string) {
    const query = q?.trim();
    return this.prisma.customer.findMany({
      where: {
        tenantId,
        ...(query
          ? {
              OR: [
                { name: { contains: query, mode: 'insensitive' } },
                { phone: { contains: query.replace(/[\s()-]/g, '') } },
              ],
            }
          : {}),
      },
      select: this.customerSelect,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async searchByPhone(tenantId: string, phone: string) {
    const normalized = normalizePhone(phone);
    const customer = await this.prisma.customer.findUnique({
      where: {
        tenantId_phone: { tenantId, phone: normalized },
      },
      select: this.customerSelect,
    });

    if (!customer) {
      throw new NotFoundException('Customer not found for this phone number');
    }

    return customer;
  }

  async getHistory(tenantId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId },
      select: {
        ...this.customerSelect,
        transactions: {
          orderBy: { createdAt: 'desc' },
          take: 100,
          select: {
            id: true,
            orderId: true,
            points: true,
            type: true,
            note: true,
            createdAt: true,
            order: {
              select: {
                id: true,
                orderNumber: true,
                grandTotal: true,
                status: true,
              },
            },
          },
        },
      },
    });

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    return customer;
  }
}
