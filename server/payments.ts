import { db } from './db.ts';

const PLACEHOLDER_ACCOUNT_RE = /configure|placeholder|example\.com|your[\s_-]?account|enter[\s_-]?number|01xxxxxxxxx|1234567890/i;

const MFS_MANUAL_CODES = new Set(['bkash', 'nagad', 'rocket']);

export function isMfsPaymentCode(code: string): boolean {
  return MFS_MANUAL_CODES.has(String(code || '').toLowerCase());
}

export function validateManualPaymentMethodConfigured(pm: {
  code: string;
  display_name?: string;
  payment_type: string;
  merchant_account?: string;
  bank_details?: string;
}): { configured: boolean; reason?: string } {
  if (pm.payment_type === 'cod' || pm.code === 'cod') {
    return { configured: true };
  }
  if (pm.payment_type !== 'manual') {
    return { configured: true };
  }

  const label = pm.display_name || pm.code.toUpperCase();
  if (isMfsPaymentCode(pm.code)) {
    const raw = String(pm.merchant_account || '').trim();
    if (!raw || PLACEHOLDER_ACCOUNT_RE.test(raw)) {
      return {
        configured: false,
        reason: `${label} receiving number is not configured yet by the marketplace admin.`,
      };
    }
    let digits = raw.replace(/[\s()-]/g, '');
    if (digits.startsWith('+880')) digits = `0${digits.slice(4)}`;
    else if (digits.startsWith('880')) digits = `0${digits.slice(3)}`;
    if (!/^01[3-9]\d{8}$/.test(digits)) {
      return {
        configured: false,
        reason: `${label} receiving number must be a valid 11-digit Bangladesh mobile number.`,
      };
    }
    return { configured: true };
  }

  if (pm.code === 'bank') {
    let bankOk = false;
    if (pm.bank_details && String(pm.bank_details).trim()) {
      try {
        const parsed = JSON.parse(String(pm.bank_details)) as Record<string, unknown>;
        const acctNum = String(parsed.accountNumber || '').trim();
        const bankName = String(parsed.bankName || '').trim();
        if (acctNum && bankName && !PLACEHOLDER_ACCOUNT_RE.test(acctNum) && !PLACEHOLDER_ACCOUNT_RE.test(bankName)) {
          bankOk = true;
        }
      } catch {
        bankOk = false;
      }
    }
    const acct = String(pm.merchant_account || '').trim();
    if (!bankOk && (!acct || PLACEHOLDER_ACCOUNT_RE.test(acct))) {
      return {
        configured: false,
        reason: `${label} account details are not configured yet by the marketplace admin.`,
      };
    }
    return { configured: true };
  }

  const raw = String(pm.merchant_account || '').trim();
  return {
    configured: Boolean(raw && !PLACEHOLDER_ACCOUNT_RE.test(raw)),
    reason: `${label} receiving account is not configured yet.`,
  };
}
