import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Home, FileText, Briefcase, User, Landmark, ArrowLeft } from 'lucide-react';
import { useAuth } from '../hooks/useAuth.jsx';
import AppChatComponent from '../components/CustomerSuportChat.jsx';

const Messages = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const bottomNavItems = [
    { id: 'home', icon: Home, label: 'Home' },
    { id: 'orders', icon: FileText, label: 'Orders' },
    { id: 'portfolio', icon: Briefcase, label: 'Portfolio' },
    { id: 'funds', icon: Landmark, label: 'Funds' },
    { id: 'profile', icon: User, label: 'Profile' }
  ];

  const handleTabClick = (tabId) => {
    switch (tabId) {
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
        navigate('/funds');
        break;
      case 'profile':
        navigate('/profile');
        break;
      default:
        break;
    }
  };

  const customerId = localStorage.getItem('userid');

  return (
    <div className="h-screen bg-app-bg text-app-text-primary flex flex-col">
      {/* Header */}
      <div className="flex-shrink-0 bg-app-surface border-b border-app-border px-4 py-3">
        <div className="flex justify-between items-center">
          <button
            type="button"
            onClick={() => navigate('/profile')}
            className="p-1 -ml-1 rounded-lg hover:bg-app-border/50 transition-colors"
            aria-label="Back to profile"
          >
            <ArrowLeft className="w-5 h-5 text-app-text-primary" />
          </button>
          <h1 className="text-lg font-semibold text-app-text-primary">Messages</h1>
          <div className="w-9" />
        </div>
      </div>

      {/* Chat Body */}
      <div className="flex-1 overflow-hidden">
        <AppChatComponent
          customerId={customerId}
          className="h-full"
        />
      </div>

      {/* Bottom Navigation - Glassmorphism */}
      <div className="flex-shrink-0" style={{
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
      }}>
        <div className="bg-app-surface/80 border-t border-app-border/50 px-2 sm:px-2 py-3 sm:py-3" style={{
          boxShadow: '0 -4px 20px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
        }}>
          <div className="flex justify-around items-center">
            {bottomNavItems.map((item) => (
              <button
                key={item.id}
                onClick={() => handleTabClick(item.id)}
                className="flex flex-col items-center py-2 px-3 sm:py-2 sm:px-4 rounded-xl transition-all duration-200"
                style={{ transform: 'translateY(0)' }}
              >
                <item.icon 
                  className="w-6 h-6 sm:w-7 sm:h-7 mb-1 sm:mb-1 transition-colors text-app-text-tertiary"
                />
                <span className="text-xs sm:text-xs font-medium transition-colors text-app-text-tertiary">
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

export default Messages;


