import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Landmark, Home, FileText, Briefcase, User, MessageSquare } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import { tradingAPI } from '../services/api';

const Funds = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('info');
  const [balanceData, setBalanceData] = useState({
    ledgerBalance: 0,
    marginAvailable: 0,
    activePL: 0,
    m2m: 0,
  });
  const [activeOrders, setActiveOrders] = useState([]);
  const [transactionHistory, setTransactionHistory] = useState([]);

  const bottomNavItems = [
    { id: 'home', icon: Home, label: 'Home' },
    { id: 'orders', icon: FileText, label: 'Orders' },
    { id: 'portfolio', icon: Briefcase, label: 'Portfolio' },
    { id: 'funds', icon: Landmark, label: 'Funds' },
    { id: 'profile', icon: User, label: 'Profile' },
  ];

  useEffect(() => {
    if (user?.UserId) {
      getUserBalance();
      getActiveOrders();
      getTransactionHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.UserId]);

  useEffect(() => {
    const totalActivePL = activeOrders.reduce(
      (total, order) => total + (order.profitLoss || 0),
      0
    );
    const totalMarginUsed = activeOrders.reduce(
      (total, order) => total + (parseFloat(order.MarginUsed || 0)),
      0
    );

    setBalanceData((prev) => {
      const ledgerBalance = prev.ledgerBalance || 0;
      const m2m = ledgerBalance;
      const marginAvailable = m2m - totalMarginUsed;

      return {
        ...prev,
        activePL: totalActivePL,
        m2m,
        marginAvailable: Math.max(0, marginAvailable),
      };
    });
  }, [activeOrders]);

  const getUserBalance = async () => {
    try {
      if (!user?.UserId) return;
      const balance = await tradingAPI.getLedgerBalance(user.UserId);
      const ledgerBalance = parseFloat(balance || 0);

      setBalanceData((prev) => {
        const m2m = ledgerBalance;
        return {
          ...prev,
          ledgerBalance,
          m2m,
        };
      });
    } catch (error) {
      setBalanceData((prev) => ({ ...prev, ledgerBalance: 0 }));
    }
  };

  const getActiveOrders = async () => {
    try {
      if (!user?.UserId) return;
      let orders = await tradingAPI.getConsolidatedTrades(user.UserId);
      if (typeof orders === 'string') {
        try {
          orders = JSON.parse(orders);
        } catch (e) {
          setActiveOrders([]);
          return;
        }
      }
      setActiveOrders(Array.isArray(orders) ? orders : []);
    } catch (error) {
      setActiveOrders([]);
    }
  };

  const getTransactionHistory = async () => {
    try {
      if (!user?.UserId) return;
      let transactions = await tradingAPI.getUserBalanceLedger(user.UserId);
      if (typeof transactions === 'string') {
        try {
          transactions = JSON.parse(transactions);
        } catch (e) {
          setTransactionHistory([]);
          return;
        }
      }
      const processed = (Array.isArray(transactions) ? transactions : []).map((t) => ({
        ...t,
        TransactionType:
          t.TransactionType === '1'
            ? 'Deposit'
            : t.TransactionType === '2'
            ? 'Withdrawal'
            : t.TransactionType === '3'
            ? 'Profit'
            : t.TransactionType === '4'
            ? 'Loss'
            : t.TransactionType,
      }));
      setTransactionHistory(processed);
    } catch (error) {
      setTransactionHistory([]);
    }
  };

  const handleNavClick = (navId) => {
    switch (navId) {
      case 'home':
        navigate('/dashboard');
        break;
      case 'orders':
        navigate('/orders');
        break;
      case 'portfolio':
        navigate('/portfolio');
        break;
      case 'funds':
        // already here
        break;
      case 'profile':
        navigate('/profile');
        break;
      default:
        break;
    }
  };

  const formatAmount = (value, withSign = false) => {
    const num = parseFloat(value || 0);
    const abs = Math.abs(num);
    const sign = withSign ? (num < 0 ? '-' : '+') : '';
    return `${sign}₹${abs.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const ledger = balanceData.ledgerBalance || 0;
  const available = balanceData.marginAvailable || 0;
  const unrealized = balanceData.activePL || 0;
  const blocked = Math.max(0, ledger - available);
  const equity = ledger + unrealized;

  return (
    <div className="h-screen bg-app-bg text-app-text-primary flex flex-col">
      {/* Header */}
      <div className="flex-shrink-0 bg-app-surface border-b border-app-border px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-app-blue/10 flex items-center justify-center">
            <Landmark className="w-5 h-5 text-app-blue" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-app-text-primary tracking-tight">Funds</h1>
            <p className="text-[11px] text-app-text-secondary">
              Manage your trading account balance &amp; margin
            </p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24 space-y-4">
        {/* Summary card */}
        <div className="rounded-2xl bg-app-surface border border-app-border px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] uppercase tracking-[0.18em] text-app-text-secondary">
                Current equity
              </p>
              <p className="mt-1 text-2xl font-semibold text-app-text-primary tracking-tight">
                {formatAmount(equity)}
              </p>
              <p className="mt-1 text-[11px] text-app-green">
                Unrealized P&amp;L {formatAmount(unrealized, true)}
              </p>
            </div>
            <div className="flex flex-col gap-2 min-w-[106px]">
              <button
                className="w-full rounded-lg bg-app-blue hover:bg-app-blue-hover text-white text-[13px] font-semibold py-2 active:scale-[0.98] transition-transform"
                onClick={() => navigate('/profile', { state: { openModal: 'deposit' } })}
              >
                Add Funds
              </button>
              <button
                className="w-full rounded-lg bg-app-bg hover:bg-app-border text-app-text-primary text-[13px] font-semibold py-2 border border-app-border active:scale-[0.98] transition-transform"
                onClick={() => navigate('/profile', { state: { openModal: 'withdraw' } })}
              >
                Withdraw
              </button>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex items-center rounded-2xl bg-app-surface border border-app-border p-0.5">
          <button
            className={`flex-1 py-2.5 text-[13px] font-semibold rounded-2xl transition-all ${
              activeTab === 'info'
                ? 'bg-app-bg text-app-text-primary'
                : 'text-app-text-secondary'
            }`}
            onClick={() => setActiveTab('info')}
          >
            Info
          </button>
          <button
            className={`flex-1 py-2.5 text-[13px] font-semibold rounded-2xl transition-all ${
              activeTab === 'transactions'
                ? 'bg-app-bg text-app-text-primary'
                : 'text-app-text-secondary'
            }`}
            onClick={() => setActiveTab('transactions')}
          >
            Transactions
          </button>
        </div>

        {activeTab === 'info' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-app-surface border border-app-border px-3 py-3">
                <p className="text-[11px] text-app-text-secondary">Balance</p>
                <p className="mt-1 text-[15px] font-semibold text-app-text-primary">
                  {formatAmount(ledger)}
                </p>
              </div>
              <div className="rounded-2xl bg-app-surface border border-app-border px-3 py-3">
                <p className="text-[11px] text-app-text-secondary">Available Margin</p>
                <p className="mt-1 text-[15px] font-semibold text-app-green">
                  {formatAmount(available)}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-app-surface border border-app-border px-3 py-3 flex items-center justify-between">
              <div>
                <p className="text-[11px] text-app-text-secondary">Unrealized P&amp;L</p>
                <p className="mt-1 text-[15px] font-semibold text-app-green">
                  {formatAmount(unrealized, true)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-app-surface border border-app-border px-3 py-3">
                <p className="text-[11px] text-app-text-secondary">Blocked Margin</p>
                <p className="mt-1 text-[15px] font-semibold text-app-text-primary">
                  {formatAmount(blocked)}
                </p>
              </div>
              <div className="rounded-2xl bg-app-surface border border-app-border px-3 py-3">
                <p className="text-[11px] text-app-text-secondary">Equity</p>
                <p className="mt-1 text-[15px] font-semibold text-app-text-primary">
                  {formatAmount(equity)}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-app-surface border border-app-border p-3 space-y-3">
            <div className="flex justify-between items-center px-3 py-2.5 rounded-xl bg-app-bg border border-app-border">
              <span className="text-[12px] font-medium text-app-text-secondary">
                User Current Balance
              </span>
              <span className="text-xs font-semibold text-app-green">
                {formatAmount(ledger)}
              </span>
            </div>
            {transactionHistory && transactionHistory.length > 0 ? (
              <div className="space-y-2.5">
                {transactionHistory.map((t, idx) => {
                  const amount = parseFloat(t.Amount || 0);
                  const isNegative =
                    amount < 0 ||
                    t.TransactionType === 'Withdrawal' ||
                    t.TransactionType === 'Loss';
                  const displayAmount = Math.abs(amount);

                  return (
                    <div
                      key={idx}
                      className="rounded-xl bg-app-bg border border-app-border px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-medium text-app-text-primary truncate">
                            {t.TransactionType || '-'}
                          </p>
                          {t.ScriptName && (
                            <p className="mt-0.5 text-[11px] text-app-text-secondary truncate">
                              {t.ScriptName}
                            </p>
                          )}
                          {t.Notes && t.Notes !== 'None' && (
                            <p className="mt-0.5 text-[11px] text-app-text-tertiary line-clamp-2">
                              {t.Notes}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p
                            className={`text-[12px] font-semibold ${
                              isNegative ? 'text-app-red' : 'text-app-green'
                            }`}
                          >
                            {`${isNegative ? '-' : '+'}₹${displayAmount.toLocaleString(
                              'en-IN',
                              {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              }
                            )}`}
                          </p>
                          <p className="mt-1 text-[10px] text-app-text-tertiary">
                            {t.CreatedDate || '-'}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center text-slate-500 py-10 text-[13px]">
                No transactions found
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Navigation */}
      <div
        className="fixed bottom-0 left-0 right-0 z-50"
        style={{
          backdropFilter: 'blur(20px)',
          WebkitBackdropFilter: 'blur(20px)',
        }}
      >
        <div
          className="bg-app-surface/80 border-t border-app-border/50 px-2 sm:px-2 py-3 sm:py-3"
          style={{
            boxShadow:
              '0 -4px 20px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
          }}
        >
          <div className="flex justify-around items-center">
            {bottomNavItems.map((item) => (
              <button
                key={item.id}
                onClick={() => handleNavClick(item.id)}
                className={`flex flex-col items-center py-2 px-3 sm:py-2 sm:px-4 rounded-xl transition-all duration-200 ${
                  item.id === 'funds' ? 'bg-app-blue/10' : ''
                }`}
                style={{
                  transform:
                    item.id === 'funds' ? 'translateY(-2px)' : 'translateY(0)',
                }}
              >
                <item.icon
                  className={`w-6 h-6 sm:w-7 sm:h-7 mb-1 sm:mb-1 transition-colors ${
                    item.id === 'funds'
                      ? 'text-app-blue'
                      : 'text-app-text-tertiary'
                  }`}
                />
                <span
                  className={`text-xs sm:text-xs font-medium transition-colors ${
                    item.id === 'funds'
                      ? 'text-app-blue'
                      : 'text-app-text-tertiary'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Funds;


