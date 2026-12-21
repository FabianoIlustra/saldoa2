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

// Parse YYYY-MM-DD or ISO timestamp strictly as a local calendar date (no UTC-to-local day/month shift)
export function toDateKey(dateInput: Date | string): string {
  if (!dateInput) return '';
  if (typeof dateInput === 'string') {
    const match = dateInput.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const parsed = parseISO(dateInput);
    if (!isNaN(parsed.getTime())) return format(parsed, 'yyyy-MM-dd');
    return '';
  }
  return format(dateInput, 'yyyy-MM-dd');
}

export function parseLocalDate(dateInput: Date | string): Date {
  if (!dateInput) return new Date(NaN);
  if (dateInput instanceof Date) {
    return new Date(dateInput.getFullYear(), dateInput.getMonth(), dateInput.getDate());
  }
  const match = dateInput.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    return new Date(year, month, day);
  }
  const parsed = parseISO(dateInput);
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

// Extract clean recurring UUID and optional occurrence YYYY-MM-DD suffix from composite ID
export function extractRecurringIdAndDueDate(rawId?: string | null): { recId: string; dueDate?: string } {
  if (!rawId || typeof rawId !== 'string') return { recId: '' };

  const uuidWithDate = rawId.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-(\d{4}-\d{2}-\d{2})$/i);
  if (uuidWithDate) {
    return { recId: uuidWithDate[1], dueDate: uuidWithDate[2] };
  }

  const uuidMatch = rawId.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  if (uuidMatch) {
    return { recId: uuidMatch[1] };
  }

  const genericWithDate = rawId.match(/^(.+)-(\d{4}-\d{2}-\d{2})$/);
  if (genericWithDate) {
    return { recId: genericWithDate[1], dueDate: genericWithDate[2] };
  }

  return { recId: rawId };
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

function writeConfirmedRecurringMap(map: Record<string, ConfirmedOccurrenceRecord>, detail?: { recurringId?: string; dueDate?: string }) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  window.dispatchEvent(new CustomEvent('recurring-status-changed', { detail }));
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
    const { recId } = extractRecurringIdAndDueDate(recurringId);
    const cleanRecId = recId || recurringId;
    const dateStr = toDateKey(dueDate);
    if (!cleanRecId || !dateStr) return;

    const confirmedDateStr = toDateKey(details.confirmedDate) || dateStr;
    const map = getConfirmedRecurringMap();

    const record: ConfirmedOccurrenceRecord = {
      recurringId: cleanRecId,
      confirmedDate: confirmedDateStr,
      dueDate: dateStr,
      paidTransactionId: details.paidTransactionId,
      amount: details.amount,
      description: details.description,
      ignored: details.ignored
    };

    // Save strictly with the exact occurrence date key (NEVER a month-wide key that collides with other occurrences)
    map[`${cleanRecId}-${dateStr}`] = record;
    if (details.paidTransactionId) {
      map[`tx-${details.paidTransactionId}`] = record;
    }

    // Remove any stale legacy month-wide key for this recurring rule if it points to the same dueDate
    const monthStr = dateStr.slice(0, 7);
    const legacyMonthKey = `${cleanRecId}-${monthStr}`;
    if (map[legacyMonthKey] && (!map[legacyMonthKey].dueDate || toDateKey(map[legacyMonthKey].dueDate) === dateStr)) {
      delete map[legacyMonthKey];
    }

    writeConfirmedRecurringMap(map, { recurringId: cleanRecId, dueDate: dateStr });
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
    const { recId } = extractRecurringIdAndDueDate(recurringId);
    const cleanRecId = recId || recurringId;
    const dateStr = toDateKey(dueDate);
    const monthStr = dateStr ? dateStr.slice(0, 7) : '';
    const map = getConfirmedRecurringMap();

    if (cleanRecId && dateStr) {
      delete map[`${cleanRecId}-${dateStr}`];
    }
    if (paidTransactionId) {
      delete map[`tx-${paidTransactionId}`];
    }

    // Clean only entries that strictly belong to this exact occurrence date or transaction ID
    Object.keys(map).forEach(key => {
      const rec = map[key];
      if (!rec) return;

      const sameTx = paidTransactionId && (key === `tx-${paidTransactionId}` || rec.paidTransactionId === paidTransactionId);
      const sameExactOccurrence = cleanRecId && dateStr && rec.recurringId === cleanRecId && toDateKey(rec.dueDate) === dateStr;
      const isLegacyMonthKey = cleanRecId && monthStr && key === `${cleanRecId}-${monthStr}` && (!rec.dueDate || toDateKey(rec.dueDate) === dateStr);

      if (sameTx || sameExactOccurrence || isLegacyMonthKey) {
        delete map[key];
      }
    });

    writeConfirmedRecurringMap(map, { recurringId: cleanRecId, dueDate: dateStr });
  } catch (err) {
    console.warn('Error removing confirmed recurring occurrence', err);
  }
}

export function removeConfirmedByTransactionId(paidTransactionId: string) {
  if (!paidTransactionId) return;
  try {
    const map = getConfirmedRecurringMap();
    let changed = false;
    let detail: { recurringId?: string; dueDate?: string } | undefined;

    Object.keys(map).forEach(key => {
      const rec = map[key];
      if (key === `tx-${paidTransactionId}` || rec?.paidTransactionId === paidTransactionId) {
        if (!detail && rec) {
          detail = { recurringId: rec.recurringId, dueDate: rec.dueDate };
        }
        delete map[key];
        changed = true;
      }
    });

    if (changed) {
      writeConfirmedRecurringMap(map, detail);
    }
  } catch (err) {
    console.warn('Error removing confirmed recurring by transaction id', err);
  }
}

export function updateConfirmedByTransactionId(
  paidTransactionId: string,
  updates: { confirmedDate?: string; amount?: number }
) {
  if (!paidTransactionId) return;
  try {
    const map = getConfirmedRecurringMap();
    let changed = false;
    let detail: { recurringId?: string; dueDate?: string } | undefined;

    Object.keys(map).forEach(key => {
      const rec = map[key];
      if (key === `tx-${paidTransactionId}` || rec?.paidTransactionId === paidTransactionId) {
        if (updates.confirmedDate) {
          rec.confirmedDate = toDateKey(updates.confirmedDate) || rec.confirmedDate;
        }
        if (updates.amount !== undefined) {
          rec.amount = updates.amount;
        }
        if (!detail) {
          detail = { recurringId: rec.recurringId, dueDate: rec.dueDate };
        }
        changed = true;
      }
    });

    if (changed) {
      writeConfirmedRecurringMap(map, detail);
    }
  } catch (err) {
    console.warn('Error updating confirmed recurring by transaction id', err);
  }
}

// Helper to verify whether a confirmed transaction record actually belongs to a different occurrence
function isTxClaimedByAnotherOccurrence(
  tx: Transaction,
  recId: string,
  originalId: string | undefined,
  dateStr: string,
  confirmedMap: Record<string, ConfirmedOccurrenceRecord>
): boolean {
  const txRecord = confirmedMap[`tx-${tx.id}`];
  if (txRecord) {
    const matchesRec = txRecord.recurringId === recId || (originalId && txRecord.recurringId === originalId);
    const txDueDateStr = toDateKey(txRecord.dueDate);
    if (!matchesRec) return true;
    if (txDueDateStr && txDueDateStr !== dateStr) return true;
  }

  if (tx.recurringTransactionId) {
    const parsed = extractRecurringIdAndDueDate(tx.recurringTransactionId);
    const matchesRec = parsed.recId === recId || (originalId && parsed.recId === originalId);
    if (!matchesRec) return true;
    if (parsed.dueDate && parsed.dueDate !== dateStr) return true;
  }

  return false;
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
  const dueLocal = parseLocalDate(dueDate);
  const dateStr = format(dueLocal, 'yyyy-MM-dd');
  const recId = recurring.id;
  const originalId = (recurring as any).originalId as string | undefined;
  const confirmedMap = getConfirmedRecurringMap();

  // 1. Check LocalStorage Confirmed Registry strictly by exact occurrence date (YYYY-MM-DD)
  const confirmedRecord =
    confirmedMap[`${recId}-${dateStr}`] ||
    (originalId ? confirmedMap[`${originalId}-${dateStr}`] : undefined);

  if (confirmedRecord) {
    const recordDueKey = toDateKey(confirmedRecord.dueDate);
    if (!recordDueKey || recordDueKey === dateStr) {
      // Find the linked real transaction in Extrato by explicit ID
      const linkedTx = confirmedRecord.paidTransactionId
        ? transactions.find(t => !t.isTemplate && t.id === confirmedRecord.paidTransactionId)
        : undefined;

      if (confirmedRecord.ignored) {
        // If ignored was backed by a transaction that has since been deleted, treat as unpaid
        if (confirmedRecord.paidTransactionId && !linkedTx) {
          // Fall through to directTx / unpaid
        } else {
          return {
            isPaid: true,
            isIgnored: true,
            transaction: linkedTx,
            confirmedDate: parseLocalDate(confirmedRecord.confirmedDate || dateStr),
            paidTransactionId: confirmedRecord.paidTransactionId
          };
        }
      } else if (linkedTx) {
        // Only treat as paid when the backing transaction actually exists in Extrato
        const confirmedDate = parseLocalDate(linkedTx.date || confirmedRecord.confirmedDate || dateStr);
        return {
          isPaid: true,
          transaction: linkedTx,
          confirmedDate,
          paidTransactionId: linkedTx.id
        };
      }
      // If non-ignored confirmedRecord has no matching transaction in Extrato,
      // DO NOT show a ghost "Confirmado" — fall through so Extrato and Recorrentes stay in sync!
    }
  }

  // 2. Check Direct Link (recurringTransactionId) in transactions
  // STRICT RULE: Only consider a transaction explicitly linked to this recurring rule and occurrence
  const isInterval = recurring.frequencyType === 'DAYS' || (recurring.intervalDays && recurring.intervalDays > 0);
  const maxDayDiff = isInterval ? Math.max(4, Math.floor((recurring.intervalDays || 15) / 2)) : 10;

  // 2a. Exact occurrence tag match first (highest precision, works across months when paid late/early)
  const exactTaggedTx = transactions.find(t => {
    if (t.isTemplate) return false;
    if (t.type !== recurring.type) return false;

    const txRecord = confirmedMap[`tx-${t.id}`];
    if (txRecord) {
      const matchesRec = txRecord.recurringId === recId || (originalId && txRecord.recurringId === originalId);
      if (matchesRec && toDateKey(txRecord.dueDate) === dateStr) {
        return true;
      }
    }

    if (!t.recurringTransactionId) return false;
    const parsed = extractRecurringIdAndDueDate(t.recurringTransactionId);
    const matchesRec = parsed.recId === recId || (originalId && parsed.recId === originalId);
    return Boolean(matchesRec && parsed.dueDate === dateStr);
  });

  if (exactTaggedTx) {
    return {
      isPaid: true,
      transaction: exactTaggedTx,
      confirmedDate: parseLocalDate(exactTaggedTx.date),
      paidTransactionId: exactTaggedTx.id
    };
  }

  // 2b. Bare UUID link from Supabase (legacy rows or cross-device without localStorage entry)
  const directTx = transactions.find(t => {
    if (t.isTemplate) return false;
    if (t.type !== recurring.type) return false;
    if (!t.recurringTransactionId) return false;

    if (isTxClaimedByAnotherOccurrence(t, recId, originalId, dateStr, confirmedMap)) {
      return false;
    }

    const parsed = extractRecurringIdAndDueDate(t.recurringTransactionId);
    const matchesRec = parsed.recId === recId || (originalId && parsed.recId === originalId);
    if (!matchesRec) return false;

    // If explicitly tagged for a specific date, exact match was already checked in 2a
    if (parsed.dueDate) return false;

    const tDate = parseLocalDate(t.date);
    if (isNaN(tDate.getTime())) return false;

    if (isInterval) {
      const diffDays = Math.abs((tDate.getTime() - dueLocal.getTime()) / (1000 * 60 * 60 * 24));
      return diffDays <= maxDayDiff;
    }

    return isSameMonth(tDate, dueLocal) && isSameYear(tDate, dueLocal);
  });

  if (directTx) {
    return {
      isPaid: true,
      transaction: directTx,
      confirmedDate: parseLocalDate(directTx.date),
      paidTransactionId: directTx.id
    };
  }

  // SEM ADIVINHAÇÃO AUTOMÁTICA: Nada é baixado sozinho.
  // Apenas baixas explicitamente confirmadas pelo usuário com lançamento real no extrato são consideradas pagas.
  return { isPaid: false };
}
