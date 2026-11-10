import { format, parseISO, isSameMonth, isSameYear, isSameDay } from 'date-fns';
import { RecurringTransaction, Transaction } from '../types';

export interface ConfirmedOccurrenceRecord {
  recurringId: string;
  confirmedDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  paidTransactionId?: string;
  amount?: number;
  description?: string;
  ignored?: boolean;
}

const STORAGE_KEY = 'finan_ai_confirmed_recurring';

// Helper to remove accents and special characters
export function normalizeBankingText(text: string): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Noise words common in Brazilian bank statements
const BANKING_NOISE_WORDS = new Set([
  'pix', 'ted', 'doc', 'pgto', 'pagto', 'pagamento', 'deb', 'debito', 'transf',
  'transferencia', 'bol', 'boleto', 'compra', 'fatura', 'rec', 'recebimento',
  'dep', 'deposito', 'saque', 'aut', 'automatica', 'automatico', 'agendamento',
  'agendado', 'cartao', 'credito', 'estorno', 'banco', 's', 'a', 'ltda', 'me',
  'epp', 'sa', 'envio', 'receb', 'via', 'int', 'app', 'qr', 'code', 'qrcode'
]);

export function cleanBankingTokens(text: string): string[] {
  const normalized = normalizeBankingText(text);
  return normalized
    .split(' ')
    .filter(token => token.length >= 2 && !BANKING_NOISE_WORDS.has(token));
}

// Check if two texts have exact financial similarity (strict comparison, no loose guesses)
export function isBankingTextSimilar(statementText: string, recurringDesc: string): boolean {
  if (!statementText || !recurringDesc) return false;
  const normStmt = normalizeBankingText(statementText);
  const normRec = normalizeBankingText(recurringDesc);

  return normStmt === normRec;
}

// Storage helpers
export function getConfirmedRecurringMap(): Record<string, ConfirmedOccurrenceRecord> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (err) {
    console.warn('Error reading confirmed recurring map from localStorage', err);
    return {};
  }
}

export function saveConfirmedRecurringOccurrence(
  recurringId: string,
  dueDate: Date | string,
  details: {
    confirmedDate: string;
    paidTransactionId?: string;
    amount?: number;
    description?: string;
    ignored?: boolean;
  }
) {
  try {
    const dueObj = typeof dueDate === 'string' ? parseISO(dueDate) : dueDate;
    const dateStr = format(dueObj, 'yyyy-MM-dd');
    const monthStr = format(dueObj, 'yyyy-MM');
    const map = getConfirmedRecurringMap();

    const record: ConfirmedOccurrenceRecord = {
      recurringId,
      confirmedDate: details.confirmedDate,
      dueDate: dateStr,
      paidTransactionId: details.paidTransactionId,
      amount: details.amount,
      description: details.description,
      ignored: details.ignored
    };

    // Save with precise keys tied strictly to this occurrence's due date and month
    map[`${recurringId}-${dateStr}`] = record;
    map[`${recurringId}-${monthStr}`] = record;
    if (details.paidTransactionId) {
      map[`tx-${details.paidTransactionId}`] = record;
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent('recurring-status-changed', { detail: { recurringId, dueDate: dateStr } }));
  } catch (err) {
    console.warn('Error saving confirmed recurring occurrence', err);
  }
}

export function removeConfirmedRecurringOccurrence(
  recurringId: string,
  dueDate: Date | string,
  paidTransactionId?: string
) {
  try {
    const dueObj = typeof dueDate === 'string' ? parseISO(dueDate) : dueDate;
    const dateStr = format(dueObj, 'yyyy-MM-dd');
    const monthStr = format(dueObj, 'yyyy-MM');
    const map = getConfirmedRecurringMap();

    delete map[`${recurringId}-${dateStr}`];
    delete map[`${recurringId}-${monthStr}`];
    if (paidTransactionId) {
      delete map[`tx-${paidTransactionId}`];
    }

    // Clean any related key for this specific occurrence
    Object.keys(map).forEach(key => {
      if (key.startsWith(recurringId) && (key.includes(dateStr) || key.includes(monthStr))) {
        delete map[key];
      }
    });

    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent('recurring-status-changed', { detail: { recurringId, dueDate: dateStr } }));
  } catch (err) {
    console.warn('Error removing confirmed recurring occurrence', err);
  }
}

// Main check function
export function checkIsRecurringPaid(
  recurring: RecurringTransaction,
  dueDate: Date,
  transactions: Transaction[]
): {
  isPaid: boolean;
  isIgnored?: boolean;
  transaction?: Transaction;
  confirmedDate?: Date;
  paidTransactionId?: string;
} {
  const dateStr = format(dueDate, 'yyyy-MM-dd');
  const monthStr = format(dueDate, 'yyyy-MM');
  const recId = recurring.id;

  // 1. Check LocalStorage Confirmed Registry for this specific occurrence
  const confirmedMap = getConfirmedRecurringMap();
  const confirmedRecord = 
    confirmedMap[`${recId}-${dateStr}`] ||
    confirmedMap[`${recId}-${monthStr}`] ||
    ((recurring as any).originalId && (
      confirmedMap[`${(recurring as any).originalId}-${dateStr}`] ||
      confirmedMap[`${(recurring as any).originalId}-${monthStr}`]
    ));

  if (confirmedRecord) {
    if (confirmedRecord.ignored) {
      return { isPaid: true, isIgnored: true };
    }

    // Find the linked transaction if any by explicit ID
    let linkedTx: Transaction | undefined;
    if (confirmedRecord.paidTransactionId) {
      linkedTx = transactions.find(t => t.id === confirmedRecord.paidTransactionId);
    }

    let parsedConfirmedDate: Date = dueDate;
    try {
      if (confirmedRecord.confirmedDate) {
        parsedConfirmedDate = parseISO(confirmedRecord.confirmedDate);
      } else if (linkedTx?.date) {
        parsedConfirmedDate = parseISO(linkedTx.date);
      }
    } catch {
      parsedConfirmedDate = dueDate;
    }

    return {
      isPaid: true,
      transaction: linkedTx,
      confirmedDate: parsedConfirmedDate,
      paidTransactionId: confirmedRecord.paidTransactionId || linkedTx?.id
    };
  }

  // 2. Check Direct Link (recurringTransactionId) in transactions
  // STRICT RULE: Only consider a transaction if it was explicitly created with this recurring transaction's ID
  const isInterval = recurring.frequencyType === 'DAYS' || (recurring.intervalDays && recurring.intervalDays > 0);
  const maxDayDiff = isInterval ? Math.max(4, Math.floor((recurring.intervalDays || 15) / 2)) : 10;

  const directTx = transactions.find(t => {
    if (t.isTemplate) return false;
    if (t.type !== recurring.type) return false;

    const hasDirectLink = t.recurringTransactionId && (
      t.recurringTransactionId === recId ||
      t.recurringTransactionId === (recurring as any).originalId ||
      t.recurringTransactionId === `${recId}-${dateStr}` ||
      t.recurringTransactionId === `${recId}-${monthStr}` ||
      t.recurringTransactionId.startsWith(`${recId}-`)
    );

    if (!hasDirectLink) return false;

    // If the recurringTransactionId specifically targets this occurrence's date or month
    if (t.recurringTransactionId === `${recId}-${dateStr}` || t.recurringTransactionId === `${recId}-${monthStr}`) {
      return true;
    }

    // If the recurringTransactionId is explicitly tagged for a different occurrence date/month, do NOT match this occurrence
    if (t.recurringTransactionId.startsWith(`${recId}-`)) {
      return false;
    }

    // Otherwise, ensure the payment strictly matches this occurrence's month and year
    const tDate = parseISO(t.date);
    if (isInterval) {
      const diffDays = Math.abs((tDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
      return diffDays <= maxDayDiff;
    }

    return isSameMonth(tDate, dueDate) && isSameYear(tDate, dueDate);
  });

  if (directTx) {
    let confDate = dueDate;
    try {
      confDate = parseISO(directTx.createdAt ? directTx.createdAt.split('T')[0] : directTx.date);
    } catch {
      confDate = parseISO(directTx.date);
    }

    return {
      isPaid: true,
      transaction: directTx,
      confirmedDate: confDate,
      paidTransactionId: directTx.id
    };
  }

  // SEM ADIVINHAÇÃO AUTOMÁTICA: Nada é baixado sozinho.
  // Apenas baixas explicitamente confirmadas pelo usuário ou diretamente vinculadas são consideradas pagas.
  return { isPaid: false };
}
