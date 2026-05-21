import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import OrderModal from '../components/OrderModal';
import { useAuth } from '../hooks/useAuth.jsx';

export default function PlaceOrderPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const symbol = location.state?.symbol || null;

  if (!symbol) {
    return (
      <div className="min-h-screen bg-app-bg flex flex-col">
        <div className="flex items-center gap-2 p-4 border-b border-app-border bg-app-surface">
          <button
            onClick={() => navigate(-1)}
            className="p-1 -ml-1 text-app-text-secondary hover:text-app-text-primary"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-lg font-semibold text-app-text-primary">Place Order</h1>
        </div>
        <div className="flex-1 flex items-center justify-center p-4">
          <p className="text-app-text-secondary">No symbol selected. Go back and select a symbol from Market Watch.</p>
        </div>
      </div>
    );
  }

  return (
    <OrderModal
      asPage
      isOpen={true}
      symbol={symbol}
      user={user}
      onClose={() => navigate(-1)}
      onOrderPlaced={() => {}}
    />
  );
}
