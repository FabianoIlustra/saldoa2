
import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Transaction, User, Account, Category } from '../types';
import { Trash2, Search, ShoppingCart, Home, Car, Utensils, Heart, Briefcase, GraduationCap, Repeat, User as UserIcon, Filter, ArrowUpCircle, ArrowDownCircle, Wallet, Printer, Upload, Edit2, Tag, ArrowRightLeft, ArrowRight as ArrowRightIcon, AlertCircle, X, Plus } from 'lucide-react';
import { format, isWithinInterval, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import FilterBar, { FilterState } from './FilterBar';
import { parseLocalDate } from '../utils/recurringMatching';

interface TransactionListProps {
  transactions: Transaction[];
  users: User[];
  accounts: Account[];
  categories: Category[];
  onDelete: (id: string) => void;
  onOpenImporter: () => void;
  onOpenManualForm?: () => void;
  onEdit?: (transaction: Transaction) => void;
  onBulkDelete?: (ids: string[]) => void;
}

const getCategoryIcon = (category: string, type?: string) => {
  if (type === 'TRANSFER') return <ArrowRightLeft className="w-4 h-4" />;
  switch (category) {
    case 'Alimentação': return <Utensils className="w-4 h-4" />;
    case 'Moradia': return <Home className="w-4 h-4" />;
    case 'Transporte': return <Car className="w-4 h-4" />;
    case 'Lazer': return <ShoppingCart className="w-4 h-4" />;
    case 'Saúde': return <Heart className="w-4 h-4" />;
    case 'Educação': return <GraduationCap className="w-4 h-4" />;
    case 'Investimentos': return <Briefcase className="w-4 h-4" />;
    case 'Salário': return <Tag className="w-4 h-4" />;
    default: return <Tag className="w-4 h-4" />;
  }
};

const TransactionList: React.FC<TransactionListProps> = ({ transactions, users, accounts, categories, onDelete, onOpenImporter, onOpenManualForm, onEdit, onBulkDelete }) => {
  const [currentFilters, setCurrentFilters] = useState<FilterState | null>(null);
  const [sortConfig, setSortConfig] = useState<{ key: keyof Transaction | 'createdAt' | 'userName' | 'accountName'; direction: 'asc' | 'desc' }>({ key: 'date', direction: 'desc' });
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);

  const handleSort = (key: keyof Transaction | 'createdAt' | 'userName' | 'accountName') => {
    setSortConfig(current => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc'
    }));
  };

  const filteredTransactions = useMemo(() => {
    if (!currentFilters) return transactions;

    let result = transactions.filter(t => {
        // Search
        const matchesSearch = t.description.toLowerCase().includes(currentFilters.searchTerm.toLowerCase()) || 
                             t.category.toLowerCase().includes(currentFilters.searchTerm.toLowerCase());
        
        // Type
        const matchesType = currentFilters.type === 'ALL' || t.type === currentFilters.type;
        
        // Categories (Multi-select)
        const matchesCategory = currentFilters.categories.length === 0 || currentFilters.categories.includes(t.category);
        
        // Accounts (Multi-select)
        const matchesAccount = currentFilters.accounts.length === 0 || 
                               currentFilters.accounts.includes(t.accountId) || 
                               (t.type === 'TRANSFER' && t.toAccountId && currentFilters.accounts.includes(t.toAccountId));
        
        // Date Range
        const tDate = (t.date || '').split('T')[0];
        const start = currentFilters.dateRange.start.split('T')[0];
        const end = currentFilters.dateRange.end.split('T')[0];
        const matchesDate = tDate >= start && tDate <= end;

        return matchesSearch && matchesType && matchesAccount && matchesCategory && matchesDate;
    });

    // Sorting
    const sorted = result.sort((a, b) => {
        let aValue: any = a[sortConfig.key as keyof Transaction];
        let bValue: any = b[sortConfig.key as keyof Transaction];

        if (sortConfig.key === 'userName') {
            aValue = users.find(u => u.id === a.userId)?.name || '';
            bValue = users.find(u => u.id === b.userId)?.name || '';
        } else if (sortConfig.key === 'accountName') {
            aValue = accounts.find(acc => acc.id === a.accountId)?.name || '';
            bValue = accounts.find(acc => acc.id === b.accountId)?.name || '';
        } else if (sortConfig.key === 'createdAt') {
            aValue = a.createdAt || a.date;
            bValue = b.createdAt || b.date;
        }

        if (aValue < bValue) return sortConfig.direction === 'asc' ? -1 : 1;
        if (aValue > bValue) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
    });

    // Normalize for summary and list display (e.g. Transfers become In/Out when filtering 1 account)
    return sorted.map(t => {
        if (t.type === 'TRANSFER' && currentFilters?.accounts.length === 1) {
            const accId = currentFilters.accounts[0];
            if (t.accountId === accId) {
                return { ...t, type: 'EXPENSE' as const };
            } else if (t.toAccountId === accId) {
                return { ...t, type: 'INCOME' as const };
            }
        }
        return t;
    });
  }, [transactions, currentFilters, sortConfig, users, accounts]);

  const totals = useMemo(() => {
    const income = filteredTransactions
      .filter(t => t.type === 'INCOME')
      .reduce((acc, t) => acc + t.amount, 0);
    const expense = filteredTransactions
      .filter(t => t.type === 'EXPENSE')
      .reduce((acc, t) => acc + t.amount, 0);

    let accountTotal = 0;
    if (accounts && accounts.length > 0) {
      if (currentFilters?.accounts && currentFilters.accounts.length > 0) {
        accountTotal = accounts
          .filter(a => currentFilters.accounts.includes(a.id))
          .reduce((acc, a) => acc + a.currentBalance, 0);
      } else {
        accountTotal = accounts.reduce((acc, a) => acc + a.currentBalance, 0);
      }
    } else {
      accountTotal = income - expense;
    }
    
    // Fix floating point precision
    return {
      income: Math.round(income * 100) / 100,
      expense: Math.round(expense * 100) / 100,
      total: Math.round(accountTotal * 100) / 100
    };
  }, [filteredTransactions, accounts, currentFilters]);

  const handlePrint = () => {
    setIsPrintModalOpen(true);
  };

  const handlePrintAction = () => {
    const printWindow = window.open('', '_blank', 'width=900,height=800');
    if (!printWindow) return;

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Relatório Financeiro</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 40px; color: #1e293b; }
            .header { margin-bottom: 40px; border-bottom: 2px solid #e2e8f0; padding-bottom: 20px; }
            .header h1 { margin: 0; font-size: 24px; font-weight: 900; color: #0f172a; }
            .header p { margin: 8px 0 0; color: #64748b; font-size: 14px; }
            
            table { width: 100%; border-collapse: collapse; font-size: 12px; }
            th { text-align: left; padding: 12px 8px; border-bottom: 2px solid #e2e8f0; color: #64748b; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; font-size: 10px; }
            td { padding: 12px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
            tr:last-child td { border-bottom: none; }
            
            .text-right { text-align: right; }
            .font-bold { font-weight: 700; }
            .text-emerald { color: #059669; }
            .text-rose { color: #e11d48; }
            .text-slate { color: #64748b; }
            
            .totals { margin-top: 40px; border-top: 2px solid #e2e8f0; padding-top: 20px; display: flex; flex-direction: column; align-items: flex-end; gap: 10px; }
            .total-row { display: flex; justify-content: space-between; width: 300px; font-size: 14px; }
            .total-row.final { font-size: 18px; font-weight: 900; margin-top: 10px; padding-top: 10px; border-top: 1px solid #e2e8f0; }
            
            @media print {
              body { padding: 0; }
              .no-print { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>Relatório Financeiro</h1>
            <p>Gerado em ${new Date().toLocaleDateString('pt-BR')} às ${new Date().toLocaleTimeString('pt-BR')}</p>
          </div>
          
          <table>
            <thead>
              <tr>
                <th>Data Lanç.</th>
                <th>Data Real.</th>
                <th>Descrição</th>
                <th>Categoria</th>
                <th>Usuário</th>
                <th>Conta</th>
                <th class="text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              ${filteredTransactions.map(t => `
                <tr>
                  <td class="text-slate">${t.createdAt ? format(parseISO(t.createdAt), 'dd/MM/yyyy HH:mm', { locale: ptBR }) : '-'}</td>
                  <td class="text-slate">${format(parseLocalDate(t.date), 'dd/MM/yyyy', { locale: ptBR })}</td>
                  <td class="font-bold">${t.description}</td>
                  <td class="text-slate">${t.category}</td>
                  <td class="text-slate">${users.find(u => u.id === t.userId)?.name || 'Desconhecido'}</td>
                  <td class="text-slate">${accounts.find(a => a.id === t.accountId)?.name || '-'}</td>
                  <td class="text-right font-bold ${t.type === 'INCOME' ? 'text-emerald' : 'text-rose'}">
                    ${t.type === 'INCOME' ? '+' : '-'} ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(t.amount)}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>

          <div class="totals">
             <div class="total-row">
                <span class="text-slate font-bold uppercase text-xs">Total Receitas</span>
                <span class="text-emerald font-bold">${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.income)}</span>
             </div>
             <div class="total-row">
                <span class="text-slate font-bold uppercase text-xs">Total Despesas</span>
                <span class="text-rose font-bold">${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.expense)}</span>
             </div>
             <div class="total-row final">
                <span>Saldo Final</span>
                <span class="${totals.total >= 0 ? 'text-emerald' : 'text-rose'}">${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.total)}</span>
             </div>
          </div>

          <script>
            // Wait for styles to load then print
            window.onload = function() {
              setTimeout(function() {
                window.print();
                // Optional: close after print
                // window.close();
              }, 500);
            }
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
  };

  const getUserColor = (userId: string) => {
    return users.find(u => u.id === userId)?.avatarColor || '#cbd5e1';
  };

  const getAccountName = (accountId: string) => {
    return accounts.find(a => a.id === accountId)?.name || 'Conta';
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.size === filteredTransactions.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredTransactions.map(t => t.id)));
    }
  };

  const handleToggleSelect = (id: string) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedIds(newSelected);
  };

  const handleBulkDelete = () => {
    if (onBulkDelete && selectedIds.size > 0) {
      setBulkDeleteConfirm(true);
    }
  };

  const confirmBulkDelete = () => {
    if (onBulkDelete && selectedIds.size > 0) {
      onBulkDelete(Array.from(selectedIds));
      setSelectedIds(new Set());
      setBulkDeleteConfirm(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500 print:space-y-0">
      
      <div className="print:hidden">
        <FilterBar 
          categories={categories}
          accounts={accounts}
          onFilterChange={setCurrentFilters}
          onPrint={handlePrint}
          showPrint={true}
        />
      </div>

      {/* Totals at the top */}
      <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-lg border border-slate-100 dark:border-slate-800 p-4 md:p-6 rounded-[2rem] shadow-sm print:static print:shadow-none print:border-t-2 print:border-black">
        <div className="flex justify-between items-center max-w-3xl mx-auto">
           <div className="text-center">
              <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-1">Receitas</p>
              <p className="text-emerald-500 font-black text-sm md:text-lg">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.income)}</p>
           </div>
           <div className="h-8 w-px bg-slate-200 dark:bg-slate-700"></div>
           <div className="text-center">
              <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-1">Despesas</p>
              <p className="text-rose-500 font-black text-sm md:text-lg">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.expense)}</p>
           </div>
           <div className="h-8 w-px bg-slate-200 dark:bg-slate-700"></div>
           <div className="text-center">
              <p className="text-[10px] font-black uppercase text-slate-400 tracking-widest mb-1">Saldo</p>
              <p className={`font-black text-sm md:text-xl ${totals.total >= 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-rose-500'}`}>
                {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.total)}
              </p>
           </div>
        </div>
      </div>

      {/* Import Button (Mobile/Desktop) - Hidden on Print */}
      <div className="flex justify-between items-center print:hidden">
         <div className="flex items-center gap-4">
            {selectedIds.size > 0 && (
                <div className="flex items-center gap-3 animate-in slide-in-from-left-4 duration-300">
                    <span className="text-xs font-black uppercase text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 px-3 py-1.5 rounded-full">
                        {selectedIds.size} selecionados
                    </span>
                    <button 
                        onClick={handleBulkDelete}
                        className="flex items-center gap-2 px-4 py-2 bg-rose-50 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400 rounded-xl text-xs font-bold hover:bg-rose-100 transition-all"
                    >
                        <Trash2 className="w-4 h-4" />
                        Excluir Selecionados
                    </button>
                </div>
            )}
         </div>
         <div className="flex items-center gap-2">
            {onOpenManualForm && (
              <button 
                onClick={onOpenManualForm}
                className="bg-purple-600 hover:bg-purple-700 text-white px-5 py-3 rounded-2xl font-black uppercase text-[10px] tracking-widest transition-all shadow-lg shadow-purple-100 dark:shadow-none flex items-center gap-2 active:scale-95"
              >
                <Plus className="w-4 h-4" />
                <span>Lançar</span>
              </button>
            )}
            <button 
              onClick={onOpenImporter}
              className="bg-indigo-600 text-white px-6 py-3 rounded-2xl font-black uppercase text-[10px] tracking-widest hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-100 dark:shadow-none flex items-center gap-2 active:scale-95"
            >
              <Upload className="w-4 h-4" />
              <span>Importar Extrato</span>
            </button>
         </div>
      </div>

      {/* Desktop Table View */}
      <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900 print:shadow-none print:border-none print:overflow-visible">
        <table className="w-full text-left border-collapse">
            <thead>
                <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-100 dark:border-slate-700">
                    <th className="p-4 w-10 print:hidden">
                        <input 
                            type="checkbox" 
                            className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            checked={filteredTransactions.length > 0 && selectedIds.size === filteredTransactions.length}
                            onChange={handleToggleSelectAll}
                        />
                    </th>
                    <th onClick={() => handleSort('date')} className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer hover:text-indigo-500 transition-colors whitespace-nowrap">
                        Data {sortConfig.key === 'date' && (sortConfig.direction === 'asc' ? '▲' : '▼')}
                    </th>
                    <th onClick={() => handleSort('description')} className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer hover:text-indigo-500 transition-colors whitespace-nowrap min-w-[200px]">
                        Descrição {sortConfig.key === 'description' && (sortConfig.direction === 'asc' ? '▲' : '▼')}
                    </th>
                    <th onClick={() => handleSort('category')} className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer hover:text-indigo-500 transition-colors whitespace-nowrap">
                        Categoria {sortConfig.key === 'category' && (sortConfig.direction === 'asc' ? '▲' : '▼')}
                    </th>
                    <th onClick={() => handleSort('userName')} className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer hover:text-indigo-500 transition-colors whitespace-nowrap">
                        Usuário {sortConfig.key === 'userName' && (sortConfig.direction === 'asc' ? '▲' : '▼')}
                    </th>
                    <th onClick={() => handleSort('accountName')} className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer hover:text-indigo-500 transition-colors whitespace-nowrap">
                        Banco {sortConfig.key === 'accountName' && (sortConfig.direction === 'asc' ? '▲' : '▼')}
                    </th>
                    <th onClick={() => handleSort('amount')} className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer hover:text-indigo-500 transition-colors whitespace-nowrap text-right pr-14">
                        Valor {sortConfig.key === 'amount' && (sortConfig.direction === 'asc' ? '▲' : '▼')}
                    </th>
                    <th className="p-4 text-[10px] font-black uppercase text-slate-400 tracking-widest text-right pr-6 print:hidden">
                        Ações
                    </th>
                </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTransactions.length === 0 ? (
                    <tr>
                        <td colSpan={8} className="p-8 text-center text-slate-400 text-xs font-bold uppercase tracking-widest">
                            Nenhum resultado encontrado
                        </td>
                    </tr>
                ) : (
                    filteredTransactions.map((t) => (
                        <tr key={t.id} className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group ${selectedIds.has(t.id) ? 'bg-indigo-50/50 dark:bg-indigo-900/10' : ''}`}>
                            <td className="p-4 print:hidden">
                                <input 
                                    type="checkbox" 
                                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                    checked={selectedIds.has(t.id)}
                                    onChange={() => handleToggleSelect(t.id)}
                                />
                            </td>
                            <td className="p-4 text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {format(parseLocalDate(t.date), 'dd/MM/yyyy', { locale: ptBR })}
                            </td>
                            <td className="p-4 text-xs font-bold text-slate-900 dark:text-white truncate max-w-[200px]">
                                {t.description}
                            </td>
                            <td className="p-4 text-xs font-bold text-slate-600 dark:text-slate-300">
                                <span className="flex items-center gap-2">
                                    {getCategoryIcon(t.category, t.type)}
                                    {t.category}
                                </span>
                            </td>
                            <td className="p-4 text-xs font-bold text-slate-600 dark:text-slate-300">
                                <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: getUserColor(t.userId) }} />
                                    {users.find(u => u.id === t.userId)?.name || 'Desconhecido'}
                                </div>
                            </td>
                            <td className="p-4 text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {t.type === 'TRANSFER' ? (
                                    <div className="flex items-center gap-1.5">
                                        <span className="max-w-[70px] truncate">{getAccountName(t.accountId)}</span>
                                        <ArrowRightIcon className="w-3 h-3 text-slate-400" />
                                        <span className="max-w-[70px] truncate">{getAccountName(t.toAccountId || '')}</span>
                                    </div>
                                ) : (
                                    getAccountName(t.accountId)
                                )}
                            </td>
                            <td className={`p-4 text-xs font-black text-right whitespace-nowrap pr-14 ${
                                t.type === 'INCOME' ? 'text-emerald-500' : 
                                t.type === 'EXPENSE' ? 'text-rose-500' : 'text-blue-500'
                            }`}>
                                {t.type === 'INCOME' ? '+' : 
                                 t.type === 'EXPENSE' ? '-' : ''} {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(t.amount)}
                            </td>
                            <td className="p-4 text-right pr-6 print:hidden">
                                <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                    {onEdit && (
                                        <button 
                                            onClick={() => onEdit(t)}
                                            className="p-1.5 text-slate-400 hover:text-indigo-500 transition-colors rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"
                                            title="Editar"
                                        >
                                            <Edit2 className="w-4 h-4" />
                                        </button>
                                    )}
                                    <button 
                                        onClick={() => setDeleteConfirmId(t.id)}
                                        className="p-1.5 text-slate-400 hover:text-rose-500 transition-colors rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700"
                                        title="Excluir"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            </td>
                        </tr>
                    ))
                )}
            </tbody>
        </table>
      </div>

      {/* Mobile Compact List View */}
      <div className="md:hidden space-y-2 print:hidden">
        <div className="flex items-center justify-between px-2 mb-1">
            <div className="flex items-center gap-2">
                <input 
                    type="checkbox" 
                    id="mobile-select-all"
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    checked={filteredTransactions.length > 0 && selectedIds.size === filteredTransactions.length}
                    onChange={handleToggleSelectAll}
                />
                <label htmlFor="mobile-select-all" className="text-[10px] font-black uppercase text-slate-400 tracking-widest cursor-pointer">
                    Selecionar Todos
                </label>
            </div>
            <span className="text-[10px] font-bold text-slate-400">{filteredTransactions.length} lançamentos</span>
        </div>
        {filteredTransactions.length === 0 ? (
          <div className="p-8 text-center text-slate-400 text-xs font-bold uppercase tracking-widest bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800">
            Nenhum resultado encontrado
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden shadow-2xs">
            {filteredTransactions.map((t) => (
              <div 
                key={t.id} 
                className={`px-3 py-2.5 flex items-center justify-between gap-2.5 transition-all hover:bg-slate-50 dark:hover:bg-slate-800/60 active:bg-slate-100/80 dark:active:bg-slate-800 ${selectedIds.has(t.id) ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''}`}
                onClick={() => handleToggleSelect(t.id)}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <input 
                    type="checkbox" 
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                    checked={selectedIds.has(t.id)}
                    onChange={(e) => {
                      e.stopPropagation();
                      handleToggleSelect(t.id);
                    }}
                  />
                  <div className={`p-1.5 rounded-lg shrink-0 ${t.type === 'INCOME' ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400' : t.type === 'TRANSFER' ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400' : 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'}`}>
                    {getCategoryIcon(t.category, t.type)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h4 className="font-bold text-slate-900 dark:text-white truncate text-xs">{t.description}</h4>
                      <div className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: getUserColor(t.userId) }} title={users.find(u => u.id === t.userId)?.name} />
                    </div>
                    <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                      {format(parseLocalDate(t.date), 'dd/MM/yy')} • {t.category} • {t.type === 'TRANSFER' ? `${getAccountName(t.accountId)} ➔ ${getAccountName(t.toAccountId || '')}` : getAccountName(t.accountId)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <p className={`text-xs font-black whitespace-nowrap ${
                    t.type === 'INCOME' ? 'text-emerald-500' : 
                    t.type === 'EXPENSE' ? 'text-rose-500' : 'text-blue-500'
                  }`}>
                    {t.type === 'INCOME' ? '+' : t.type === 'EXPENSE' ? '-' : ''} {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(t.amount)}
                  </p>
                  <div className="flex items-center gap-1">
                    {onEdit && (
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          onEdit(t);
                        }}
                        className="p-1 text-slate-400 hover:text-indigo-600 transition-colors"
                        title="Editar"
                      >
                        <Edit2 className="w-3 h-3" />
                      </button>
                    )}
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteConfirmId(t.id);
                      }}
                      className="p-1 text-slate-400 hover:text-rose-500 transition-colors"
                      title="Excluir"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {isPrintModalOpen && createPortal(
        <div className="fixed inset-0 z-[10000] bg-white dark:bg-slate-900 overflow-auto print-modal">
          <style>{`
            @media print {
              /* Hide everything in body */
              body > * {
                display: none !important;
              }
              /* Show the modal (which is a direct child of body due to portal) */
              body > .print-modal {
                display: block !important;
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                width: 100% !important;
                height: auto !important;
                z-index: 99999 !important;
                background: white !important;
              }
              /* Ensure html/body allow scrolling/full height */
              html, body {
                height: auto !important;
                overflow: visible !important;
                background: white !important;
              }
              .print\\:hidden {
                display: none !important;
              }
              .print\\:block {
                display: block !important;
              }
            }
          `}</style>
          <div className="p-8 max-w-4xl mx-auto print:max-w-none print:p-0">
            <div className="flex justify-between items-center mb-8 print:hidden">
                <h2 className="text-2xl font-black text-slate-900 dark:text-white">Relatório de Transações</h2>
                <div className="flex gap-4">
                    <button onClick={() => setIsPrintModalOpen(false)} className="px-6 py-3 rounded-xl font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">Fechar</button>
                    <button type="button" onClick={handlePrintAction} className="px-6 py-3 rounded-xl font-bold bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-2 shadow-lg shadow-indigo-200 dark:shadow-none transition-all cursor-pointer">
                        <Printer className="w-5 h-5" /> Imprimir
                    </button>
                </div>
            </div>
            
            <div className="print:block">
                <div className="mb-8 hidden print:block">
                    <h1 className="text-2xl font-black mb-2">Relatório Financeiro</h1>
                    <p className="text-sm text-slate-500">Gerado em {new Date().toLocaleDateString()}</p>
                </div>
                
                <table className="w-full text-left border-collapse">
                    <thead>
                        <tr className="border-b-2 border-slate-200 dark:border-slate-700">
                            <th className="p-3 text-xs font-black uppercase text-slate-500">Data Lanç.</th>
                            <th className="p-3 text-xs font-black uppercase text-slate-500">Data Real.</th>
                            <th className="p-3 text-xs font-black uppercase text-slate-500">Descrição</th>
                            <th className="p-3 text-xs font-black uppercase text-slate-500">Categoria</th>
                            <th className="p-3 text-xs font-black uppercase text-slate-500">Usuário</th>
                            <th className="p-3 text-xs font-black uppercase text-slate-500">Conta</th>
                            <th className="p-3 text-xs font-black uppercase text-slate-500 text-right">Valor</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredTransactions.map((t) => (
                            <tr key={t.id}>
                                <td className="p-3 text-xs text-slate-600 dark:text-slate-300">{t.createdAt ? format(parseISO(t.createdAt), 'dd/MM/yyyy HH:mm') : '-'}</td>
                                <td className="p-3 text-xs text-slate-600 dark:text-slate-300">{format(parseLocalDate(t.date), 'dd/MM/yyyy')}</td>
                                <td className="p-3 text-xs font-bold text-slate-900 dark:text-white">{t.description}</td>
                                <td className="p-3 text-xs text-slate-600 dark:text-slate-300">{t.category}</td>
                                <td className="p-3 text-xs text-slate-600 dark:text-slate-300">{users.find(u => u.id === t.userId)?.name || 'Desconhecido'}</td>
                                <td className="p-3 text-xs text-slate-600 dark:text-slate-300">{accounts.find(a => a.id === t.accountId)?.name}</td>
                                <td className={`p-3 text-xs font-bold text-right ${t.type === 'INCOME' ? 'text-emerald-600' : 'text-rose-600'}`}>
                                    {t.type === 'INCOME' ? '+' : '-'} {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(t.amount)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot className="border-t-2 border-slate-200 dark:border-slate-700 font-bold">
                        <tr>
                            <td colSpan={6} className="p-3 text-right text-slate-900 dark:text-white">Total Receitas:</td>
                            <td className="p-3 text-right text-emerald-600">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.income)}</td>
                        </tr>
                        <tr>
                            <td colSpan={6} className="p-3 text-right text-slate-900 dark:text-white">Total Despesas:</td>
                            <td className="p-3 text-right text-rose-600">{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.expense)}</td>
                        </tr>
                        <tr>
                            <td colSpan={6} className="p-3 text-right text-slate-900 dark:text-white">Saldo Final:</td>
                            <td className={`p-3 text-right ${totals.total >= 0 ? 'text-indigo-600' : 'text-rose-600'}`}>{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totals.total)}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Delete Confirmation Modal (Single) */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-[500] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-[2.5rem] shadow-2xl p-8 border border-slate-100 dark:border-slate-800 overflow-hidden text-center">
            <div className="w-16 h-16 bg-rose-50 dark:bg-rose-900/20 rounded-2xl flex items-center justify-center mx-auto mb-6 text-rose-500">
                <AlertCircle className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-black text-slate-900 dark:text-white mb-2">Excluir Lançamento?</h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm font-medium mb-8">
              Esta ação não pode ser desfeita. O saldo da conta será ajustado automaticamente.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button 
                onClick={() => setDeleteConfirmId(null)}
                className="w-full py-4 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-2xl font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition-all active:scale-95"
              >
                Cancelar
              </button>
              <button 
                onClick={() => {
                   if (deleteConfirmId) onDelete(deleteConfirmId);
                   setDeleteConfirmId(null);
                }}
                className="w-full py-4 bg-rose-500 text-white rounded-2xl font-bold hover:bg-rose-600 transition-all active:scale-95 flex items-center justify-center gap-2"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteConfirm && (
        <div className="fixed inset-0 z-[500] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white dark:bg-slate-900 w-full max-w-sm rounded-[2.5rem] shadow-2xl p-8 border border-slate-100 dark:border-slate-800 overflow-hidden text-center">
            <div className="w-16 h-16 bg-rose-50 dark:bg-rose-900/20 rounded-2xl flex items-center justify-center mx-auto mb-6 text-rose-500">
                <AlertCircle className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-black text-slate-900 dark:text-white mb-2">Excluir {selectedIds.size} itens?</h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm font-medium mb-8">
              Você selecionou múltiplos lançamentos. Deseja realmente excluir todos eles?
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button 
                onClick={() => setBulkDeleteConfirm(false)}
                className="w-full py-4 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-2xl font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition-all active:scale-95"
              >
                Cancelar
              </button>
              <button 
                onClick={confirmBulkDelete}
                className="w-full py-4 bg-rose-500 text-white rounded-2xl font-bold hover:bg-rose-600 transition-all active:scale-95"
              >
                Excluir Tudo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default TransactionList;
