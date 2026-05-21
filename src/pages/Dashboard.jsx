import React, { useState, useEffect } from 'react';
import { useAuth } from '../hooks/useAuth.jsx';
import { useNavigate } from 'react-router-dom';
import { Search, Plus, Home, FileText, Briefcase, User, TrendingUp, TrendingDown, ArrowLeft, MessageSquare, Landmark } from 'lucide-react';
import { tradingAPI } from '../services/api';
import MarketWatch from './MarketWatch';
import toast from 'react-hot-toast';
import { fetchAndCacheKYCStatus } from '../utils/kycUtils';

const Dashboard = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [watchlistTab, setWatchlistTab] = useState('indices');
  const [marketData, setMarketData] = useState({});
  const [watchlistData, setWatchlistData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showRiskModal, setShowRiskModal] = useState(false);
  const [riskChecked, setRiskChecked] = useState(false);

  const bottomNavItems = [
    { id: 'home', icon: Home, label: 'Home' },
    { id: 'orders', icon: FileText, label: 'Orders' },
    { id: 'portfolio', icon: Briefcase, label: 'Portfolio' },
    { id: 'funds', icon: Landmark, label: 'Funds' },
    { id: 'profile', icon: User, label: 'Profile' }
  ];

  useEffect(() => {
    if (user?.UserId) {
      fetchMarketData();
      fetchWatchlistData();
      // Fetch and cache KYC status when app loads
      fetchAndCacheKYCStatus(user.UserId).catch(error => {
        console.error('Error fetching KYC status on app load:', error);
      });
      // Show risk acknowledgment on each fresh login (per session)
      const hasAck = sessionStorage.getItem('cfd_risk_acknowledged');
      if (hasAck !== 'true') {
        setShowRiskModal(true);
      }
    }
  }, [user]);

  const fetchMarketData = async () => {
    setLoading(true);
    try {
      // Fetch market indices data
      // This would be replaced with actual API calls
      const mockMarketData = {
        nifty: { value: '17759.30', change: '+446.40', changePercent: '+2.58%' },
        sensex: { value: '59,537.07', change: '+446.40', changePercent: '+2.58%' },
        niftyBA: { value: '17759.30', change: '+446.40', changePercent: '+2' }
      };
      setMarketData(mockMarketData);
    } catch (error) {
      console.error('Error fetching market data:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchWatchlistData = async () => {
    try {
      // Fetch user's watchlist data
      const mockWatchlist = [
        { name: 'NIFTY 100', value: '18,112.40', change: '+445.95', changePercent: '+2.52%' },
        { name: 'NIFTY SMALL CAP', value: '18,112.40', change: '+445.95', changePercent: '+2.52%' },
        { name: 'NIFTY MID CAP', value: '18,112.40', change: '+445.95', changePercent: '+2.52%' }
      ];
      setWatchlistData(mockWatchlist);
    } catch (error) {
      console.error('Error fetching watchlist:', error);
    }
  };

  const handleLogout = () => {
    logout();
    toast.success('Logged out successfully');
  };

  const handleQuickLinkClick = (link) => {
    // Handle quick link navigation
    console.log('Quick link clicked:', link);
  };

  const handleAddToWatchlist = () => {
    // Handle adding new item to watchlist
    console.log('Add to watchlist clicked');
  };

  const handleRiskAgree = () => {
    sessionStorage.setItem('cfd_risk_acknowledged', 'true');
    setShowRiskModal(false);
    setRiskChecked(false);
  };

  const handleTabClick = (tabId) => {
    setActiveTab(tabId);
    switch(tabId) {
      case 'home':
        // Stay on current page, show MarketWatch
        break;
      case 'orders':
        navigate('/orders');
        break;
      case 'portfolio':
        navigate('/portfolio');
        break;
      case 'funds':
        navigate('/funds');
        break;
      case 'profile':
        navigate('/profile');
        break;
      default:
        break;
    }
  };

  return (
    <div className="h-screen overflow-hidden flex flex-col" style={{ height: '100dvh', background: '#080C12' }}>

      {/* Main Content - Show MarketWatch when on home tab */}
      <div className="flex-1 overflow-hidden">
        {activeTab === 'home' ? (
          <MarketWatch />
        ) : (
          <div className="flex items-center justify-center h-full">
            <p className="text-app-text-secondary">Select a tab from bottom navigation</p>
          </div>
        )}
      </div>

      {/* Bottom Navigation Bar - Part of flex layout */}
      <div className="flex-shrink-0 z-50" style={{
        background: '#080C12',
      }}>
        <div className="border-t border-app-border/50 px-2 sm:px-2 py-3 sm:py-3" style={{
          background: 'rgba(15, 20, 30, 0.95)',
          boxShadow: '0 -4px 20px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
        }}>
          <div className="flex justify-around items-center">
            {bottomNavItems.map((item) => (
              <button
                key={item.id}
                onClick={() => handleTabClick(item.id)}
                className={`flex flex-col items-center py-2 px-3 sm:py-2 sm:px-4 rounded-xl transition-all duration-200 ${
                  item.id === activeTab ? 'bg-app-blue/10' : ''
                }`}
                style={{
                  transform: item.id === activeTab ? 'translateY(-2px)' : 'translateY(0)',
                }}
              >
                <item.icon 
                  className={`w-6 h-6 sm:w-7 sm:h-7 mb-1 sm:mb-1 transition-colors ${
                    item.id === activeTab ? 'text-app-blue' : 'text-app-text-tertiary'
                  }`}
                />
                <span className={`text-xs sm:text-xs font-medium transition-colors ${
                  item.id === activeTab ? 'text-app-blue' : 'text-app-text-tertiary'
                }`}>
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* CFD Risk Acknowledgment Modal */}
      {showRiskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="bg-blue-700 rounded-lg max-w-sm w-[90%] shadow-xl border border-blue-400/60">
            <div className="flex items-center justify-between px-4 py-3 border-b border-blue-400/40">
              <div className="flex items-center gap-2">
                <span className="text-yellow-300 text-lg">⚠️</span>
                <h2 className="text-sm font-semibold text-white">Acknowledgment</h2>
              </div>
              <button
                className="text-blue-100 hover:text-white text-lg leading-none"
                onClick={() => setShowRiskModal(false)}
              >
                ×
              </button>
            </div>
            <div className="px-4 py-4 space-y-3 text-[13px] text-blue-50">
              <p className="leading-relaxed text-center">
                CFDs are complex and risky products. Trading on margin is highly risky – you can
                lose all of the funds you invest. Make sure you understand these risks and that
                CFDs are suitable for you before trading.
              </p>
              <div className="mt-2 border border-yellow-300/80 bg-yellow-400/20 rounded-md px-3 py-2 flex gap-2 items-start text-xs text-yellow-50">
                <span className="mt-[2px]">⚠️</span>
                <p>
                  <span className="font-semibold">Important:</span> Please read and understand this
                  risk disclosure before proceeding with CFD trading.
                </p>
              </div>
              <label className="mt-3 flex items-start gap-2 text-xs text-blue-50">
                <input
                  type="checkbox"
                  className="mt-[2px] h-3.5 w-3.5 rounded border-blue-200 bg-transparent"
                  checked={riskChecked}
                  onChange={(e) => setRiskChecked(e.target.checked)}
                />
                <span>
                  I have read and understood the above-stated CFD Risk Disclosure and acknowledge
                  the same.
                </span>
              </label>
            </div>
            <div className="px-4 py-3 border-t border-blue-400/40 flex justify-end">
              <button
                disabled={!riskChecked}
                onClick={handleRiskAgree}
                className={`px-4 py-1.5 text-sm font-semibold rounded ${
                  riskChecked
                    ? 'bg-white text-blue-700 hover:bg-blue-50'
                    : 'bg-blue-500/40 text-blue-100 cursor-not-allowed'
                }`}
              >
                I Agree
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden logout button for testing */}
      {/* <button
        onClick={handleLogout}
        className="fixed top-4 right-4 bg-red-500 text-white px-3 py-1 rounded text-sm"
      >
        Logout
      </button> */}
    </div>
  );
};

export default Dashboard;