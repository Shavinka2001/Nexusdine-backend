export type WaiterRequestType =
  | 'REQUEST_WATER'
  | 'BRING_CUTLERY'
  | 'CASH_PAYMENT'
  | 'GENERAL_HELP';

export const WAITER_REQUEST_LABELS: Record<WaiterRequestType, string> = {
  REQUEST_WATER: 'Request Water',
  BRING_CUTLERY: 'Bring Cutlery',
  CASH_PAYMENT: 'Bill Please',
  GENERAL_HELP: 'Help',
};

export interface OrderStatusPayload {
  orderId: string;
  tableId: string | null;
  branchId: string;
  status: string;
  orderNumber?: string;
  message?: string;
}

export interface GuestRecoveryAlertPayload {
  branchId: string;
  tableNumber: string;
  rating: number;
  comment: string | null;
  timestamp: string;
  orderId?: string | null;
  feedbackId?: string;
}

export interface SharedCartVariant {
  id: string;
  name: string;
  additionalPrice: number;
}

export interface SharedCartAddOn {
  id: string;
  name: string;
  price: number;
}

export interface SharedCartItem {
  cartItemId: string;
  productId: string;
  name: string;
  price: number;
  quantity: number;
  variant: SharedCartVariant | null;
  addOns: SharedCartAddOn[];
  addedByGuestId?: string;
}

export interface TableDiner {
  guestId: string;
  displayName: string;
  color: string;
  socketId: string;
  joinedAt: string;
}

export interface TableSessionState {
  tableId: string;
  tenantId: string | null;
  branchId: string | null;
  items: SharedCartItem[];
  diners: Map<string, TableDiner>;
  version: number;
  updatedAt: string;
}

export interface CartUpdatedPayload {
  tableId: string;
  items: SharedCartItem[];
  version: number;
  updatedByGuestId?: string | null;
}

export interface TablePresencePayload {
  tableId: string;
  diners: Omit<TableDiner, 'socketId'>[];
  count: number;
}

export interface WaiterAlertPayload {
  branchId: string;
  tableId: string;
  tableNumber: string;
  requestType: WaiterRequestType;
  label: string;
  timestamp: string;
  guestId?: string | null;
}

export interface OrderPlacedPayload {
  tableId: string;
  orderId: string;
  orderNumber: string;
  branchId: string;
}
