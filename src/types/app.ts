export type UserRole = 'admin' | 'staff';
export type UserStatus = 'active' | 'locked';
export type ProductType = 'normal' | 'skin';
export type FruitCategory = 'normal' | 'skin' | 'new_update';
export type ProductStatus = 'active' | 'hidden';
export type TransactionType = 'import' | 'export' | 'transfer' | 'adjustment';
export type TransactionStatus = 'completed' | 'cancelled';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  avatarUrl: string | null;
  status: UserStatus;
  createdAt: string;
  warehouseId?: number | null;
  warehouseName?: string | null;
}

export interface Warehouse {
  id: number;
  name: string;
  ownerUserId: number;
  ownerDisplayName: string;
  ownerUsername: string;
  ownerRole?: UserRole;
  description: string;
  status: 'active' | 'inactive';
  totalQuantity: number;
  normalQuantity: number;
  skinQuantity: number;
  totalInventoryValue?: number; // ADMIN only
  createdAt: string;
}

export interface FruitProduct {
  id: number;
  sku: string;
  name: string;
  productType: ProductType;
  fruitCategory?: FruitCategory;
  baseFruitId: number | null;
  baseFruitName: string | null;
  skinName: string | null;
  imageUrl: string | null;
  description: string;
  defaultCostPrice?: number; // ADMIN only — stripped on backend for staff
  salePrice: number;
  stockManaged?: number;
  status: ProductStatus;
  totalQuantity: number;
  createdAt: string;
  updatedAt: string;
}

export interface WarehouseStockItem {
  warehouseId: number;
  warehouseName: string;
  ownerDisplayName: string;
  ownerRole?: UserRole;
  fruitId: number;
  sku: string;
  fruitName: string;
  productType: ProductType;
  fruitCategory?: FruitCategory;
  baseFruitId: number | null;
  baseFruitName: string | null;
  skinName: string | null;
  imageUrl: string | null;
  description: string;
  salePrice: number;
  defaultCostPrice?: number; // ADMIN only
  fifoInventoryCost?: number; // ADMIN only
  quantity: number;
  status: ProductStatus;
  updatedAt: string;
}

export interface TransactionRecord {
  id: number;
  code: string;
  type: TransactionType;
  status?: TransactionStatus;
  sourceWarehouseId: number | null;
  sourceWarehouseName: string | null;
  targetWarehouseId: number | null;
  targetWarehouseName: string | null;
  performedByUserId: number;
  performedByName: string;
  performedByRole?: UserRole;
  createdByUserId: number;
  createdByName: string;
  totalQuantity: number;
  totalRevenue?: number;
  totalCost?: number;
  totalProfit?: number;
  transactionDate: string;
  vnDate: string;
  note: string;
  createdAt: string;
  updatedAt?: string | null;
  items: TransactionItemRecord[];
  bills: TransactionBillRecord[];
}

export interface TransactionItemRecord {
  id: number;
  fruitId: number;
  sku: string;
  fruitName: string;
  productType: ProductType;
  fruitCategory?: FruitCategory;
  skinName: string | null;
  imageUrl: string | null;
  quantity: number;
  unitCost?: number;
  unitSalePrice: number;
  lineRevenue?: number;
  lineCost?: number;
  lineProfit?: number;
}

export interface TransactionBillRecord {
  id: number;
  transactionId: number;
  transactionCode: string;
  transactionType: TransactionType;
  transactionStatus?: TransactionStatus;
  vnDate: string;
  transactionDate: string;
  performedByName: string;
  performedByRole?: UserRole;
  warehouseLabel: string;
  fruitSummary: string;
  totalQuantity: number;
  unitCost?: number;
  unitSalePrice: number;
  totalAmount?: number;
  totalCost?: number;
  totalProfit?: number;
  imageUrl: string;
  originalFilename: string;
  note: string;
  createdAt: string;
}

export interface ChatRoom {
  id: number;
  type: 'group' | 'direct';
  name: string;
  otherUserId: number | null;
  otherUserName: string | null;
  otherUserAvatar: string | null;
  otherUserRole: UserRole | null;
  lastMessage: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
}

export interface ChatMessage {
  id: number;
  roomId: number;
  senderId: number;
  senderName: string;
  senderRole: UserRole;
  senderAvatar: string | null;
  content: string;
  imageUrl: string | null;
  createdAt: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  body: string;
  type: 'catalog' | 'transaction' | 'announcement' | 'system';
  isRead: boolean;
  createdByName: string;
  createdByRole?: UserRole;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  actorUserId: number;
  actorName: string;
  actorRole?: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}

export interface AnalyticsDashboard {
  kpis: {
    todayRevenue: number;
    todayImportCapital: number;
    todayProfit: number;
    todaySoldQty: number;
    totalStockQty: number;
    totalNormalStockQty: number;
    totalSkinStockQty: number;
    totalWarehouses: number;
    totalInventoryCapital: number;
    weekRevenue: number;
    weekProfit: number;
    monthRevenue: number;
    monthProfit: number;
    periodRevenue: number;
    periodImportCapital: number;
    periodCostOfGoods: number;
    periodProfit: number;
    periodSoldQty: number;
  };
  dailySeries: Array<{
    date: string;
    revenue: number;
    profit: number;
    importCapital: number;
    soldQty: number;
  }>;
  weeklySeries: Array<{
    label: string;
    revenue: number;
    profit: number;
  }>;
  monthlySeries: Array<{
    label: string;
    revenue: number;
    profit: number;
  }>;
  staffComparison: Array<{
    userId: number;
    displayName: string;
    role: UserRole;
    revenue: number;
    profit: number;
    soldQty: number;
    txCount: number;
  }>;
  warehouseComparison: Array<{
    warehouseId: number;
    warehouseName: string;
    revenue: number;
    profit: number;
    soldQty: number;
    currentStock: number;
  }>;
}
