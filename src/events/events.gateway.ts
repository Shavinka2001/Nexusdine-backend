import { BadRequestException, Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { resolveCorsOrigin } from '../common/cors.config';
import { TableSessionService } from './table-session.service';
import {
  WAITER_REQUEST_LABELS,
  type CartUpdatedPayload,
  type GuestRecoveryAlertPayload,
  type OrderPlacedPayload,
  type OrderStatusPayload,
  type SharedCartItem,
  type TablePresencePayload,
  type WaiterAlertPayload,
  type WaiterRequestType,
} from './table-session.types';

export type { OrderStatusPayload, GuestRecoveryAlertPayload };
export type {
  CartUpdatedPayload,
  OrderPlacedPayload,
  TablePresencePayload,
  WaiterAlertPayload,
  WaiterRequestType,
  SharedCartItem,
} from './table-session.types';

@WebSocketGateway({
  cors: {
    origin: resolveCorsOrigin(),
    credentials: true,
  },
  namespace: '/',
})
export class EventsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(EventsGateway.name);

  constructor(private readonly tableSessions: TableSessionService) {}

  afterInit() {
    this.logger.log('WebSocket gateway initialized');
  }

  handleConnection(client: Socket) {
    this.logger.debug(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.debug(`Client disconnected: ${client.id}`);
    const result = this.tableSessions.removeDinerBySocket(client.id);
    if (result) {
      this.emitTablePresence(result.session.tableId);
    }
  }

  /** Guest / kitchen clients join a room for a specific order */
  @SubscribeMessage('joinOrder')
  handleJoinOrder(client: Socket, payload: { orderId?: string }) {
    const orderId = payload?.orderId?.trim();
    if (!orderId) return { ok: false, error: 'orderId is required' };
    const room = this.orderRoom(orderId);
    void client.join(room);
    return { ok: true, room };
  }

  /** Floor clients join a room for a dining table */
  @SubscribeMessage('joinTable')
  handleJoinTable(client: Socket, payload: { tableId?: string }) {
    const tableId = payload?.tableId?.trim();
    if (!tableId) return { ok: false, error: 'tableId is required' };
    const room = this.tableRoom(tableId);
    void client.join(room);
    return { ok: true, room };
  }

  /**
   * QR guests join the collaborative table session (shared cart + presence).
   * Room: `table:{tableId}` (alias of room:table:[tableId]).
   */
  @SubscribeMessage('joinTableSession')
  handleJoinTableSession(
    client: Socket,
    payload: {
      tableId?: string;
      guestId?: string;
      displayName?: string;
      tenantId?: string;
      branchId?: string;
    },
  ) {
    const tableId = payload?.tableId?.trim();
    const guestId = payload?.guestId?.trim();
    if (!tableId || !guestId) {
      return { ok: false, error: 'tableId and guestId are required' };
    }

    const room = this.tableRoom(tableId);
    void client.join(room);

    const session = this.tableSessions.upsertDiner(
      tableId,
      {
        guestId,
        displayName: payload.displayName?.trim() || 'Guest',
        socketId: client.id,
      },
      {
        tenantId: payload.tenantId?.trim(),
        branchId: payload.branchId?.trim(),
      },
    );

    this.emitTablePresence(tableId);

    return {
      ok: true,
      room,
      items: session.items,
      version: session.version,
      presence: this.tableSessions.presencePayload(session),
    };
  }

  @SubscribeMessage('leaveTableSession')
  handleLeaveTableSession(
    client: Socket,
    payload: { tableId?: string; guestId?: string },
  ) {
    const tableId = payload?.tableId?.trim();
    const guestId = payload?.guestId?.trim();
    if (!tableId || !guestId) return { ok: false };
    this.tableSessions.leaveDiner(tableId, guestId, client.id);
    void client.leave(this.tableRoom(tableId));
    this.emitTablePresence(tableId);
    return { ok: true };
  }

  /** Full shared-cart replace — broadcast `cartUpdated` to the table room */
  @SubscribeMessage('updateSharedCart')
  handleUpdateSharedCart(
    client: Socket,
    payload: {
      tableId?: string;
      guestId?: string;
      items?: SharedCartItem[];
      tenantId?: string;
      branchId?: string;
    },
  ) {
    const tableId = payload?.tableId?.trim();
    if (!tableId) return { ok: false, error: 'tableId is required' };
    if (!Array.isArray(payload.items)) {
      return { ok: false, error: 'items array is required' };
    }

    const session = this.tableSessions.setCart(tableId, payload.items, {
      tenantId: payload.tenantId?.trim(),
      branchId: payload.branchId?.trim(),
    });

    const cartPayload: CartUpdatedPayload = {
      tableId,
      items: session.items,
      version: session.version,
      updatedByGuestId: payload.guestId?.trim() ?? null,
    };

    this.server
      .to(this.tableRoom(tableId))
      .emit('cartUpdated', cartPayload);

    return { ok: true, version: session.version };
  }

  /**
   * Compile the shared cart into one PENDING PostgreSQL order and clear the cart.
   */
  @SubscribeMessage('placeSharedOrder')
  async handlePlaceSharedOrder(
    client: Socket,
    payload: {
      tableId?: string;
      tenantId?: string;
      branchId?: string;
      guestId?: string;
    },
  ) {
    const tableId = payload?.tableId?.trim();
    const tenantId = payload?.tenantId?.trim();
    const branchId = payload?.branchId?.trim();
    if (!tableId || !tenantId || !branchId) {
      return {
        ok: false,
        error: 'tableId, tenantId, and branchId are required',
      };
    }

    try {
      const order = await this.tableSessions.placeOrder({
        tableId,
        tenantId,
        branchId,
      });

      const statusPayload: OrderStatusPayload = {
        orderId: order.id,
        tableId: order.tableId,
        branchId: order.branchId,
        status: order.status,
        orderNumber: order.orderNumber,
        message: 'Your order has been received by the kitchen.',
      };

      this.emitOrderCreated(statusPayload);
      this.emitOrderStatusUpdated(statusPayload);

      const cartPayload: CartUpdatedPayload = {
        tableId,
        items: [],
        version: this.tableSessions.get(tableId)?.version ?? 0,
        updatedByGuestId: payload.guestId?.trim() ?? null,
      };
      this.server.to(this.tableRoom(tableId)).emit('cartUpdated', cartPayload);

      const placed: OrderPlacedPayload = {
        tableId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
      };
      this.server.to(this.tableRoom(tableId)).emit('orderPlaced', placed);

      return {
        ok: true,
        orderId: order.id,
        orderNumber: order.orderNumber,
      };
    } catch (err) {
      let message = 'Could not place order';
      if (err instanceof BadRequestException) {
        const res = err.getResponse();
        if (typeof res === 'string') message = res;
        else if (typeof res === 'object' && res && 'message' in res) {
          const m = (res as { message: string | string[] }).message;
          message = Array.isArray(m) ? m.join(', ') : m;
        }
      } else if (err instanceof Error) {
        message = err.message;
      }
      this.logger.warn(`placeSharedOrder failed: ${message}`);
      return { ok: false, error: message };
    }
  }

  /** Digital service bell — notify waiters/managers on the branch room */
  @SubscribeMessage('callWaiter')
  handleCallWaiter(
    client: Socket,
    payload: {
      tableId?: string;
      branchId?: string;
      tableNumber?: string;
      requestType?: WaiterRequestType;
      guestId?: string;
    },
  ) {
    const tableId = payload?.tableId?.trim();
    const branchId = payload?.branchId?.trim();
    const tableNumber = payload?.tableNumber?.trim() || '—';
    const requestType = payload?.requestType;

    if (!tableId || !branchId || !requestType) {
      return {
        ok: false,
        error: 'tableId, branchId, and requestType are required',
      };
    }

    if (!(requestType in WAITER_REQUEST_LABELS)) {
      return { ok: false, error: 'Invalid requestType' };
    }

    const alert: WaiterAlertPayload = {
      branchId,
      tableId,
      tableNumber,
      requestType,
      label: WAITER_REQUEST_LABELS[requestType],
      timestamp: new Date().toISOString(),
      guestId: payload.guestId?.trim() ?? null,
    };

    this.logger.warn(
      `Service bell → branch:${branchId} table=${tableNumber} type=${requestType}`,
    );
    this.server.to(this.branchRoom(branchId)).emit('waiterAlert', alert);

    // Soft ack to the calling table (all diners see confirmation potential)
    this.server.to(this.tableRoom(tableId)).emit('waiterCallAck', {
      ok: true,
      requestType,
      message: 'Staff has been notified. A waiter is on their way.',
    });

    return {
      ok: true,
      message: 'Staff has been notified. A waiter is on their way.',
    };
  }

  /** Managers / owners join a branch room for guest-recovery alerts */
  @SubscribeMessage('joinBranch')
  handleJoinBranch(client: Socket, payload: { branchId?: string }) {
    const branchId = payload?.branchId?.trim();
    if (!branchId) return { ok: false, error: 'branchId is required' };
    const room = this.branchRoom(branchId);
    void client.join(room);
    this.logger.debug(`Client ${client.id} joined ${room}`);
    return { ok: true, room };
  }

  @SubscribeMessage('leaveBranch')
  handleLeaveBranch(client: Socket, payload: { branchId?: string }) {
    const branchId = payload?.branchId?.trim();
    if (!branchId) return { ok: false };
    void client.leave(this.branchRoom(branchId));
    return { ok: true };
  }

  @SubscribeMessage('leaveOrder')
  handleLeaveOrder(client: Socket, payload: { orderId?: string }) {
    const orderId = payload?.orderId?.trim();
    if (!orderId) return { ok: false };
    void client.leave(this.orderRoom(orderId));
    return { ok: true };
  }

  emitOrderStatusUpdated(payload: OrderStatusPayload) {
    const rooms = [this.orderRoom(payload.orderId)];
    if (payload.tableId) rooms.push(this.tableRoom(payload.tableId));
    this.server.to(rooms).emit('orderStatusUpdated', payload);
  }

  emitOrderCreated(payload: OrderStatusPayload) {
    const rooms = [this.orderRoom(payload.orderId)];
    if (payload.tableId) rooms.push(this.tableRoom(payload.tableId));
    this.server.to(rooms).emit('orderCreated', payload);
  }

  emitGuestRecoveryAlert(payload: GuestRecoveryAlertPayload) {
    const room = this.branchRoom(payload.branchId);
    this.logger.warn(
      `Guest recovery alert → ${room} table=${payload.tableNumber} rating=${payload.rating}`,
    );
    this.server.to(room).emit('guestRecoveryAlert', payload);
  }

  private emitTablePresence(tableId: string) {
    const session = this.tableSessions.get(tableId);
    if (!session) {
      this.server.to(this.tableRoom(tableId)).emit('tablePresence', {
        tableId,
        diners: [],
        count: 0,
      } satisfies TablePresencePayload);
      return;
    }
    this.server
      .to(this.tableRoom(tableId))
      .emit('tablePresence', this.tableSessions.presencePayload(session));
  }

  orderRoom(orderId: string) {
    return `order:${orderId}`;
  }

  tableRoom(tableId: string) {
    return `table:${tableId}`;
  }

  branchRoom(branchId: string) {
    return `branch:${branchId}`;
  }
}
