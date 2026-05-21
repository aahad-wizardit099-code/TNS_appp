import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth.jsx';
import { useNavigate } from 'react-router-dom';
import { FileText, Clock, CheckCircle, XCircle, TrendingUp, TrendingDown, Home, Briefcase, User, MessageSquare, Landmark } from 'lucide-react';
import { tradingAPI } from '../services/api';
import toast from 'react-hot-toast';
import { useWebSocket } from '../hooks/useWebSocket';
import webSocketService from '../services/websocketService';

const getCachedExchangeRate = () => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const cachedRate = window.localStorage.getItem('USD_TO_INR_RATE');
    if (cachedRate) {
      const parsed = parseFloat(cachedRate);
      if (!isNaN(parsed) && parsed > 0) {
        return parsed;
      }
    }
  } catch (error) {
    console.error('Error reading cached exchange rate:', error);
  }
  return null;
};

const Orders = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('active');
  
  // WebSocket references
  const tokensRef = useRef(null);
  const fxSymbolsRef = useRef([]);
  const mountedRef = useRef(true);
  const activeTabRef = useRef(activeTab); // Keep ref for stable callbacks
  const [usdToInrRate, setUsdToInrRate] = useState(() => {
    const cachedRate = getCachedExchangeRate();
    return cachedRate ?? 88.65;
  }); // Default fallback rate
  const [hasReliableFxRate, setHasReliableFxRate] = useState(() => !!getCachedExchangeRate());
  const exchangeRateIntervalRef = useRef(null);
  const ordersStateRef = useRef([]); // Keep reference to current orders for preserving WebSocket updates
  const fxUpdateQueueRef = useRef(new Map());
  const fxUpdateTimeoutRef = useRef(null);
  const activeOrdersIntervalRef = useRef(null); // Lightweight polling for active orders

  const tabs = [
    { id: 'pending', label: 'Pending' },
    { id: 'active', label: 'Active' },
    { id: 'closed', label: 'Closed' },
    { id: 'sltp', label: 'SL/TP' }
  ];

  const bottomNavItems = [
    { id: 'home', icon: Home, label: 'Home' },
    { id: 'orders', icon: FileText, label: 'Orders' },
    { id: 'portfolio', icon: Briefcase, label: 'Portfolio' },
    { id: 'funds', icon: Landmark, label: 'Funds' },
    { id: 'profile', icon: User, label: 'Profile' }
  ];

  // Fetch USD to INR exchange rate
  const fetchExchangeRate = useCallback(async () => {
    try {
      const response = await fetch('https://api.exchangerate-api.com/v4/latest/USD');
      const data = await response.json();
      if (data.rates && data.rates.INR) {
        const rate = parseFloat(data.rates.INR);
        if (!isNaN(rate) && rate > 0) {
          setUsdToInrRate(rate);
          setHasReliableFxRate(true);
          try {
            localStorage.setItem('USD_TO_INR_RATE', rate.toString());
          } catch (storageError) {
            console.error('Error caching exchange rate:', storageError);
          }
          return rate;
        }
      }
    } catch (error) {
      console.error('Error fetching exchange rate:', error);
    }
    return null;
  }, []);

  // Update activeTab ref when it changes
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  // Handle WebSocket messages for MCX/NSE
  const handleWebSocketMessage = useCallback((data) => {
    if (activeTabRef.current !== 'active') return;
    if (!data?.instrument_token) return;
    
    const tokenToFind = data.instrument_token.toString();
    
    setOrders(prevOrders => {
      let hasChanges = false;
      const updatedOrders = prevOrders.map(order => {
        // Only update active orders and non-FX orders
        if (order.TokenNo?.toString() === tokenToFind && !order.isFX) {
          const bid = data.bid === "0" || data.bid === 0 ? data.last_price : data.bid;
          const ask = data.ask === "0" || data.ask === 0 ? data.last_price : data.ask;
          
          let currentPrice = 0;
          let profitLoss = 0;
          
          // Use actualLot (symbol lot size) if available for lot size calculation
          const actualLotSize = parseFloat(order.actualLot || order.Lotsize || order.selectedlotsize || 1);
          const lotValue = order.Lot === "0" || order.Lot === 0 || !order.Lot ? order.selectedlotsize : order.Lot;
          const numberOfLots = parseFloat(lotValue || order.selectedlotsize || 1);
          const lotSize = actualLotSize * numberOfLots;
          
          if (order.OrderCategory === "SELL") {
            currentPrice = ask;
            profitLoss = (parseFloat(order.OrderPrice) - parseFloat(currentPrice)) * lotSize;
          } else {
            currentPrice = bid;
            profitLoss = (parseFloat(currentPrice) - parseFloat(order.OrderPrice)) * lotSize;
          }
          
          // Subtract Brokerage from profitLoss (Brokerage is already in rupees)
          const brokerage = parseFloat(order.Brokerage || 0);
          profitLoss = profitLoss - brokerage;
          
          const newCurrentPrice = parseFloat(currentPrice);
          const newProfitLoss = parseFloat(profitLoss.toFixed(2));
          
          // Only update if values actually changed
          if (order.currentPrice !== newCurrentPrice || order.profitLoss !== newProfitLoss) {
            hasChanges = true;
            return {
              ...order,
              currentPrice: newCurrentPrice,
              profitLoss: newProfitLoss
            };
          }
        }
        return order;
      });
      
      if (!hasChanges) return prevOrders; // Prevent unnecessary re-render
      
      ordersStateRef.current = updatedOrders;
      return updatedOrders;
    });
  }, []); // Remove activeTab dependency, use ref instead

  // Process queued FX updates (throttled)
  const processFXUpdates = useCallback(() => {
    if (activeTabRef.current !== 'active') {
      fxUpdateQueueRef.current.clear();
      if (fxUpdateTimeoutRef.current) {
        clearTimeout(fxUpdateTimeoutRef.current);
        fxUpdateTimeoutRef.current = null;
      }
      return;
    }

    if (!hasReliableFxRate || usdToInrRate <= 0) {
      fxUpdateTimeoutRef.current = null;
      return;
    }

    if (fxUpdateQueueRef.current.size === 0) {
      fxUpdateTimeoutRef.current = null;
      return;
    }

    const latestUpdates = new Map(fxUpdateQueueRef.current);
    fxUpdateQueueRef.current.clear();

    setOrders(prevOrders => {
      let hasChanges = false;
      const updatedOrders = prevOrders.map(order => {
        if (!order.isFX) return order;

        const symbolName = order.scriptName || order.ScriptName?.split('_')[0];
        const update = latestUpdates.get(symbolName) || latestUpdates.get(order.ScriptName);
        if (!update) return order;

        const { bestBidPriceUSD, bestAskPriceUSD } = update;
        if (bestBidPriceUSD <= 0 && bestAskPriceUSD <= 0) return order;

        const conversionRate = usdToInrRate;
        const actualLotSize = parseFloat(order.actualLot || order.Lotsize || order.selectedlotsize || 1);
        const lotValue = order.Lot === "0" || order.Lot === 0 || !order.Lot ? order.selectedlotsize : order.Lot;
        const numberOfLots = parseFloat(lotValue || order.selectedlotsize || 1);
        const lotSize = actualLotSize * numberOfLots;

        let currentPrice = 0;
        let profitLoss = 0;
        let currentPriceUSD = 0;
        let profitLossUSD = 0;

        // For FOREX: OrderPrice from API is in INR, WebSocket prices are in USD
        // Convert OrderPrice from INR to USD, then calculate P/L in USD, then convert to INR
        const orderPriceUSD = parseFloat(order.OrderPrice) / conversionRate;
        
        if (order.OrderCategory === "SELL") {
          currentPriceUSD = bestAskPriceUSD;
          currentPrice = bestAskPriceUSD * conversionRate;
          // Calculate P/L in USD first
          profitLossUSD = (orderPriceUSD - currentPriceUSD) * lotSize;
        } else {
          currentPriceUSD = bestBidPriceUSD;
          currentPrice = bestBidPriceUSD * conversionRate;
          // Calculate P/L in USD first
          profitLossUSD = (currentPriceUSD - orderPriceUSD) * lotSize;
        }
        
        // Convert P/L from USD to INR
        profitLoss = profitLossUSD * conversionRate;
        
        // Subtract Brokerage from profitLoss (Brokerage is already in rupees)
        const brokerage = parseFloat(order.Brokerage || 0);
        profitLoss = profitLoss - brokerage;

        const newCurrentPrice = parseFloat(currentPrice);
        const newProfitLoss = parseFloat(profitLoss.toFixed(2));
        const newCurrentPriceUSD = parseFloat(currentPriceUSD.toFixed(5));
        const newProfitLossUSD = parseFloat(profitLossUSD.toFixed(2));

        const priceDiff = Math.abs((order.currentPrice || 0) - newCurrentPrice);
        const plDiff = Math.abs((order.profitLoss || 0) - newProfitLoss);
        const priceUSDDiff = Math.abs((order.currentPriceUSD || 0) - newCurrentPriceUSD);
        const plUSDDiff = Math.abs((order.profitLossUSD || 0) - newProfitLossUSD);

        const minPriceChange = 0.0001;
        const minPLChange = 0.01;

        if (priceDiff >= minPriceChange || plDiff >= minPLChange ||
            priceUSDDiff >= minPriceChange || plUSDDiff >= minPLChange || order.awaitingFxRate) {
          hasChanges = true;
          return {
            ...order,
            currentPrice: newCurrentPrice,
            profitLoss: newProfitLoss,
            currentPriceUSD: newCurrentPriceUSD,
            orderPriceUSD: parseFloat(orderPriceUSD.toFixed(5)),
            profitLossUSD: newProfitLossUSD,
            buyUSD: bestAskPriceUSD,
            sellUSD: bestBidPriceUSD,
            ltpUSD: (bestBidPriceUSD + bestAskPriceUSD) / 2,
            awaitingFxRate: false
          };
        }

        return order;
      });

      if (!hasChanges) return prevOrders;

      ordersStateRef.current = updatedOrders;
      return updatedOrders;
    });

    fxUpdateTimeoutRef.current = null;
  }, [usdToInrRate, hasReliableFxRate]); // Remove activeTab dependency
  // Handle WebSocket messages for FX (FOREX/CRYPTO/COMMODITY)
  const handleFXWebSocketMessage = useCallback((tickData) => {
    if (activeTabRef.current !== 'active') return;
    if (!tickData?.type || tickData.type !== 'tick' || !tickData.data) return;

    const { Symbol, BestBid, BestAsk } = tickData.data;
    if (!Symbol) return;

    const bestBidPriceUSD = BestBid?.Price || 0;
    const bestAskPriceUSD = BestAsk?.Price || 0;
    if (bestBidPriceUSD <= 0 && bestAskPriceUSD <= 0) return;

    fxUpdateQueueRef.current.set(Symbol, {
      bestBidPriceUSD,
      bestAskPriceUSD
    });

    if (!fxUpdateTimeoutRef.current) {
      fxUpdateTimeoutRef.current = setTimeout(() => {
        processFXUpdates();
      }, 150);
    }
  }, [processFXUpdates]); // Remove activeTab dependency

  useEffect(() => {
    if (hasReliableFxRate && fxUpdateQueueRef.current.size > 0 && !fxUpdateTimeoutRef.current) {
      fxUpdateTimeoutRef.current = setTimeout(() => {
        processFXUpdates();
      }, 0);
    }
  }, [hasReliableFxRate, processFXUpdates]);

  // Get tokens from active orders for MCX/NSE WebSocket
  const getMCXTokens = useCallback(() => {
    if (activeTab !== 'active') return [];
    
    const activeOrdersList = orders.filter(order => 
      (order.OrderStatus === 'Active' || !order.OrderStatus) && !order.isFX && order.TokenNo
    );
    
    return activeOrdersList.map(order => order.TokenNo.toString());
  }, [orders, activeTab]);

  // Check if there are FX orders
  const hasFXOrders = useCallback(() => {
    if (activeTab !== 'active') return false;
    return orders.some(order => 
      (order.OrderStatus === 'Active' || !order.OrderStatus) && order.isFX
    );
  }, [orders, activeTab]);

  // Use shared WebSocket service for MCX/NSE (only when active tab)
  const mcxTokens = getMCXTokens();
  
  const { isConnected: wsConnected } = useWebSocket(
    activeTab === 'active' ? mcxTokens : [],
    handleWebSocketMessage,
    false // Not FX
  );

  // Use shared WebSocket service for FX (only when active tab and has FX orders)
  const hasFX = hasFXOrders();
  
  const { isConnected: fxWsConnected } = useWebSocket(
    [], // FX doesn't need tokens
    handleFXWebSocketMessage,
    activeTab === 'active' && hasFX // Only subscribe if active tab and has FX orders
  );

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true; // Ensure mounted is true when effect runs
    // Fetch exchange rate on mount and set up periodic updates (every 5 minutes)
    fetchExchangeRate();
    exchangeRateIntervalRef.current = setInterval(() => {
      if (mountedRef.current) {
        fetchExchangeRate();
      }
    }, 5 * 60 * 1000); // Update every 5 minutes
    
    return () => {
      mountedRef.current = false;
      if (exchangeRateIntervalRef.current) {
        clearInterval(exchangeRateIntervalRef.current);
      }
      if (fxUpdateTimeoutRef.current) {
        clearTimeout(fxUpdateTimeoutRef.current);
        fxUpdateTimeoutRef.current = null;
      }
      // WebSocket cleanup is handled by the shared service
    };
  }, [fetchExchangeRate]);

  useEffect(() => {
    if (user?.UserId) {
      fetchOrders();
    }
  }, [user]);

  useEffect(() => {
    if (user?.UserId && activeTab) {
      fetchOrdersByStatus(); // normal load with spinner
    }
  }, [activeTab, user?.UserId]);

  // Lightweight polling to keep active trades in sync in near real-time
  useEffect(() => {
    // Only poll when viewing active orders and a user is present
    if (activeTab === 'active' && user?.UserId) {
      // Clear any existing interval before creating a new one
      if (activeOrdersIntervalRef.current) {
        clearInterval(activeOrdersIntervalRef.current);
      }

      // Poll at a modest interval to avoid heavy load on the page / API
      activeOrdersIntervalRef.current = setInterval(() => {
        // Reuse existing logic to refresh active orders
        fetchOrdersByStatus({ showLoader: false }); // silent refresh, no loading overlay
      }, 2000); // 2 seconds
    } else if (activeOrdersIntervalRef.current) {
      // Stop polling when leaving active tab or user logs out
      clearInterval(activeOrdersIntervalRef.current);
      activeOrdersIntervalRef.current = null;
    }

    // Cleanup on unmount
    return () => {
      if (activeOrdersIntervalRef.current) {
        clearInterval(activeOrdersIntervalRef.current);
        activeOrdersIntervalRef.current = null;
      }
    };
  }, [activeTab, user?.UserId]);

  // Ensure WebSocket connects immediately when active tab has orders
  useEffect(() => {
    if (activeTab === 'active' && orders.length > 0 && !loading) {
      const mcxTokens = getMCXTokens();
      if (mcxTokens.length > 0) {
        const tokensString = mcxTokens.join(',');
        // Ensure WebSocket is connected and subscribed
        setTimeout(() => {
          webSocketService.subscribeToTokens(tokensString);
        }, 100);
      }
    }
  }, [activeTab, orders.length, loading, getMCXTokens]);

  const fetchOrdersByStatus = async (options = {}) => {
    const { showLoader = true } = options;
    // Don't block UI - set loading only when requested
    if (showLoader) {
      setLoading(true);
    }
    try {
      let response;
      
      if (activeTab === 'sltp') {
        // Get SL/TP orders
        response = await tradingAPI.getSLTP(user.UserId);
      } else if (activeTab === 'active') {
        // Use same API as Portfolio for active orders
        response = await tradingAPI.getConsolidatedTrades(user.UserId);
      } else {
        // Get orders by status (Pending or Closed)
        response = await tradingAPI.getOrders(activeTab.charAt(0).toUpperCase() + activeTab.slice(1), user.UserId);
      }
      
      // Parse response if it's a string
      let data = typeof response === 'string' ? JSON.parse(response) : response;
      
      // For active orders, use Portfolio's exact processing logic
      if (activeTab === 'active' && data.length > 0) {
        let rateForFetch = hasReliableFxRate ? usdToInrRate : null;
        if (!hasReliableFxRate) {
          const fetchedRate = await fetchExchangeRate();
          if (fetchedRate && fetchedRate > 0) {
            rateForFetch = fetchedRate;
          }
        } else {
          fetchExchangeRate();
        }

        const effectiveRate = typeof rateForFetch === 'number' && rateForFetch > 0
          ? rateForFetch
          : (hasReliableFxRate ? usdToInrRate : null);
        const fxRateAvailable = effectiveRate !== null && effectiveRate > 0;

        let tokens = '';
        const fxSymbols = [];
        
        // Preserve existing WebSocket updates from current orders state
        const existingOrdersMap = new Map();
        ordersStateRef.current.forEach(order => {
          const cachedValues = {
            currentPrice: order.currentPrice,
            profitLoss: order.profitLoss,
            currentPriceUSD: order.currentPriceUSD,
            profitLossUSD: order.profitLossUSD,
            orderPriceUSD: order.orderPriceUSD
          };

          if (order.TokenNo) {
            existingOrdersMap.set(`token:${order.TokenNo.toString()}`, cachedValues);
          }

          const existingSymbol = order.scriptName || order.ScriptName?.split('_')?.[0];
          if (existingSymbol) {
            existingOrdersMap.set(`symbol:${existingSymbol}`, cachedValues);
          }
        });
        
        const orders = data.map(item => {
          // Check if this is an FX symbol (FOREX, CRYPTO, COMMODITY)
          const isFX = ['CRYPTO', 'FOREX', 'COMMODITY'].includes(item.SymbolType);
          
          if (!isFX) {
            tokens += item.TokenNo + ',';
          } else {
            // For FX symbols, store symbol name for FX WebSocket
            const scriptParts = item.ScriptName.split('_');
            const symbolName = scriptParts[0];
            // Calculate lot size: actualLot * (Lot || selectedlotsize)
            // For MCS (MCX), CDS (OPT), and OPT: actualLot should be used if available
            // If Lot is "0", 0, or missing, use selectedlotsize instead
            const actualLotSize = parseFloat(item.actualLot || item.Lotsize || item.selectedlotsize || 1);
            const lotValue = item.Lot === "0" || item.Lot === 0 || !item.Lot ? item.selectedlotsize : item.Lot;
            const numberOfLots = parseFloat(lotValue || item.selectedlotsize || 1);
            fxSymbols.push({
              symbolName,
              tokenNo: item.TokenNo,
              orderCategory: item.OrderCategory,
              orderPrice: parseFloat(item.OrderPrice || 0),
              lotSize: actualLotSize * numberOfLots
            });
          }
          
          const scriptParts = item.ScriptName.split('_');
          const scriptName = scriptParts[0];
          const exchange = scriptParts[1];
          
          // Check if this is a stop loss order
          const isStopLossOrder = item.isstoplossorder === 'true' || item.isstoplossorder === true;
          const orderCategoryDisplay = isStopLossOrder ? `Stop ${item.OrderCategory}` : item.OrderCategory;
          
          // Calculate initial P/L - CHECK CACHE FIRST to avoid wrong calculations on component switch
          let profitLoss = 0;
          let profitLossUSD = 0;
          let orderPriceUSD = 0;
          let currentPriceUSD = 0;
          let currentPrice = 0;
          const cmp = parseFloat(item.cmp || 0);
          const orderPrice = parseFloat(item.OrderPrice || 0);
          
          // Use actualLot (symbol lot size) if available, otherwise fallback to Lotsize or selectedlotsize
          const actualLotSize = parseFloat(item.actualLot || item.Lotsize || item.selectedlotsize || 1);
          const lotValue = item.Lot === "0" || item.Lot === 0 || !item.Lot ? item.selectedlotsize : item.Lot;
          const numberOfLots = parseFloat(lotValue || item.selectedlotsize || 1);
          const lotSize = actualLotSize * numberOfLots;
          
          // PRIORITY 1: Check existing WebSocket-updated values from current state (most recent)
          const tokenKey = item.TokenNo ? `token:${item.TokenNo.toString()}` : null;
          const symbolKey = scriptName ? `symbol:${scriptName}` : null;
          let existingUpdate = null;
          if (tokenKey && existingOrdersMap.has(tokenKey)) {
            existingUpdate = existingOrdersMap.get(tokenKey);
          } else if (symbolKey && existingOrdersMap.has(symbolKey)) {
            existingUpdate = existingOrdersMap.get(symbolKey);
          }
          const hasExistingUpdate = existingUpdate && typeof existingUpdate.currentPrice === 'number' && existingUpdate.currentPrice > 0;
          
          // PRIORITY 2: Check global cache for WebSocket data (persists across component switches)
          let useCachedData = false;
          if (!hasExistingUpdate) {
            if (!isFX) {
              // Check MCX/NSE cache
              const cachedData = webSocketService.getCachedMarketData(item.TokenNo);
              if (cachedData && cachedData.currentPrice > 0) {
                useCachedData = true;
                // Determine current price based on order category
                if (item.OrderCategory === "SELL") {
                  currentPrice = cachedData.ask > 0 ? cachedData.ask : cachedData.currentPrice;
                } else {
                  currentPrice = cachedData.bid > 0 ? cachedData.bid : cachedData.currentPrice;
                }
              }
            } else if (fxRateAvailable) {
              // Check FX cache
              const cachedFXData = webSocketService.getCachedFXMarketData(scriptName);
              if (cachedFXData && (cachedFXData.bestBidPriceUSD > 0 || cachedFXData.bestAskPriceUSD > 0)) {
                useCachedData = true;
                // Convert USD prices to INR
                const conversionRate = effectiveRate;
                const bestBidPrice = cachedFXData.bestBidPriceUSD * conversionRate;
                const bestAskPrice = cachedFXData.bestAskPriceUSD * conversionRate;
                
                if (item.OrderCategory === "SELL") {
                  currentPrice = bestAskPrice;
                  currentPriceUSD = cachedFXData.bestAskPriceUSD;
                } else {
                  currentPrice = bestBidPrice;
                  currentPriceUSD = cachedFXData.bestBidPriceUSD;
                }
              }
            }
          }
          
          let awaitingFxRate = false;
          const canConvertFxNow = !isFX || fxRateAvailable;
          
          // Use existing update if available (highest priority)
          if (hasExistingUpdate) {
            // Use existing currentPrice but recalculate profitLoss to ensure brokerage is deducted
            currentPrice = existingUpdate.currentPrice || 0;
            currentPriceUSD = existingUpdate.currentPriceUSD || 0;
            orderPriceUSD = existingUpdate.orderPriceUSD || orderPriceUSD;
            
            // Recalculate profitLoss from currentPrice to ensure brokerage is always deducted
            if (currentPrice > 0) {
              if (isFX && canConvertFxNow && effectiveRate) {
                // For FX: OrderPrice is in INR, currentPriceUSD is in USD
                // Convert OrderPrice to USD, calculate P/L in USD, then convert to INR
                const conversionRate = effectiveRate;
                const orderPriceUSD = orderPrice / conversionRate;
                
                if (item.OrderCategory === "SELL") {
                  profitLossUSD = (orderPriceUSD - currentPriceUSD) * lotSize;
                } else {
                  profitLossUSD = (currentPriceUSD - orderPriceUSD) * lotSize;
                }
                
                // Convert P/L from USD to INR
                profitLoss = profitLossUSD * conversionRate;
              } else {
                // For non-FX orders
                if (item.OrderCategory === "SELL") {
                  profitLoss = (orderPrice - currentPrice) * lotSize;
                } else {
                  profitLoss = (currentPrice - orderPrice) * lotSize;
                }
              }
              // Always deduct brokerage
              const brokerage = parseFloat(item.Brokerage || 0);
              profitLoss = profitLoss - brokerage;
            } else {
              profitLoss = existingUpdate.profitLoss || 0;
            }
            
            profitLossUSD = existingUpdate.profitLossUSD || 0;
            if (isFX && !fxRateAvailable) {
              awaitingFxRate = true;
            }
          } else if (isFX && !fxRateAvailable) {
            awaitingFxRate = true;
            if (existingUpdate) {
              profitLoss = existingUpdate.profitLoss || 0;
              profitLossUSD = existingUpdate.profitLossUSD || 0;
              currentPriceUSD = existingUpdate.currentPriceUSD || 0;
              currentPrice = existingUpdate.currentPrice || orderPrice;
              orderPriceUSD = existingUpdate.orderPriceUSD || 0;
            } else {
              currentPrice = orderPrice;
            }
          } else if (useCachedData || (!isFX && cmp > 0)) {
            // If no cached data, use cmp from API (but only if > 0)
            if (!useCachedData && !isFX && cmp > 0) {
              currentPrice = cmp;
            }
            
            // Only calculate P/L if we have a valid current price
            if (currentPrice > 0) {
              // For FX orders: OrderPrice from API is in INR, WebSocket prices are in USD
              // Convert OrderPrice to USD, calculate P/L in USD, then convert to INR
              if (isFX && canConvertFxNow && effectiveRate) {
                const conversionRate = effectiveRate;
                // Convert OrderPrice from INR to USD
                orderPriceUSD = orderPrice / conversionRate;
                
                // Get currentPriceUSD from cached data or calculate from currentPrice
                if (currentPriceUSD === 0) {
                  currentPriceUSD = currentPrice / conversionRate;
                }
                
                // Calculate P/L in USD first
                if (item.OrderCategory === "SELL") {
                  profitLossUSD = (orderPriceUSD - currentPriceUSD) * lotSize;
                } else {
                  profitLossUSD = (currentPriceUSD - orderPriceUSD) * lotSize;
                }
                
                // Convert P/L from USD to INR
                profitLoss = profitLossUSD * conversionRate;
              } else {
                // For non-FX orders, calculate P/L in INR
                if (item.OrderCategory === "SELL") {
                  profitLoss = (orderPrice - currentPrice) * lotSize;
                } else {
                  profitLoss = (currentPrice - orderPrice) * lotSize;
                }
              }
              
              // Subtract Brokerage from profitLoss (Brokerage is already in rupees)
              const brokerage = parseFloat(item.Brokerage || 0);
              profitLoss = profitLoss - brokerage;
            }
          }
          
          return {
            ...item,
            scriptName,
            exchange,
            OrderStatus: item.OrderStatus || 'Active', // Ensure OrderStatus is set (default to Active for consolidated trades)
            profitLoss: parseFloat(profitLoss.toFixed(2)),
            profitLossUSD: isFX ? parseFloat(profitLossUSD.toFixed(2)) : 0,
            orderPriceUSD: isFX ? parseFloat((orderPriceUSD || 0).toFixed(5)) : 0,
            currentPriceUSD: isFX ? parseFloat((currentPriceUSD || 0).toFixed(5)) : 0,
            currentPrice: currentPrice > 0 ? currentPrice : (hasExistingUpdate ? existingUpdate.currentPrice : item.cmp), // Use calculated currentPrice or fallback
            isStopLossOrder,
            orderCategoryDisplay,
            stopLossPrice: item.SL || item.StopLossPrice || '',
            takeProfitPrice: item.TP || item.TakeProfitPrice || '',
            SL: item.SL || '',
            TP: item.TP || '',
            isFX,
            symbolType: item.SymbolType,
            actualLot: item.actualLot, // Preserve actualLot for WebSocket updates
            Lotsize: item.Lotsize, // Preserve Lotsize for WebSocket updates
            calculatedLotSize: lotSize, // Store calculated lot size for reference
            awaitingFxRate,
            Brokerage: item.Brokerage // Preserve Brokerage for WebSocket updates
          };
        });
        
        tokensRef.current = tokens.slice(0, -1);
        fxSymbolsRef.current = fxSymbols;
        ordersStateRef.current = orders; // Update ref
        setOrders(orders);
        
        // Immediately subscribe to tokens if WebSocket is ready (don't wait for hook)
        if (activeTab === 'active' && tokensRef.current) {
          // Force WebSocket subscription immediately
          setTimeout(() => {
            if (tokensRef.current) {
              webSocketService.subscribeToTokens(tokensRef.current);
            }
          }, 100); // Small delay to ensure WebSocket is ready
        }
      } else {
        const enhancedData = Array.isArray(data) ? data.map(item => {
          const symbolType = item.SymbolType || item.symbolType || '';
          const isFX = ['CRYPTO', 'FOREX', 'COMMODITY'].includes(symbolType);
          let orderPriceUSD = typeof item.orderPriceUSD === 'number' ? item.orderPriceUSD : parseFloat(item.orderPriceUSD || 0);
          if (isFX && (!orderPriceUSD || orderPriceUSD === 0)) {
            const conversionRate = usdToInrRate || 1;
            orderPriceUSD = conversionRate > 0 ? parseFloat(item.OrderPrice || 0) / conversionRate : 0;
          }
          return {
            ...item,
            isFX,
            orderPriceUSD: isFX ? parseFloat((orderPriceUSD || 0).toFixed(5)) : orderPriceUSD,
            SL: item.SL || '',
            TP: item.TP || ''
          };
        }) : data;

        ordersStateRef.current = enhancedData; // Update ref
        setOrders(enhancedData);
      }
      
      // Ensure WebSocket subscriptions are active after orders load
      if (activeTab === 'active') {
        // Subscribe to MCX tokens immediately
        if (tokensRef.current) {
          setTimeout(() => {
            webSocketService.subscribeToTokens(tokensRef.current);
          }, 50);
        }
        
        // FX WebSocket is handled by useWebSocket hook automatically
      }
    } catch (error) {
      console.error('Error fetching orders:', error);
      toast.error('Failed to fetch orders');
      setOrders([]);
    } finally {
      if (showLoader) {
        setLoading(false);
      }
    }
  };

  const fetchOrders = async () => {
    // This is called on initial load - fetch active orders by default
    setActiveTab('active');
  };

  const getStatusIcon = (status) => {
    if (!status) {
      return <CheckCircle className="w-4 h-4 text-app-green" />; // Default to active icon
    }
    switch (status.toLowerCase()) {
      case 'pending':
        return <Clock className="w-4 h-4 text-yellow-400" />;
      case 'active':
        return <CheckCircle className="w-4 h-4 text-app-green" />;
      case 'closed':
        return <XCircle className="w-4 h-4 text-app-text-secondary" />;
      default:
        return <FileText className="w-4 h-4 text-app-blue" />;
    }
  };

  const getActionIcon = (action) => {
    if (!action) {
      return <TrendingUp className="w-4 h-4 text-app-green" />; // Default to buy icon
    }
    return action.toLowerCase() === 'buy' ? 
      <TrendingUp className="w-4 h-4 text-app-green" /> : 
      <TrendingDown className="w-4 h-4 text-app-red" />;
  };

  const handleTabClick = (tabId) => {
    setActiveTab(tabId);
  };

  const handleNavClick = (navId) => {
    switch(navId) {
      case 'home':
        navigate('/dashboard');
        break;
      case 'orders':
        // Already on orders page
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

  // Calculate total P/L from all orders
  const totalPL = orders.reduce((sum, order) => {
    const pl = parseFloat(order.profitLoss || order.P_L || 0);
    return sum + (isNaN(pl) ? 0 : pl);
  }, 0);

  return (
    <div className="h-screen bg-app-bg flex flex-col">
      {/* Fixed Header */}
      <div className="flex-shrink-0 bg-app-surface border-b border-app-border">
        <div className="px-4 py-3 sm:py-3 flex justify-between items-center">
          <h1 className="text-lg sm:text-lg font-bold text-app-text-primary">Orders</h1>
          {orders.length > 0 && (
            <span className={`text-sm font-medium ${totalPL >= 0 ? 'text-app-green' : 'text-app-red'}`}>
              {totalPL >= 0 ? '+' : ''}₹{totalPL.toFixed(2)}
            </span>
          )}
        </div>
      </div>

      {/* Fixed Tabs */}
      <div className="flex-shrink-0 flex bg-app-surface border-b border-app-border">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex-1 py-3 px-3 text-sm sm:text-sm font-semibold transition-colors ${
              activeTab === tab.id
                ? 'text-app-text-primary bg-app-bg border-b-2 border-app-blue'
                : 'text-app-text-secondary hover:text-app-text-primary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Scrollable Orders List */}
      <div className="flex-1 overflow-y-auto px-2 py-4 pb-24">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 px-4">
            <div className="relative w-12 h-12 mb-4">
              <div className="absolute inset-0 border-3 border-app-border rounded-full"></div>
              <div className="absolute inset-0 border-3 border-app-blue border-t-transparent rounded-full animate-spin"></div>
            </div>
            <p className="text-app-text-primary text-sm font-medium">Loading orders...</p>
          </div>
        ) : orders.length > 0 ? (
          <div className="space-y-4">
            {[...orders]
              .sort((a, b) => {
                if (activeTab !== 'active') return 0;
                const tsA = new Date(`${a.OrderDate || ''}T${a.OrderTime || '00:00:00'}`).getTime();
                const tsB = new Date(`${b.OrderDate || ''}T${b.OrderTime || '00:00:00'}`).getTime();
                return tsB - tsA; // Recent first
              })
              .map((order, index) => {
              // Handle SL/TP orders differently
              if (activeTab === 'sltp') {
                const scriptParts = order.ScriptName?.split('_') || [order.ScriptName, ''];
                const scriptName = scriptParts[0] || '';
                const fxSymbolTypes = ['CRYPTO', 'FOREX', 'COMMODITY'];
                const symbolType = order.SymbolType || order.symbolType || '';
                // Check SymbolType first, then isFX flag, then check if ScriptName looks like FOREX (6 uppercase letters)
                const isFxOrder = order.isFX || fxSymbolTypes.includes(symbolType) || 
                  (scriptName && scriptName.length === 6 && /^[A-Z]{6}$/.test(scriptName));
                const slDisplay = isFxOrder ? order.SL : `₹${order.SL}`;
                const tpDisplay = isFxOrder ? order.TP : `₹${order.TP}`;
                return (
                  <div key={index} className="bg-app-surface rounded-xl p-4 sm:p-4 border border-app-border shadow-app-card">
                    <div className="flex justify-between items-start mb-3 gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <div className="flex-1 min-w-0">
                          <h3 className="font-semibold text-app-text-primary text-base sm:text-base truncate">{scriptParts[0]}</h3>
                          <p className="text-sm sm:text-sm text-app-text-secondary truncate">{scriptParts[1]}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="text-sm sm:text-sm font-medium px-3 py-1.5 rounded-full bg-app-green/20 text-app-green whitespace-nowrap">
                          {order.OrderCategory}
                        </span>
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-2 gap-4 sm:gap-4 text-sm sm:text-sm">
                      <div>
                        <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Stop Loss</p>
                        <p className="font-semibold text-app-red text-base">{slDisplay}</p>
                      </div>
                      <div>
                        <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Take Profit</p>
                        <p className="font-semibold text-app-green text-base">{tpDisplay}</p>
                      </div>
                    </div>
                    
                    <div className="mt-3 pt-3 border-t border-app-border">
                      <div className="flex justify-between items-center text-sm sm:text-sm gap-2">
                        <span className="text-app-text-secondary truncate">{order.DateTime}</span>
                        <span className="text-app-green px-3 py-1.5 rounded bg-app-green/20 whitespace-nowrap flex-shrink-0 font-medium">
                          {order.Status}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              }
              
              // Regular orders display
              const scriptParts = order.ScriptName?.split('_') || [order.ScriptName, ''];
              const fxSymbolTypes = ['CRYPTO', 'FOREX', 'COMMODITY'];
              const isFxOrder = order.isFX ?? fxSymbolTypes.includes(order.SymbolType);
              const useOrderPriceUSD = fxSymbolTypes.includes(order.SymbolType); // Only FOREX, CRYPTO, COMMODITY
              const orderPriceDisplay = (() => {
                if (activeTab === 'closed' && isFxOrder) {
                  // Use OrderPriceUSD from API when available (FOREX/CRYPTO/COMMODITY only); else fallback
                  const fxPrice = useOrderPriceUSD && (order.OrderPriceUSD != null && order.OrderPriceUSD !== '')
                    ? parseFloat(order.OrderPriceUSD)
                    : (typeof order.orderPriceUSD === 'number' && order.orderPriceUSD !== 0
                      ? order.orderPriceUSD
                      : (usdToInrRate > 0 ? parseFloat(order.OrderPrice || 0) / usdToInrRate : 0));
                  return `$${(fxPrice || 0).toFixed(5)}`;
                }
                if (isFxOrder) {
                  // Use OrderPriceUSD from API when available for entry (FOREX/CRYPTO/COMMODITY only)
                  const entryVal = useOrderPriceUSD && (order.OrderPriceUSD != null && order.OrderPriceUSD !== '')
                    ? parseFloat(order.OrderPriceUSD)
                    : order.orderPriceUSD;
                  return entryVal ? parseFloat(entryVal).toFixed(5) : '0.00000';
                }
                return `₹${order.OrderPrice ? parseFloat(order.OrderPrice).toFixed(2) : '0.00'}`;
              })();
              const currentPriceDisplay = (() => {
                if (activeTab === 'active' && order.awaitingFxRate && isFxOrder) {
                  return 'Updating...';
                }
                if (isFxOrder) {
                  return order.currentPriceUSD ? parseFloat(order.currentPriceUSD).toFixed(5) : '0.00000';
                }
                return `₹${order.currentPrice ? parseFloat(order.currentPrice).toFixed(2) : '0.00'}`;
              })();
              const profitLossDisplay = (() => {
                if (activeTab === 'active' && order.awaitingFxRate && isFxOrder) {
                  return 'Updating...';
                }
                return `${order.profitLoss >= 0 ? '+' : ''}₹${order.profitLoss?.toFixed(2) || '0.00'}`;
              })();
              const closedPLValue = parseFloat(order?.P_L ?? order?.profitLoss ?? 0);
              const closedPLDisplay = Number.isNaN(closedPLValue) ? '0.00' : closedPLValue.toFixed(2);
              const broughtByDisplay = (() => {
                if (activeTab !== 'closed') return '-';

                // For closed orders, show the raw BroughtBy value as the Sell Price
                if (!order.BroughtBy) return '-';

                const broughtBy = parseFloat(order.BroughtBy || 0);
                if (Number.isNaN(broughtBy) || broughtBy === 0) return '-';

                if (isFxOrder) {
                  return `$${broughtBy.toFixed(5)}`;
                }

                return `₹${broughtBy.toFixed(2)}`;
              })();
              // Calculate percentage change for active orders
              const calculatePercentageChange = () => {
                if (activeTab !== 'active' || !order.currentPrice || !order.OrderPrice) return null;
                // Use OrderPriceUSD from API when available (FOREX/CRYPTO/COMMODITY only)
                const entryPrice = isFxOrder
                  ? (useOrderPriceUSD && (order.OrderPriceUSD != null && order.OrderPriceUSD !== '') ? parseFloat(order.OrderPriceUSD) : (order.orderPriceUSD || 0))
                  : parseFloat(order.OrderPrice || 0);
                const currentPrice = isFxOrder && order.currentPriceUSD ? order.currentPriceUSD : parseFloat(order.currentPrice || 0);
                if (entryPrice <= 0 || currentPrice <= 0) return null;
                const percentage = ((currentPrice - entryPrice) / entryPrice) * 100;
                return percentage;
              };
              const percentageChange = calculatePercentageChange();
              // Prefer selectedlotsize for display (especially for FX fractional lots),
              // fall back to Lot if selectedlotsize is missing or zero.
              const selectedLot = parseFloat(order.selectedlotsize || 0);
              const rawLot = parseFloat(order.Lot || 0);
              const lotSizeDisplay = (selectedLot > 0 ? selectedLot : rawLot) || 0;
              
              return (
                <div key={index} className="bg-app-surface rounded-lg p-3 border border-dashed border-app-border">
                  {/* Header Section */}
                  <div className="flex justify-between items-center mb-2 pb-2 border-b border-dashed border-app-border">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="text-app-text-primary text-sm truncate">{scriptParts[0]}</h3>
                      {activeTab === 'closed' && (
                        <span
                          className={`text-xs font-semibold whitespace-nowrap ${
                            closedPLValue >= 0 ? 'text-app-green' : 'text-app-red'
                          }`}
                        >
                          {closedPLValue >= 0 ? '▲' : '▼'}₹{Math.abs(closedPLValue).toFixed(2)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <span className={`text-xs px-2 py-0.5 rounded whitespace-nowrap ${
                        (order.OrderCategory || '').toUpperCase() === 'BUY' 
                          ? 'bg-app-green/20 text-app-green' 
                          : 'bg-app-red/20 text-app-red'
                      }`}>
                        {order.OrderCategory || 'SELL'}
                      </span>
                    </div>
                  </div>
                  
                  {activeTab === 'active' ? (
                    <>
                      {/* P/L Hero Section */}
                      <div className="flex justify-between items-center mb-2 pb-2 border-b border-dashed border-app-border">
                        <div>
                          <p className={`text-sm ${order.awaitingFxRate && isFxOrder ? 'text-app-text-secondary' : (order.profitLoss || 0) >= 0 ? 'text-pink-400' : 'text-app-red'}`}>
                            {order.awaitingFxRate && isFxOrder
                              ? 'Updating...'
                              : profitLossDisplay
                            }
                          </p>
                        </div>
                        {percentageChange !== null && !order.awaitingFxRate && (
                          <div>
                            <p className={`text-sm ${percentageChange >= 0 ? 'text-pink-400' : 'text-app-red'}`}>
                              {percentageChange >= 0 ? '▲' : '▼'}{Math.abs(percentageChange).toFixed(2)}%
                            </p>
                          </div>
                        )}
                      </div>
                      
                      {/* Price Flow Section */}
                      <div className="mb-2 pb-2 border-b border-dashed border-app-border">
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-app-text-secondary text-xs">Entry</span>
                            <span className="text-pink-400 text-xs">{orderPriceDisplay}</span>
                            <span className="text-app-text-secondary text-xs">→</span>
                            <span className="text-pink-400 text-xs">{currentPriceDisplay}</span>
                            <span className="text-app-text-secondary text-xs">Cur</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-app-text-secondary text-xs">Brk:</span>
                            <span className="text-app-text-primary text-xs">
                              {/* ₹{order.Brokerage ? parseFloat(order.Brokerage).toFixed(2) : '0.00'} */}
                              ₹0
                            </span>
                          </div>
                        </div>
                        <div className="flex justify-between items-center">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <span className="text-app-text-secondary text-xs">Lot</span>
                              <span className="text-app-text-primary text-xs">{lotSizeDisplay}</span>
                            </div>
                            {order.SL && order.SL !== '' && (
                              <div className="flex items-center gap-1.5">
                                <span className="text-app-text-secondary text-xs">SL</span>
                                <span className="text-app-red text-xs font-semibold">{order.SL}</span>
                              </div>
                            )}
                            {order.TP && order.TP !== '' && (
                              <div className="flex items-center gap-1.5">
                                <span className="text-app-text-secondary text-xs">TP</span>
                                <span className="text-app-green text-xs font-semibold">{order.TP}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-app-text-secondary text-xs">Margin</span>
                            <span className="text-app-green text-xs">
                              ₹{order.MarginUsed ? parseFloat(order.MarginUsed).toFixed(2) : '0.00'}
                            </span>
                          </div>
                        </div>
                      </div>
                      
                      {/* Meta Section */}
                      <div className="flex justify-between items-center">
                        <span className="text-app-red text-xs">Order ID #{order.Id}</span>
                        <span className="text-app-red text-xs">
                          {(() => {
                            let timeDisplay = '';
                            if (order.OrderTime) {
                              if (typeof order.OrderTime === 'string') {
                                timeDisplay = order.OrderTime.split(':').slice(0, 2).join(':');
                              } else {
                                timeDisplay = String(order.OrderTime);
                              }
                            }
                            const dateDisplay = order.OrderDate ? new Date(order.OrderDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
                            return timeDisplay ? `${timeDisplay} • ${dateDisplay}` : dateDisplay;
                          })()}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Closed Orders - Keep existing layout */}
                      <div className="grid grid-cols-2 gap-4 sm:gap-4 text-sm sm:text-sm">
                        <div>
                          <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Lot Size</p>
                          <p className="font-semibold text-app-text-primary text-base">{lotSizeDisplay}</p>
                        </div>
                        <div>
                          <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Margin Used</p>
                          <p className="font-semibold text-app-text-primary trading-price text-base">
                            ₹{order.MarginUsed ? parseFloat(order.MarginUsed).toFixed(2) : '0.00'}
                          </p>
                        </div>
                        <div>
                          <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Open Price</p>
                          <p className="font-semibold text-app-text-primary trading-price text-base">{orderPriceDisplay}</p>
                        </div>
                        
                        <div>
                          <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Close Price</p>
                          <p className="font-semibold text-app-text-primary trading-price text-base">{broughtByDisplay}</p>
                        </div>
                        {/* SL/TP Information for Closed Orders */}
                        {((order.SL && order.SL !== '') || (order.TP && order.TP !== '')) && (
                          <>
                            {order.SL && order.SL !== '' && (
                              <div>
                                <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Stop Loss</p>
                                <p className="font-semibold text-app-red text-base">{order.SL}</p>
                              </div>
                            )}
                            {order.TP && order.TP !== '' && (
                              <div>
                                <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Take Profit</p>
                                <p className="font-semibold text-app-green text-base">{order.TP}</p>
                              </div>
                            )}
                          </>
                        )}
                        <div>
                          <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Brk:</p>
                          <p className="font-semibold text-app-text-primary text-base">
                            {/* ₹{order.Brokerage ? parseFloat(order.Brokerage).toFixed(2) : '0.00'} */}
                            ₹0
                          </p>
                        </div>
                        <div>
                          <p className="text-app-text-secondary text-xs sm:text-xs mb-1">Closed By:</p>
                          <p className="font-semibold text-app-text-primary text-base">
                            {(() => {
                              const status = order.Status || order.OrderStatus || '';
                              const sl = order.SL || '';
                              const tp = order.TP || '';
                              const broughtBy = parseFloat(order.BroughtBy || 0);
                              const orderPrice = parseFloat(order.OrderPrice || 0);
                              
                              // If status is Pending, show "Manual Closed"
                              if (status === 'Pending' || status === 'pending') {
                                return 'Manual Closed';
                              }
                              
                              // Get numeric values for SL and TP
                              let slValue = 0;
                              let tpValue = 0;
                              
                              if (sl && sl !== '') {
                                slValue = parseFloat(sl);
                              }
                              if (tp && tp !== '') {
                                tpValue = parseFloat(tp);
                              }
                              
                              // Check if Status is "Triggered"
                              if (status === 'Triggered' || status === 'triggered') {
                                // For FX orders, compare in USD if needed
                                if (isFxOrder && broughtBy >= 0.1 && broughtBy <= 10) {
                                  // BroughtBy is already in USD
                                  if (slValue > 0 && Math.abs(broughtBy - slValue) < 0.0001) {
                                    return 'SL triggered';
                                  }
                                  if (tpValue > 0 && Math.abs(broughtBy - tpValue) < 0.0001) {
                                    return 'TP triggered';
                                  }
                                } else {
                                  // For non-FX or INR values, compare directly
                                  if (slValue > 0 && Math.abs(broughtBy - slValue) < 0.01) {
                                    return 'SL triggered';
                                  }
                                  if (tpValue > 0 && Math.abs(broughtBy - tpValue) < 0.01) {
                                    return 'TP triggered';
                                  }
                                }
                              }
                              
                              // If both SL and TP are empty, show "Manual Closed"
                              if ((!sl || sl === '') && (!tp || tp === '')) {
                                return 'Manual Closed';
                              }
                              
                              return '-';
                            })()}
                          </p>
                        </div>
                      </div>
                      
                      <div className="mt-3 pt-3 border-t border-app-border">
                        <div className="flex justify-between items-center text-sm">
                          <span className="text-app-text-secondary">
                            {order.OrderDate} at {order.OrderTime}
                          </span>
                          <span className="text-app-text-tertiary">Order ID: {order.Id}</span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-12">
            <FileText className="w-12 h-12 text-app-text-tertiary mx-auto mb-4" />
            <p className="text-app-text-secondary">No orders found</p>
          </div>
        )}
      </div>

      {/* Bottom Navigation Bar - Glassmorphism */}
      <div className="fixed bottom-0 left-0 right-0 z-50" style={{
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
              onClick={() => handleNavClick(item.id)}
                className={`flex flex-col items-center py-2 px-3 sm:py-2 sm:px-4 rounded-xl transition-all duration-200 ${
                  item.id === 'orders' ? 'bg-app-blue/10' : ''
                }`}
                style={{
                  transform: item.id === 'orders' ? 'translateY(-2px)' : 'translateY(0)',
                }}
            >
              <item.icon 
                  className={`w-6 h-6 sm:w-7 sm:h-7 mb-1 sm:mb-1 transition-colors ${
                    item.id === 'orders' ? 'text-app-blue' : 'text-app-text-tertiary'
                }`} 
              />
                <span className={`text-xs sm:text-xs font-medium transition-colors ${
                  item.id === 'orders' ? 'text-app-blue' : 'text-app-text-tertiary'
              }`}>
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

export default Orders;
