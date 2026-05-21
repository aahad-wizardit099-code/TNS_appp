import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { useState, useEffect } from 'react';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import MarketWatch from './pages/MarketWatch';
import Orders from './pages/Orders';
import Portfolio from './pages/Portfolio';
import Tools from './pages/Tools';
import Profile from './pages/Profile';
import Messages from './pages/Messages';
import Funds from './pages/Funds';
import SplashScreen from './pages/SplashScreen';
import OnboardingStep1 from './pages/OnboardingStep1';
import OnboardingStep2 from './pages/OnboardingStep2';
import Welcome from './pages/Welcome';
import Registration from './pages/Registration';
import { AuthProvider, useAuth } from './hooks/useAuth.jsx';
import OrderTrade from './pages/OrderTrade';
import PlaceOrderPage from './pages/PlaceOrderPage';

// Component to persist route
function RoutePersist() {
  const location = useLocation();
  const { isAuthenticated, loading } = useAuth();

  // Save route to localStorage whenever it changes (only for authenticated routes)
  useEffect(() => {
    if (isAuthenticated && !loading) {
      const protectedRoutes = ['/dashboard', '/orders', '/portfolio', '/messages', '/profile', '/marketwatch', '/tools'];
      const currentPath = location.pathname;
      
      // Only save if it's a protected route (not login, registration, onboarding, etc.)
      if (protectedRoutes.some(route => currentPath.startsWith(route)) || currentPath.startsWith('/order/') || currentPath === '/place-order') {
        localStorage.setItem('lastRoute', currentPath);
      }
    }
  }, [location.pathname, isAuthenticated, loading]);

  return null;
}

function AppRoutes() {
  const { isAuthenticated } = useAuth();

  return (
    <>
      <RoutePersist />
      <Routes>
        <Route 
          path="/onboarding-step-1" 
          element={<OnboardingStep1 />} 
        />
        <Route 
          path="/onboarding-step-2" 
          element={<OnboardingStep2 />} 
        />
        <Route 
          path="/welcome" 
          element={<Welcome />} 
        />
        <Route 
          path="/login" 
          element={isAuthenticated ? <Navigate to="/dashboard" /> : <Login />} 
        />
        <Route 
          path="/registration" 
          element={isAuthenticated ? <Navigate to="/dashboard" /> : <Registration />} 
        />
        <Route 
          path="/dashboard" 
          element={isAuthenticated ? <Dashboard /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/marketwatch" 
          element={isAuthenticated ? <MarketWatch /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/order/:token" 
          element={isAuthenticated ? <OrderTrade /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/place-order" 
          element={isAuthenticated ? <PlaceOrderPage /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/orders" 
          element={isAuthenticated ? <Orders /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/portfolio" 
          element={isAuthenticated ? <Portfolio /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/tools" 
          element={isAuthenticated ? <Tools /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/messages" 
          element={isAuthenticated ? <Messages /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/funds" 
          element={isAuthenticated ? <Funds /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/profile" 
          element={isAuthenticated ? <Profile /> : <Navigate to="/login" />} 
        />
        <Route 
          path="/" 
          element={
            isAuthenticated ? (
              (() => {
                const savedRoute = localStorage.getItem('lastRoute');
                return <Navigate to={savedRoute || '/dashboard'} replace />;
              })()
            ) : (
              <Navigate to="/onboarding-step-1" />
            )
          } 
        />
      </Routes>
    </>
  );
}

function AppContent() {
  const [showSplash, setShowSplash] = useState(true);
  const [hasSeenSplash, setHasSeenSplash] = useState(false);

  const handleSplashFinish = () => {
    setShowSplash(false);
    setHasSeenSplash(true);
  };

  // Show splash screen only on first visit
  if (showSplash && !hasSeenSplash) {
    return <SplashScreen onFinish={handleSplashFinish} />;
  }

  return (
    <div className="min-h-screen bg-white">
      <AppRoutes />
      <Toaster 
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#363636',
            color: '#fff',
          },
        }}
      />
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <Router future={{ v7_relativeSplatPath: true }}>
        <AppContent />
      </Router>
    </AuthProvider>
  );
}

export default App;
