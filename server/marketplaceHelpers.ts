import crypto from 'crypto';
import type { DbExecutor } from './db.ts';

export function buildReferralCode(userId: number): string {
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `NXR${userId.toString(36).toUpperCase().padStart(3, '0')}${rand}`;
}

export async function creditLoyaltyPoints(
  tx: DbExecutor,
  input: { userId: number; orderId?: number | null; delta: number; reason: string }
): Promise<number> {
  if (!input.userId || !Number.isInteger(input.delta) || input.delta === 0) return 0;
  const userRow = await tx.get<{ loyalty_points: number }>('SELECT loyalty_points FROM users WHERE id = ?', input.userId);
  if (!userRow) return 0;
  const currentPts = Math.max(0, Number(userRow.loyalty_points || 0));
  const nextPts = Math.max(0, currentPts + input.delta);
  await tx.run('UPDATE users SET loyalty_points = ? WHERE id = ?', nextPts, input.userId);
  await tx.run(
    'INSERT INTO loyalty_transactions (user_id, order_id, points_delta, balance_after, reason) VALUES (?, ?, ?, ?, ?)',
    input.userId,
    input.orderId ?? null,
    input.delta,
    nextPts,
    input.reason.slice(0, 240)
  );
  return nextPts;
}

export async function awardOrderCompletionLoyalty(
  tx: DbExecutor,
  orderId: number,
  liveSettings: Record<string, unknown>
): Promise<void> {
  if (liveSettings.loyalty_enabled === false) return;
  const order = await tx.get<{
    id: number;
    customer_id: number | null;
    order_number: string;
    subtotal: number;
    discount_amount: number;
    loyalty_discount: number;
    loyalty_points_earned: number;
    payment_status: string;
    order_status: string;
  }>(
    'SELECT id, customer_id, order_number, subtotal, discount_amount, loyalty_discount, loyalty_points_earned, payment_status, order_status FROM orders WHERE id = ?',
    orderId
  );
  if (!order || !order.customer_id) return;
  if (order.payment_status !== 'verified' || order.order_status !== 'delivered') return;
  if (Number(order.loyalty_points_earned || 0) > 0) return;

  const pointsPer100 = Math.max(0, Number(liveSettings.loyalty_points_per_100_bdt ?? 2));
  const netSpend = Math.max(0, Number(order.subtotal || 0) - Number(order.discount_amount || 0) - Number(order.loyalty_discount || 0));
  const earned = Math.floor((netSpend / 100) * pointsPer100);
  if (earned <= 0) return;

  await tx.run('UPDATE orders SET loyalty_points_earned = ? WHERE id = ?', earned, order.id);
  await creditLoyaltyPoints(tx, {
    userId: order.customer_id,
    orderId: order.id,
    delta: earned,
    reason: `Earned on delivered order ${order.order_number}`,
  });

  // Check if customer was referred and referral bonus hasn't been credited for order yet
  const refRow = await tx.get<{ id: number; referrer_user_id: number; bonus_points: number; status: string }>(
    "SELECT id, referrer_user_id, bonus_points, status FROM referrals WHERE referred_user_id = ? AND status = 'pending' LIMIT 1",
    order.customer_id
  );
  if (refRow) {
    const bonus = Math.max(10, Number(refRow.bonus_points || liveSettings.referral_bonus_points || 50));
    await tx.run("UPDATE referrals SET status = 'credited', bonus_points = ? WHERE id = ?", bonus, refRow.id);
    await creditLoyaltyPoints(tx, {
      userId: refRow.referrer_user_id,
      orderId: order.id,
      delta: bonus,
      reason: `Referral reward from ${order.order_number}`,
    });
  }
}

export async function evaluateOrderFraud(
  tx: DbExecutor,
  input: {
    orderId: number;
    userId: number | null;
    phone: string;
    paymentMethod: string;
    paymentType: string;
    senderNumber: string;
    totalAmount: number;
    accountPhone?: string;
  }
): Promise<{ riskScore: number; severity: 'low' | 'medium' | 'high'; reasons: string[] }> {
  let riskScore = 0;
  const reasons: string[] = [];

  // 1. Velocity check (last 1 hour)
  const oneHourAgo = new Date(Date.now() - 3600_000).toISOString().slice(0, 19).replace('T', ' ');
  const recentCountRow = await tx.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM orders WHERE phone = ? AND created_at > ? AND order_status != 'cancelled'",
    input.phone,
    oneHourAgo
  );
  const recentCount = Number(recentCountRow?.c || 0);
  if (recentCount >= 4) {
    riskScore += 45;
    reasons.push(`Order velocity spike (${recentCount} orders from same phone in 1 hour)`);
  } else if (recentCount >= 3) {
    riskScore += 25;
    reasons.push(`Elevated order frequency (${recentCount} orders in 1 hour)`);
  }

  // 2. High-value COD check on guest or unestablished customer
  if (input.paymentMethod === 'cod' && input.totalAmount >= 25000) {
    if (!input.userId) {
      riskScore += 40;
      reasons.push(`High-value guest COD order (৳${input.totalAmount.toLocaleString()})`);
    } else {
      const priorDelivered = await tx.get<{ c: number }>(
        "SELECT COUNT(*) as c FROM orders WHERE customer_id = ? AND order_status = 'delivered'",
        input.userId
      );
      if (Number(priorDelivered?.c || 0) === 0) {
        riskScore += 30;
        reasons.push(`High-value COD order (৳${input.totalAmount.toLocaleString()}) with no prior delivered orders`);
      }
    }
  }

  // 3. Sender mobile vs customer phone mismatch on manual MFS
  if (input.paymentType === 'manual' && input.senderNumber) {
    const cleanSender = input.senderNumber.replace(/\D/g, '').slice(-8);
    const cleanPhone = input.phone.replace(/\D/g, '').slice(-8);
    if (cleanSender.length >= 8 && cleanPhone.length >= 8 && cleanSender !== cleanPhone) {
      riskScore += 20;
      reasons.push('Mobile wallet sender number differs from order delivery phone');
    }
  }

  // 4. Prior cancelled or payment-failed orders on same phone
  const failedOrdersRow = await tx.get<{ c: number }>(
    "SELECT COUNT(*) as c FROM orders WHERE phone = ? AND (payment_status = 'failed' OR order_status = 'cancelled')",
    input.phone
  );
  const failedCount = Number(failedOrdersRow?.c || 0);
  if (failedCount >= 2) {
    riskScore += 30;
    reasons.push(`${failedCount} prior cancelled/failed orders associated with phone ${input.phone}`);
  }

  const severity: 'low' | 'medium' | 'high' = riskScore >= 60 ? 'high' : riskScore >= 35 ? 'medium' : 'low';
  if (riskScore >= 30 && reasons.length > 0) {
    await tx.run(
      `INSERT INTO fraud_alerts (order_id, user_id, phone, risk_score, severity, reason, details_json, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`,
      input.orderId,
      input.userId,
      input.phone,
      riskScore,
      severity,
      reasons[0],
      JSON.stringify({ reasons, totalAmount: input.totalAmount, paymentMethod: input.paymentMethod })
    );
  }
  return { riskScore, severity, reasons };
}

export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function escapeCsvCell(val: unknown): string {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function recordPaymentAuditLog(
  tx: DbExecutor,
  input: {
    submissionId?: number | null;
    orderId: number;
    orderNumber: string;
    actorId?: number | null;
    actorName: string;
    actorRole: string;
    action: string;
    previousStatus?: string;
    newStatus?: string;
    amount?: number;
    details?: string;
  }
): Promise<void> {
  await tx.run(
    `INSERT INTO payment_audit_logs (
       submission_id, order_id, order_number, actor_id, actor_name, actor_role,
       action, previous_status, new_status, amount, details
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.submissionId ?? null,
    input.orderId,
    input.orderNumber,
    input.actorId ?? null,
    input.actorName.slice(0, 120),
    input.actorRole.slice(0, 40),
    input.action.slice(0, 80),
    input.previousStatus || '',
    input.newStatus || '',
    Math.round(Number(input.amount || 0)),
    String(input.details || '').slice(0, 1000)
  );
}

async function ensureSellerWallet(tx: DbExecutor, storeId: number): Promise<{ id: number; available_balance: number; pending_escrow: number; total_earned: number }> {
  let wallet = (await tx.get('SELECT id, available_balance, pending_escrow, total_earned FROM seller_wallets WHERE store_id = ?', storeId)) as
    | { id: number; available_balance: number; pending_escrow: number; total_earned: number }
    | undefined;
  if (!wallet) {
    const storeRow = (await tx.get('SELECT owner_user_id FROM stores WHERE id = ?', storeId)) as { owner_user_id: number } | undefined;
    if (storeRow) {
      await tx.run(
        'INSERT OR IGNORE INTO seller_wallets (store_id, seller_id, available_balance, pending_escrow, total_earned, total_paid_out) VALUES (?, ?, 0, 0, 0, 0)',
        storeId,
        storeRow.owner_user_id
      );
      wallet = (await tx.get('SELECT id, available_balance, pending_escrow, total_earned FROM seller_wallets WHERE store_id = ?', storeId)) as {
        id: number;
        available_balance: number;
        pending_escrow: number;
        total_earned: number;
      };
    }
  }
  return wallet || { id: 0, available_balance: 0, pending_escrow: 0, total_earned: 0 };
}

export async function recordOrderSellerLedgerCredit(
  tx: DbExecutor,
  orderId: number,
  orderNumber: string,
  note: string
): Promise<void> {
  const existingCredits = await tx.all<{ store_id: number }>(
    "SELECT DISTINCT store_id FROM seller_ledger WHERE order_id = ? AND entry_type = 'earning_credit'",
    orderId
  );
  const creditedStores = new Set(existingCredits.map((r) => Number(r.store_id)));
  const items = await tx.all<{ store_id: number; seller_earning: number }>(
    'SELECT store_id, SUM(seller_earning) as seller_earning FROM order_items WHERE order_id = ? GROUP BY store_id',
    orderId
  );
  for (const row of items) {
    const storeId = Number(row.store_id);
    const amt = Math.max(0, Math.round(Number(row.seller_earning || 0)));
    if (!amt || creditedStores.has(storeId)) continue;
    const wallet = await ensureSellerWallet(tx, storeId);
    const nextAvail = Number(wallet.available_balance || 0) + amt;
    const nextTotal = Number(wallet.total_earned || 0) + amt;
    await tx.run(
      "UPDATE seller_wallets SET available_balance = ?, total_earned = ?, updated_at = datetime('now') WHERE store_id = ?",
      nextAvail,
      nextTotal,
      storeId
    );
    await tx.run(
      `INSERT INTO seller_ledger (store_id, order_id, entry_type, amount, balance_after, note)
       VALUES (?, ?, 'earning_credit', ?, ?, ?)`,
      storeId,
      orderId,
      amt,
      nextAvail,
      `${note} (${orderNumber})`.slice(0, 240)
    );
  }
}

export async function recordOrderSellerLedgerRefundDebit(
  tx: DbExecutor,
  orderId: number,
  orderNumber: string,
  note: string
): Promise<void> {
  const existingDebits = await tx.all<{ store_id: number }>(
    "SELECT DISTINCT store_id FROM seller_ledger WHERE order_id = ? AND entry_type = 'refund_debit'",
    orderId
  );
  const debitedStores = new Set(existingDebits.map((r) => Number(r.store_id)));
  const priorCredits = await tx.all<{ store_id: number; credited: number }>(
    "SELECT store_id, SUM(amount) as credited FROM seller_ledger WHERE order_id = ? AND entry_type = 'earning_credit' GROUP BY store_id",
    orderId
  );
  for (const row of priorCredits) {
    const storeId = Number(row.store_id);
    const amt = Math.max(0, Math.round(Number(row.credited || 0)));
    if (!amt || debitedStores.has(storeId)) continue;
    const wallet = await ensureSellerWallet(tx, storeId);
    const nextAvail = Math.max(0, Number(wallet.available_balance || 0) - amt);
    await tx.run(
      "UPDATE seller_wallets SET available_balance = ?, updated_at = datetime('now') WHERE store_id = ?",
      nextAvail,
      storeId
    );
    await tx.run(
      `INSERT INTO seller_ledger (store_id, order_id, entry_type, amount, balance_after, note)
       VALUES (?, ?, 'refund_debit', ?, ?, ?)`,
      storeId,
      orderId,
      -amt,
      nextAvail,
      `${note} (${orderNumber})`.slice(0, 240)
    );
  }
}
