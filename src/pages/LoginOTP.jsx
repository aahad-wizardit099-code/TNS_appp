import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, Smartphone, KeyRound } from 'lucide-react';
import { authAPI } from '../services/api';
import { generateDeviceId, getDeviceIP } from '../utils/deviceUtils';
import { useAuth } from '../hooks/useAuth.jsx';
import { storeUserDataToLocalStorage } from '../utils/userDataStorage';
import logo from '../assets/logo.svg';

/**
 * Test OTP Login page
 * Endpoints: POST /loginotp, GET /verifyotp
 */
const LoginOTP = () => {
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [step, setStep] = useState('phone'); // 'phone' | 'otp'
  const [loading, setLoading] = useState(false);
  const [shakeError, setShakeError] = useState(false);
  const navigate = useNavigate();
  const { login } = useAuth();

  const triggerShake = () => {
    setShakeError(true);
    setTimeout(() => setShakeError(false), 500);
  };

  const handleSendOtp = async (e) => {
    e.preventDefault();
    const trimmedPhone = phone.trim().replace(/\D/g, '');
    if (!trimmedPhone) {
      toast.error('Please enter your phone number');
      return;
    }

    setLoading(true);
    try {
      const response = await authAPI.loginOtp(trimmedPhone);

      if (response?.authCode === 200 && response?.response === 'success') {
        toast.success('OTP sent successfully');
        setStep('otp');
        setOtp('');
      } else if (response?.authCode === 401) {
        triggerShake();
        toast.error(response?.message || 'Invalid number');
      } else if (response?.authCode === 403) {
        triggerShake();
        toast.error(response?.message || 'Account blocked');
      } else {
        triggerShake();
        toast.error(response?.message || 'Failed to send OTP');
      }
    } catch (error) {
      console.error('Send OTP error:', error);
      triggerShake();
      toast.error('Failed to send OTP. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    const trimmedPhone = phone.trim().replace(/\D/g, '');
    const trimmedOtp = otp.trim();
    if (!trimmedPhone || !trimmedOtp) {
      toast.error('Please enter the OTP');
      return;
    }

    setLoading(true);
    try {
      const response = await authAPI.verifyOtp(trimmedPhone, trimmedOtp);

      // Success: response has UserId (same structure as checklogin)
      if (response && response.UserId) {
        const deviceId = generateDeviceId();
        const deviceIp = await getDeviceIP();
        const userData = {
          ...response,
          deviceId,
          deviceIp,
          oldpassword: null
        };

        storeUserDataToLocalStorage(response, null);
        localStorage.setItem('loginResponse', JSON.stringify(response));

        try {
          sessionStorage.removeItem('cfd_risk_acknowledged');
        } catch (_) {}

        login(userData);
        toast.success(`Welcome back, ${response.ClientName}!`);
        const savedRoute = localStorage.getItem('lastRoute');
        navigate(savedRoute && savedRoute !== '/dashboard' ? savedRoute : '/dashboard');
        return;
      }

      // Error responses
      if (response?.authCode === 400) {
        triggerShake();
        toast.error(response?.message || 'Invalid or expired OTP');
      } else if (response?.authCode === 401) {
        triggerShake();
        toast.error(response?.message || 'Invalid number');
      } else if (response?.authCode === 403) {
        triggerShake();
        toast.error(response?.message || 'Account blocked');
      } else {
        triggerShake();
        toast.error(response?.message || 'Verification failed');
      }
    } catch (error) {
      console.error('Verify OTP error:', error);
      triggerShake();
      toast.error('Verification failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleBack = () => {
    if (step === 'otp') {
      setStep('phone');
      setOtp('');
    } else {
      navigate('/login');
    }
  };

  return (
    <div className="min-h-screen bg-[#02050a] flex flex-col items-center justify-center p-4">
      <div className="absolute top-4 left-4">
        <button
          onClick={handleBack}
          className="flex items-center text-slate-400 hover:text-white transition-colors text-sm"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back
        </button>
      </div>

      <div
        className={`w-full max-w-sm rounded-2xl p-8 bg-slate-900/80 border border-slate-700/50 backdrop-blur-sm transition-all ${
          shakeError ? 'animate-shake' : ''
        }`}
      >
        <div className="flex items-center justify-center gap-2 mb-6">
          <img src={logo} alt="Logo" className="w-10 h-10 rounded-lg" />
          <span className="text-white font-semibold text-lg">OTP Login (Test)</span>
        </div>

        {step === 'phone' ? (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="block text-slate-400 text-sm mb-2">Phone Number</label>
              <div className="relative">
                <Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 8846735392"
                  className="w-full pl-10 pr-4 py-3 rounded-lg bg-slate-800/80 border border-slate-600/50 text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  autoFocus
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? 'Sending...' : 'Send OTP'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="text-center mb-4">
              <p className="text-slate-400 text-sm">
                OTP sent to <span className="text-white font-medium">+91 {phone.replace(/\D/g, '')}</span>
              </p>
              <button
                type="button"
                onClick={() => setStep('phone')}
                className="text-blue-400 hover:text-blue-300 text-sm mt-1"
              >
                Change number
              </button>
            </div>
            <div>
              <label className="block text-slate-400 text-sm mb-2">Enter OTP</label>
              <div className="relative">
                <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="e.g. 2291"
                  className="w-full pl-10 pr-4 py-3 rounded-lg bg-slate-800/80 border border-slate-600/50 text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 text-center text-lg tracking-widest"
                  autoFocus
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? 'Verifying...' : 'Verify & Login'}
            </button>
          </form>
        )}

        <p className="text-center text-slate-500 text-xs mt-6">
          Test template for OTP login feature
        </p>
      </div>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          10%, 30%, 50%, 70%, 90% { transform: translateX(-6px); }
          20%, 40%, 60%, 80% { transform: translateX(6px); }
        }
        .animate-shake { animation: shake 0.5s ease-in-out; }
      `}</style>
    </div>
  );
};

export default LoginOTP;
