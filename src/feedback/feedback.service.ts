import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventsGateway } from '../events/events.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { CreateFeedbackDto } from './dto/create-feedback.dto';

@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
  ) {}

  async create(dto: CreateFeedbackDto) {
    const rating = dto.rating;
    const comment = dto.comment?.trim() || null;

    let tenantId = dto.tenantId?.trim();
    let branchId = dto.branchId?.trim();
    let orderId = dto.orderId?.trim() || null;
    let tableNumber: string | null = null;

    if (orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        include: {
          table: { select: { tableNumber: true } },
        },
      });
      if (!order) {
        throw new NotFoundException({
          statusCode: 404,
          error: 'Not Found',
          message: 'Order not found',
        });
      }
      tenantId = order.tenantId;
      branchId = order.branchId;
      tableNumber = order.table?.tableNumber ?? null;
    }

    if (!tenantId || !branchId) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'orderId or both tenantId and branchId are required',
      });
    }

    // Verify branch belongs to tenant (isolation)
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId, isActive: true },
      select: { id: true },
    });
    if (!branch) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid branch for tenant',
      });
    }

    const feedback = await this.prisma.feedback.create({
      data: {
        tenantId,
        branchId,
        orderId,
        rating,
        comment,
      },
    });

    if (rating <= 3) {
      this.events.emitGuestRecoveryAlert({
        branchId,
        tableNumber: tableNumber ?? '—',
        rating,
        comment,
        timestamp: feedback.createdAt.toISOString(),
        orderId,
        feedbackId: feedback.id,
      });
    }

    return {
      id: feedback.id,
      rating: feedback.rating,
      recoveryTriggered: rating <= 3,
      message:
        rating <= 3
          ? 'Thank you — our team has been alerted and will assist shortly.'
          : 'Thank you for your feedback!',
    };
  }
}
