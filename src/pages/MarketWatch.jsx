import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Search, Plus, TrendingUp, ArrowLeft, X, Check, TrendingDown } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { tradingAPI } from '../services/api';
import { useAuth } from '../hooks/useAuth.jsx';
import { useWebSocket } from '../hooks/useWebSocket';

const MarketWatch = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  
  // Build tabs dynamically based on localStorage values
  // Define this function BEFORE useState hooks that use it
  const buildTabs = () => {
    const tabs = [];
    
    // Check localStorage for trading permissions
    const isMCXTrade = localStorage.getItem('IsMCXTrade') === 'true';
    const isNSETrade = localStorage.getItem('IsNSETrade') === 'true';
    const isCDSTrade = localStorage.getItem('IsCDSTrade') === 'true';
    const tradeInCrypto = localStorage.getItem('Trade_in_crypto') === 'true';
    const tradeInForex = localStorage.getItem('Trade_in_forex') === 'true';
    const tradeInCommodity = localStorage.getItem('Trade_in_commodity') === 'true';
    
    // Add MCX tab if enabled
    if (isMCXTrade) {
      tabs.push({ id: 'MCX', label: 'MCX Futures' });
    }
    
    // Add NSE tab if enabled
    if (isNSETrade) {
      tabs.push({ id: 'NSE', label: 'NSE Futures' });
    }
    
    // Add OPT (CDS) tab if enabled
    if (isCDSTrade) {
      tabs.push({ id: 'OPT', label: 'OPTION' });
    }
    
    // Add Crypto tab if enabled
    if (tradeInCrypto) {
      tabs.push({ id: 'CRYPTO', label: 'Crypto' });
    }
    
    // Add Forex tab if enabled
    if (tradeInForex) {
      tabs.push({ id: 'FOREX', label: 'Forex' });
    }
    
    // Add Commodity tab if enabled
    if (tradeInCommodity) {
      tabs.push({ id: 'COMMODITY', label: 'Commodity' });
    }
    
    return tabs;
  };
  
  // Initialize activeTab based on available tabs
  const [activeTab, setActiveTab] = useState(() => {
    const tabs = buildTabs();
    return tabs.length > 0 ? tabs[0].id : 'MCX';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [marketData, setMarketData] = useState({});
  const [loading, setLoading] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [allSuggestions, setAllSuggestions] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [modalLoading, setModalLoading] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(Date.now());
  const [selectedTokens, setSelectedTokens] = useState(new Set());
  const [usdToInrRate, setUsdToInrRate] = useState(88.65); // Default fallback rate
  
  const mountedRef = useRef(true);
  const updateCountRef = useRef(0);
  const searchTimeoutRef = useRef(null);
  const exchangeRateIntervalRef = useRef(null);
  const optionsPollIntervalRef = useRef(null); // Polling for Options tab (WebSocket doesn't support NSE Options)
  const scrollContainerRef = useRef(null);
  const tabsContainerRef = useRef(null);
  const tabRefs = useRef({});
  
  const [tabs, setTabs] = useState(() => buildTabs());
  
  // Function to update tabs based on current localStorage values
  const updateTabs = useCallback(() => {
    const newTabs = buildTabs();
    setTabs(newTabs);
    
    // If current activeTab is not in the new tabs, switch to first available tab
    if (newTabs.length > 0 && !newTabs.find(tab => tab.id === activeTab)) {
      setActiveTab(newTabs[0].id);
    }
  }, [activeTab]);
  
  // Update tabs when user object changes (happens after refresh)
  useEffect(() => {
    updateTabs();
  }, [user, updateTabs]);
  
  // Listen for custom event when user data is refreshed
  useEffect(() => {
    const handleUserDataRefreshed = () => {
      // Rebuild tabs when user data is refreshed
      updateTabs();
    };
    
    window.addEventListener('userDataRefreshed', handleUserDataRefreshed);
    
    // Also check periodically (every 10 seconds) to catch localStorage changes
    const intervalId = setInterval(() => {
      const newTabs = buildTabs();
      const currentTabsString = JSON.stringify(tabs.map(t => t.id).sort());
      const newTabsString = JSON.stringify(newTabs.map(t => t.id).sort());
      
      if (currentTabsString !== newTabsString) {
        updateTabs();
      }
    }, 10000); // Reduced from 2000ms to 10000ms (10 seconds)
    
    return () => {
      window.removeEventListener('userDataRefreshed', handleUserDataRefreshed);
      clearInterval(intervalId);
    };
  }, [tabs, updateTabs]);
  
  // Fetch USD to INR exchange rate
  const fetchExchangeRate = useCallback(async () => {
    try {
      const response = await fetch('https://api.exchangerate-api.com/v4/latest/USD');
      const data = await response.json();
      if (data.rates && data.rates.INR) {
        setUsdToInrRate(data.rates.INR);
        console.log('USD to INR rate updated:', data.rates.INR);
      }
    } catch (error) {
      console.error('Error fetching exchange rate:', error);
      // Keep using the previous rate or default
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    
    // Fetch exchange rate on mount and set up periodic updates (every 5 minutes)
    fetchExchangeRate();
    exchangeRateIntervalRef.current = setInterval(() => {
      if (mountedRef.current) {
        fetchExchangeRate();
      }
    }, 5 * 60 * 1000); // Update every 5 minutes
    
    return () => {
      mountedRef.current = false;
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
      if (exchangeRateIntervalRef.current) {
        clearInterval(exchangeRateIntervalRef.current);
      }
      if (optionsPollIntervalRef.current) {
        clearInterval(optionsPollIntervalRef.current);
      }
      // WebSocket cleanup is handled by the shared service
    };
  }, [fetchExchangeRate]);

  // Update market data with live prices for MCX/NSE (original format)
  const updateMarketData = useCallback((result) => {
    if (!result || !result.instrument_token) {
      return;
    }

    const tokenToFind = result.instrument_token.toString();
    
    setMarketData(prev => {
      const newData = { ...prev };
      let updated = false;
      
      // Handle zero values like the original code
      const bid = result.bid === "0" || result.bid === 0 ? result.last_price : result.bid;
      const ask = result.ask === "0" || result.ask === 0 ? result.last_price : result.ask;
      const newBuy = parseFloat(ask) || 0;
      const newSell = parseFloat(bid) || 0;
      const newLtp = parseFloat(result.last_price) || 0;
      
      // Search through all tabs to find matching token
      Object.keys(newData).forEach(tabKey => {
        if (newData[tabKey] && Array.isArray(newData[tabKey])) {
          newData[tabKey] = newData[tabKey].map(token => {
            // Match by SymbolToken (convert both to string for comparison)
            if (token.SymbolToken?.toString() === tokenToFind) {
              // Only update if values actually changed
              if (token.buy !== newBuy || token.sell !== newSell || token.ltp !== newLtp) {
                updated = true;
                updateCountRef.current++;
                
                return {
                  ...token,
                  buy: newBuy,
                  sell: newSell,
                  ltp: newLtp,
                  chg: parseFloat(result.change) || 0,
                  high: parseFloat(result.high_) || 0,
                  low: parseFloat(result.low_) || 0,
                  open: parseFloat(result.open_) || token.open || 0,
                  close: parseFloat(result.close_) || token.close || 0, // Preserve close price
                  oi: result.oi || 0,
                  volume: result.volume || 0,
                  prevBuy: token.buy || newBuy,
                  prevSell: token.sell || newSell,
                  prevLtp: token.ltp || newLtp,
                  lastUpdate: Date.now()
                };
              }
            }
            return token;
          });
        }
      });
      
      if (updated) {
        setLastUpdate(Date.now());
        return newData;
      }
      
      return prev; // Prevent unnecessary re-render
    });
  }, []);

  // Update market data for FX WebSocket (Crypto/Forex/Commodity tick format)
  const updateFXMarketData = useCallback((tickData) => {
    if (!tickData || !tickData.type || tickData.type !== 'tick' || !tickData.data) {
      return;
    }

    const { Symbol, BestBid, BestAsk, Bids, Asks } = tickData.data;
    
    if (!Symbol) return;
    
    // Debug: Log first few FX tick symbols to verify WebSocket is receiving data
    if (updateCountRef.current < 5) {
      console.log('FX WebSocket tick received:', Symbol, 'BestBid:', BestBid?.Price, 'BestAsk:', BestAsk?.Price);
    }

    // Get USD prices from tick data
    const bestBidPriceUSD = BestBid?.Price || 0;
    const bestAskPriceUSD = BestAsk?.Price || 0;
    
    // Convert USD prices to INR using real-time exchange rate
    const bestBidPrice = bestBidPriceUSD * usdToInrRate;
    const bestAskPrice = bestAskPriceUSD * usdToInrRate;
    
    // Calculate High (max ask price) and Low (min bid price) in USD, then convert to INR
    const highUSD = Asks && Asks.length > 0 
      ? Math.max(...Asks.map(ask => ask.Price || 0))
      : bestAskPriceUSD;
    
    const lowUSD = Bids && Bids.length > 0
      ? Math.min(...Bids.map(bid => bid.Price || 0))
      : bestBidPriceUSD;

    // Convert High and Low to INR
    const high = highUSD * usdToInrRate;
    const low = lowUSD * usdToInrRate;

    // Calculate total volumes (volumes don't need conversion)
    const totalBidVolume = Bids ? Bids.reduce((sum, bid) => sum + (bid.Volume || 0), 0) : 0;
    const totalAskVolume = Asks ? Asks.reduce((sum, ask) => sum + (ask.Volume || 0), 0) : 0;

    // Calculate LTP (Last Traded Price) in INR - midpoint of best bid/ask
    const ltp = bestBidPrice && bestAskPrice ? (bestBidPrice + bestAskPrice) / 2 : (bestBidPrice || bestAskPrice || 0);
    
    setMarketData(prev => {
      const newData = { ...prev };
      let updated = false;
      let matchFound = false;
      
      // Search through current tab's tokens to find matching symbol
      if (newData[activeTab] && Array.isArray(newData[activeTab])) {
        // Debug: Log available symbols once
        if (updateCountRef.current < 3) {
          const availableSymbols = newData[activeTab].map(t => t.SymbolName?.split('_')[0] || t.SymbolName);
          console.log(`FX Tab: ${activeTab}, Looking for: "${Symbol}", Available symbols:`, availableSymbols.slice(0, 5));
        }
        
        newData[activeTab] = newData[activeTab].map(token => {
          // Match by SymbolName (the Symbol from tick data should match SymbolName)
          const symbolName = token.SymbolName?.split('_')[0] || token.SymbolName;
          // Also try matching without any suffix and case-insensitive
          const symbolNameClean = symbolName?.toUpperCase().replace(/[^A-Z0-9]/g, '');
          const tickSymbolClean = Symbol?.toUpperCase().replace(/[^A-Z0-9]/g, '');
          
          if (symbolName === Symbol || token.SymbolName === Symbol || symbolNameClean === tickSymbolClean) {
            matchFound = true;
            // Calculate LTP in USD (midpoint of best bid/ask)
            const ltpUSD = bestBidPriceUSD && bestAskPriceUSD ? (bestBidPriceUSD + bestAskPriceUSD) / 2 : (bestBidPriceUSD || bestAskPriceUSD || 0);
            
            // Calculate change (difference from previous LTP in INR and USD)
            // Use the stored previous LTP, not the current one
            const prevLtp = token.ltp || 0;
            const prevLtpUSD = token.ltpUSD || 0;
            const change = prevLtp > 0 ? ltp - prevLtp : 0;
            const changeUSD = prevLtpUSD > 0 ? ltpUSD - prevLtpUSD : 0;
            
            // Only update if values actually changed
            if (token.buy !== bestAskPrice || token.sell !== bestBidPrice || token.ltp !== ltp ||
                token.buyUSD !== bestAskPriceUSD || token.sellUSD !== bestBidPriceUSD) {
              updated = true;
              updateCountRef.current++;
              
              return {
                ...token,
                buy: bestAskPrice,
                sell: bestBidPrice,
                ltp: ltp,
                buyUSD: bestAskPriceUSD,
                sellUSD: bestBidPriceUSD,
                ltpUSD: ltpUSD,
                chg: change,
                chgUSD: changeUSD,
                high: high,
                low: low,
                highUSD: highUSD, // Store original USD high value
                lowUSD: lowUSD, // Store original USD low value
                open: token.open || 0, // Preserve open price
                close: token.close || 0, // Preserve close price
                closeUSD: token.closeUSD || (token.close > 0 && usdToInrRate > 0 ? token.close / usdToInrRate : 0), // Preserve closeUSD
                volume: totalBidVolume + totalAskVolume,
                prevBuy: token.buy || bestAskPrice,
                prevSell: token.sell || bestBidPrice,
                prevLtp: token.ltp || ltp,
                prevLtpUSD: token.ltpUSD || ltpUSD,
                lastUpdate: Date.now()
              };
            }
          }
          return token;
        });
      }
      
      if (updated) {
        setLastUpdate(Date.now());
        return newData;
      }
      
      return prev; // Prevent unnecessary re-render
    });
  }, [activeTab, usdToInrRate]);

  // Check if current tab uses FX WebSocket (Crypto, Forex, Commodity)
  const isFXWebSocketTab = useCallback(() => {
    return ['CRYPTO', 'FOREX', 'COMMODITY'].includes(activeTab);
  }, [activeTab]);

  // Use shared WebSocket service
  const isFX = isFXWebSocketTab();
  const tokensArray = Array.from(selectedTokens);
  
  // Handle WebSocket messages
  const handleWebSocketMessage = useCallback((data) => {
    if (!mountedRef.current) return;
    
    // Handle different message formats based on WebSocket type
    if (isFX) {
      // FX WebSocket sends tick data
      updateFXMarketData(data);
    } else {
      // MCX/NSE WebSocket sends market data
      updateMarketData(data);
    }
  }, [isFX, updateMarketData, updateFXMarketData]);

  // Subscribe to shared WebSocket service
  const { isConnected: wsConnected } = useWebSocket(
    isFX ? [] : tokensArray, // Only pass tokens for MCX/NSE
    handleWebSocketMessage,
    isFX // Use FX WebSocket for Crypto/Forex/Commodity
  );

  // Poll Options data (WebSocket doesn't support NSE Options tokens)
  const pollOptionsData = useCallback(async () => {
    if (!mountedRef.current || activeTab !== 'OPT') return;
    
    const currentSymbols = marketData['OPT'];
    if (!currentSymbols || currentSymbols.length === 0) return;

    try {
      // Fetch fresh data for each Options token
      const tokenIds = currentSymbols.map(s => s.SymbolToken).filter(Boolean);
      if (tokenIds.length === 0) return;

      // Fetch data for all tokens in parallel
      const promises = tokenIds.map(token => 
        tradingAPI.getSingleMarketData(token).catch(() => null)
      );
      
      const results = await Promise.all(promises);
      
      if (!mountedRef.current) return;

      setMarketData(prev => {
        const newData = { ...prev };
        if (!newData['OPT']) return prev;

        let updated = false;
        newData['OPT'] = newData['OPT'].map((symbol, index) => {
          const data = results[index];
          if (!data || !data.instrument_token) return symbol;

          const bid = data.bid === "0" || data.bid === 0 ? data.last_price : data.bid;
          const ask = data.ask === "0" || data.ask === 0 ? data.last_price : data.ask;
          
          // Check if values actually changed
          const newSell = parseFloat(bid || symbol.sell || 0);
          const newBuy = parseFloat(ask || symbol.buy || 0);
          const newLtp = parseFloat(data.last_price || symbol.ltp || 0);
          
          if (newSell !== symbol.sell || newBuy !== symbol.buy || newLtp !== symbol.ltp) {
            updated = true;
            return {
              ...symbol,
              prevSell: symbol.sell,
              prevBuy: symbol.buy,
              prevLtp: symbol.ltp,
              sell: newSell,
              buy: newBuy,
              ltp: newLtp,
              high: parseFloat(data.high || symbol.high || 0),
              low: parseFloat(data.low || symbol.low || 0),
              open: parseFloat(data.open || symbol.open || 0),
              close: parseFloat(data.close || symbol.close || 0),
              volume: data.volume || symbol.volume,
              oi: data.oi || symbol.oi,
            };
          }
          return symbol;
        });

        if (updated) {
          setLastUpdate(Date.now());
          return newData;
        }
        return prev;
      });
    } catch (error) {
      console.error('Error polling Options data:', error);
    }
  }, [activeTab, marketData]);

  // Start/stop Options polling based on active tab
  useEffect(() => {
    // Clear any existing interval
    if (optionsPollIntervalRef.current) {
      clearInterval(optionsPollIntervalRef.current);
      optionsPollIntervalRef.current = null;
    }

    // Start polling only for Options tab
    if (activeTab === 'OPT' && marketData['OPT']?.length > 0) {
      console.log('Starting Options polling (WebSocket not supported for NSE Options)');
      // Poll every 2 seconds
      optionsPollIntervalRef.current = setInterval(pollOptionsData, 2000);
      // Also poll immediately
      pollOptionsData();
    }

    return () => {
      if (optionsPollIntervalRef.current) {
        clearInterval(optionsPollIntervalRef.current);
        optionsPollIntervalRef.current = null;
      }
    };
  }, [activeTab, marketData['OPT']?.length, pollOptionsData]);

  // Initial load
  useEffect(() => {
    if (user?.UserId) {
      loadSelectedTokens();
    }
  }, [user?.UserId, activeTab]);

  // Load selected tokens from backend
  const loadSelectedTokens = async () => {
    setLoading(true);
    try {
      const exchangeMap = {
        'MCX': 'mcx',
        'NSE': 'nse', 
        'OPT': 'cds',
        'CRYPTO': 'crypto',
        'FOREX': 'forex',
        'COMMODITY': 'commodity'
      };
      
      const exchangeKey = exchangeMap[activeTab];
      const response = await tradingAPI.getSelectedTokens(user.UserId, exchangeKey);
      
      // Parse the response (assuming it's a JSON string)
      const tokens = typeof response === 'string' ? JSON.parse(response) : response;
      
      console.log(`Loaded ${tokens.length} selected tokens for ${activeTab}:`, tokens);
      
      // Convert to the format expected by the component
      const formattedTokens = tokens.map(token => {
        const ltp = parseFloat(token.ltp || 0);
        const ltpUSD = parseFloat(token.ltpUSD || 0);
        const close = parseFloat(token.cls || token.close || 0);
        // For FX symbols, calculate closeUSD from close INR if needed
        // For non-FX, closeUSD might not be needed, but calculate it anyway for consistency
        const isFXSymbol = ['CRYPTO', 'FOREX', 'COMMODITY'].includes(token.ExchangeType || activeTab);
        let closeUSD = parseFloat(token.closeUSD || 0);
        if (closeUSD === 0 && close > 0 && isFXSymbol && usdToInrRate > 0) {
          // Convert close price from INR to USD for FX symbols
          closeUSD = close / usdToInrRate;
        }
        
        // IMPORTANT: Initialize chg to 0 to prevent large values on initial load
        // The display will calculate percentage from close price
        // For FX symbols, the API might return high/low in USD or INR
        // We need to determine which and store both USD and INR versions
        let highUSD = parseFloat(token.highUSD || 0);
        let lowUSD = parseFloat(token.lowUSD || 0);
        let highINR = parseFloat(token.high || 0);
        let lowINR = parseFloat(token.low || 0);
        
        if (isFXSymbol && usdToInrRate > 0) {
          // If API provides highUSD/lowUSD directly, use those
          if (highUSD > 0 || lowUSD > 0) {
            // Calculate INR from USD if not already set
            if (highUSD > 0 && highINR === 0) {
              highINR = highUSD * usdToInrRate;
            }
            if (lowUSD > 0 && lowINR === 0) {
              lowINR = lowUSD * usdToInrRate;
            }
          } else if (highINR > 0 || lowINR > 0) {
            // If API provides high/low but not highUSD/lowUSD, determine currency
            // Compare with ltpUSD to determine if values are in USD or INR
            const ltpUSDValue = parseFloat(token.ltpUSD || ltpUSD || 0);
            
            if (ltpUSDValue > 0) {
              // If high/low are close to ltpUSD (within 10x), they're likely in USD
              // If they're much larger (80-100x), they're likely in INR
              const highRatio = highINR > 0 ? highINR / ltpUSDValue : 0;
              const lowRatio = lowINR > 0 ? lowINR / ltpUSDValue : 0;
              const likelyUSD = (highRatio > 0 && highRatio < 10) || (lowRatio > 0 && lowRatio < 10);
              
              if (likelyUSD) {
                // Values are already in USD
                highUSD = highINR;
                lowUSD = lowINR;
                // Convert to INR
                highINR = highUSD * usdToInrRate;
                lowINR = lowUSD * usdToInrRate;
              } else {
                // Values are in INR, convert to USD
                highUSD = highINR / usdToInrRate;
                lowUSD = lowINR / usdToInrRate;
              }
            } else {
              // No ltpUSD to compare, assume values are in USD for FX symbols
              highUSD = highINR;
              lowUSD = lowINR;
              // Convert to INR
              highINR = highUSD * usdToInrRate;
              lowINR = lowUSD * usdToInrRate;
            }
          }
        }
        
        return {
          SymbolToken: token.SymbolToken?.toString(),
          SymbolName: token.SymbolName,
          ExchangeType: token.ExchangeType || activeTab,
          Lotsize: token.Lotsize || token.Lotsize,
          margin: token.margin,
          buy: parseFloat(token.buy || 0),
          sell: parseFloat(token.sell || 0),
          buyUSD: parseFloat(token.buyUSD || 0),
          sellUSD: parseFloat(token.sellUSD || 0),
          ltp: ltp,
          ltpUSD: ltpUSD,
          chg: 0, // ALWAYS 0 - percentage is calculated in display from close price
          chgUSD: 0, // ALWAYS 0 - percentage is calculated in display from close price
          high: highINR,
          low: lowINR,
          highUSD: highUSD, // Store USD high value
          lowUSD: lowUSD, // Store USD low value
          open: parseFloat(token.opn || token.open || 0),
          close: close,
          closeUSD: closeUSD,
          oi: parseFloat(token.ol || 0),
          volume: parseFloat(token.vol || 0),
          prevLtp: ltp, // Initialize with current LTP (will be updated by WebSocket)
          prevLtpUSD: ltpUSD, // Initialize with current LTP USD (will be updated by WebSocket)
          lastUpdate: Date.now()
        };
      });
      
      setMarketData(prev => ({
        ...prev,
        [activeTab]: formattedTokens
      }));
      
      // Update selected tokens set
      const tokenSet = new Set(formattedTokens.map(t => t.SymbolToken));
      setSelectedTokens(tokenSet);
      
      // WebSocket will automatically connect via useWebSocket hook
      
    } catch (error) {
      console.error('Error loading selected tokens:', error);
      // Fallback to empty data
      setMarketData(prev => ({
        ...prev,
        [activeTab]: []
      }));
    } finally {
      setLoading(false);
    }
  };

  // Search symbols
  const searchSymbols = async (query) => {
    if (!query || query.length < 2) {
      setSearchResults([]);
      return;
    }
    
    // Get refId from user object or localStorage
    const refId = user.Refid || localStorage.getItem('Refid');
    
    if (!refId) {
      console.error('No Refid found for user');
      setSearchResults([]);
      return;
    }
    
    setSearchLoading(true);
    try {
      // Map tab IDs to API extype values
      const extypeMap = {
        'MCX': 'MCX',
        'NSE': 'NSE',
        'OPT': 'OPT',
        'CRYPTO': 'CRYPTO',
        'FOREX': 'FOREX',
        'COMMODITY': 'COMMODITY'
      };
      
      const extype = extypeMap[activeTab] || activeTab;
      const response = await tradingAPI.getSymbols(extype, query, refId);
      const symbols = typeof response === 'string' ? JSON.parse(response) : response;
      
      console.log(`Found ${symbols.length} symbols for query "${query}":`, symbols);
      
      setSearchResults(symbols);
    } catch (error) {
      console.error('Error searching symbols:', error);
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  };

  // Add token to watchlist
  const addTokenToWatchlist = async (token, symbolName, lotSize) => {
    try {
      // Map tab IDs to exchange types for saveToken API
      const exchangeTypeMap = {
        'MCX': 'MCX',
        'NSE': 'NSE',
        'OPT': 'OPT',
        'CRYPTO': 'CRYPTO',
        'FOREX': 'FOREX',
        'COMMODITY': 'COMMODITY'
      };
      
      const exchangeType = exchangeTypeMap[activeTab] || activeTab;
      await tradingAPI.saveToken(symbolName, token, user.UserId, exchangeType, lotSize);
      
      console.log(`Added token ${token} (${symbolName}) to watchlist`);
      
      // Reload the selected tokens
      await loadSelectedTokens();
      
    } catch (error) {
      console.error('Error adding token to watchlist:', error);
    }
  };

  // Remove token from watchlist
  const removeTokenFromWatchlist = async (token) => {
    try {
      await tradingAPI.deleteToken(token, user.UserId);
      
      //console.log(`Removed token ${token} from watchlist`);
      
      // Update local state immediately
      setMarketData(prev => ({
        ...prev,
        [activeTab]: prev[activeTab].filter(t => t.SymbolToken !== token)
      }));
      
      // Update selected tokens set
      setSelectedTokens(prev => {
        const newSet = new Set(prev);
        newSet.delete(token);
        return newSet;
      });
      
    } catch (error) {
      console.error('Error removing token from watchlist:', error);
    }
  };

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    setSearchQuery('');
    setSearchResults([]);
    setFilterQuery('');
    
    // Scroll to top of market data list when tab changes
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({
        top: 0,
        behavior: 'smooth'
      });
    }
    
    // Scroll the selected tab into view in the tabs container
    setTimeout(() => {
      const tabElement = tabRefs.current[tabId];
      if (tabElement && tabsContainerRef.current) {
        tabElement.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
          inline: 'center'
        });
      }
    }, 100);
  };
  
  // Also scroll to top when activeTab changes (handles programmatic changes)
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({
        top: 0,
        behavior: 'smooth'
      });
    }
    
    // Scroll active tab into view when activeTab changes
    setTimeout(() => {
      const tabElement = tabRefs.current[activeTab];
      if (tabElement && tabsContainerRef.current) {
        tabElement.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
          inline: 'center'
        });
      }
    }, 100);
  }, [activeTab]);


  // Handle search modal open
  const handleSearchModalOpen = async () => {
    setShowSearchModal(true);
    setSearchQuery('');
    setSearchResults([]);
    setModalLoading(true);
    
    // Get refId from user object or localStorage
    const refId = user.Refid || localStorage.getItem('Refid');
    
    // Load initial suggestions when modal opens
    try {
      // Map tab IDs to API extype values
      const extypeMap = {
        'MCX': 'MCX',
        'NSE': 'NSE',
        'OPT': 'OPT',
        'CRYPTO': 'CRYPTO',
        'FOREX': 'FOREX',
        'COMMODITY': 'COMMODITY'
      };
      
      const extype = extypeMap[activeTab] || activeTab;
      const response = await tradingAPI.getSymbols(extype, 'null', refId);
      const symbols = typeof response === 'string' ? JSON.parse(response) : response;
      setAllSuggestions(symbols); // Store all suggestions for filtering
      setSearchResults(symbols); // Show all symbols as suggestions
    } catch (error) {
      console.error('Error loading initial suggestions:', error);
    } finally {
      setModalLoading(false);
    }
  };

  // Handle search input change
  const handleSearchChange = (e) => {
    const query = e.target.value;
    setSearchQuery(query);
    
    // Debounce search
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    
    searchTimeoutRef.current = setTimeout(() => {
      if (query.length >= 2) {
        // Filter from all suggestions locally
        const filtered = allSuggestions.filter(symbol => {
          const symbolName = symbol.tradingsymbol || symbol.name || '';
          const searchLower = query.toLowerCase();
          return symbolName.toLowerCase().includes(searchLower);
        });
        setSearchResults(filtered);
      } else {
        // Show all suggestions when query is less than 2 characters
        setSearchResults(allSuggestions);
      }
    }, 300);
  };

  // Handle symbol selection in search modal
  const handleSymbolSelect = async (symbol) => {
    const isSelected = selectedTokens.has(symbol.instrument_token.toString());
    
    if (isSelected) {
      await removeTokenFromWatchlist(symbol.instrument_token.toString());
    } else {
      await addTokenToWatchlist(
        symbol.instrument_token.toString(),
        symbol.tradingsymbol,
        symbol.lot_size
      );
    }
  };

  const handleSelectAll = async () => {
    if (searchResults.length === 0) return;
    
    // Filter out already selected symbols
    const unselectedSymbols = searchResults.filter(
      symbol => !selectedTokens.has(symbol.instrument_token.toString())
    );
    
    // Add all unselected symbols
    for (const symbol of unselectedSymbols) {
      await addTokenToWatchlist(
        symbol.instrument_token.toString(),
        symbol.tradingsymbol,
        symbol.lot_size
      );
    }
  };



  // Navigate to place order page when symbol is clicked
  const handleSymbolClick = (symbol) => {
    // Store symbol data in localStorage
    if (symbol && symbol.SymbolToken) {
      localStorage.setItem("SymbolLotSize", symbol.Lotsize || 1);
      localStorage.setItem("selected_token", symbol.SymbolToken);
      localStorage.setItem("selected_script", symbol.SymbolName);
      localStorage.setItem("selectedlotsize", symbol.Lotsize || 1);
      localStorage.setItem("selected_exchange", symbol.ExchangeType || 'MCX');
    }
    navigate('/place-order', { state: { symbol } });
  };

  const formatPrice = (price) => {
    const numPrice = parseFloat(price || 0);
    if (isNaN(numPrice)) return '0';
    return Math.round(numPrice).toString();
  };

  // Parse and format date from symbol name (e.g., "31DEC" -> "31 DEC")
  const parseAndFormatDate = (dateString) => {
    if (!dateString) return null;
    
    // Match pattern like "31DEC", "15JAN", etc. (1-2 digits followed by 3 letters)
    const match = dateString.match(/^(\d{1,2})([A-Z]{3})$/i);
    if (match) {
      const day = match[1];
      const month = match[2].toUpperCase();
      return `${day} ${month}`;
    }
    
    return null;
  };

  // Add slash to symbol names for crypto/forex pairs (e.g., "BTCUSDT" -> "BTC/USDT")
  const formatSymbolWithSlash = (symbolName, exchangeType) => {
    if (!symbolName) return 'N/A';
    
    // For crypto, forex, and commodity exchanges, try to add slash
    if (['CRYPTO', 'FOREX', 'COMMODITY'].includes(exchangeType)) {
      // Remove any existing underscores or slashes first
      let cleanSymbol = symbolName.split('_')[0].replace(/\//g, '');
      
      // Common patterns for adding slashes:
      // - 3-letter base + 3-letter quote (e.g., BTCUSDT -> BTC/USDT)
      // - 3-letter base + 4-letter quote (e.g., BTCUSDC -> BTC/USDC)
      // - 4-letter base + 3-letter quote (e.g., USDTBTC -> USDT/BTC)
      // - 3-letter base + 3-letter quote (e.g., EURUSD -> EUR/USD)
      
      // Try to match common currency/crypto patterns
      const patterns = [
        /^([A-Z]{3,4})(USDT|USDC|BTC|ETH|BNB|EUR|GBP|JPY|AUD|CAD|CHF|NZD|XAU|XAG)$/i, // Base + Quote
        /^(USDT|USDC|BTC|ETH|BNB)([A-Z]{3,4})$/i, // Quote + Base (reverse)
      ];
      
      for (const pattern of patterns) {
        const match = cleanSymbol.match(pattern);
        if (match) {
          return `${match[1].toUpperCase()}/${match[2].toUpperCase()}`;
        }
      }
      
      // If no pattern matches, try splitting at common lengths (3-4 chars)
      // For 6-8 character symbols, split in the middle
      if (cleanSymbol.length >= 6 && cleanSymbol.length <= 8) {
        const mid = Math.floor(cleanSymbol.length / 2);
        // Try 3-3, 3-4, 4-3, 4-4 splits
        const splits = [
          [3, cleanSymbol.length - 3],
          [4, cleanSymbol.length - 4],
        ];
        
        for (const [split1, split2] of splits) {
          const part1 = cleanSymbol.substring(0, split1).toUpperCase();
          const part2 = cleanSymbol.substring(split1, split1 + split2).toUpperCase();
          if (part1.length >= 2 && part2.length >= 2) {
            return `${part1}/${part2}`;
          }
        }
      }
    }
    
    // Return original if no formatting needed or pattern not found
    return symbolName.split('_')[0];
  };

  // Format FX price - MT5 style formatting with fixed decimal places per exchange type
  const formatFXPrice = (price, exchangeType = null, symbolName = null) => {
    if (!price || price === 0) return '-';
    const numPrice = parseFloat(price);
    if (isNaN(numPrice)) return '-';
    
    const exchange = exchangeType || activeTab;
    const absPrice = Math.abs(numPrice);
    const symbol = symbolName || '';
    
    // Check if it's a JPY pair (ends with JPY) - MT5 shows 3 decimals for JPY pairs
    const isJPYPair = symbol.toUpperCase().includes('JPY') || symbol.toUpperCase().endsWith('JPY');
    
    // FOREX: 5 decimals for most pairs, 3 decimals for JPY pairs (MT5 standard)
    if (exchange === 'FOREX') {
      if (isJPYPair) {
        return numPrice.toFixed(3); // JPY pairs: 3 decimals (e.g., 115.567)
      }
      return numPrice.toFixed(5); // Other forex pairs: 5 decimals (e.g., 1.12345)
    }
    
    // CRYPTO: Variable precision based on price magnitude (MT5 style)
    if (exchange === 'CRYPTO') {
      if (absPrice >= 1000) {
        return numPrice.toFixed(2); // Large crypto prices: 2 decimals
      } else if (absPrice >= 1) {
        return numPrice.toFixed(5); // Medium crypto prices: 5 decimals
      } else if (absPrice >= 0.01) {
        return numPrice.toFixed(5); // Small crypto prices: 5 decimals
      } else if (absPrice >= 0.0001) {
        return numPrice.toFixed(6); // Very small: 6 decimals
      } else {
        return numPrice.toFixed(8); // Extremely small: 8 decimals
      }
    }
    
    // COMMODITY: Variable precision based on price magnitude (MT5 style)
    if (exchange === 'COMMODITY') {
      if (absPrice >= 1000) {
        return numPrice.toFixed(2); // Large commodity prices: 2 decimals
      } else if (absPrice >= 1) {
        return numPrice.toFixed(5); // Medium commodity prices: 5 decimals
      } else if (absPrice >= 0.01) {
        return numPrice.toFixed(5); // Small commodity prices: 5 decimals
      } else {
        return numPrice.toFixed(6); // Very small: 6 decimals
      }
    }
    
    // Default: 5 decimals for other FX types
    return numPrice.toFixed(5);
  };

  const getExchangeName = (symbolName) => {
    if (activeTab === 'MCX') return 'MCX';
    if (activeTab === 'NSE') return 'NSE';
    if (activeTab === 'OPT') return 'NSE';
    if (activeTab === 'CRYPTO') return 'CRYPTO';
    if (activeTab === 'FOREX') return 'FOREX';
    if (activeTab === 'COMMODITY') return 'COMMODITY';
    return activeTab;
  };

  // Get price color based on movement
  const getPriceColor = (current, previous) => {
    const curr = parseFloat(current || 0);
    const prev = parseFloat(previous || curr);
    
    if (curr > prev) return 'text-green-400';
    if (curr < prev) return 'text-red-400';
    return 'text-white';
  };

  const currentSymbols = marketData[activeTab] || [];
  
  // Filter symbols by SymbolName based on filterQuery
  const filteredSymbols = filterQuery.trim() === '' 
    ? currentSymbols 
    : currentSymbols.filter(symbol => {
        const symbolName = symbol.SymbolName || '';
        return symbolName.toLowerCase().includes(filterQuery.toLowerCase());
      });

  const renderModalLoader = (label, subtext = 'This takes only a moment') => {
    const labelText = (label || '').toUpperCase();
    return (
      <div className="py-14 text-center">
        <div className="relative mx-auto w-12 h-12">
          <div className="absolute inset-0 rounded-full border border-white/10" />
          <div
            className="absolute inset-1 rounded-full border border-transparent border-t-cyan-400/80 border-r-cyan-400/20"
            style={{ animation: 'premiumSpin 1.05s cubic-bezier(0.66, 0, 0.34, 1) infinite' }}
          />
          <div
            className="absolute inset-2 rounded-full bg-gradient-to-br from-cyan-500/25 to-transparent"
            style={{ animation: 'softPulse 2.6s ease-in-out infinite' }}
          />
        </div>
        <p className="mt-7 text-[0.7rem] uppercase tracking-[0.4em] text-slate-300/80">
          {labelText}
        </p>
        <p className="mt-3 text-xs text-slate-400/80">{subtext}</p>
        <div className="mt-5 h-px w-16 mx-auto overflow-hidden rounded-full bg-white/5">
          <div
            className="h-full w-1/2 bg-gradient-to-r from-transparent via-cyan-400/60 to-transparent"
            style={{ animation: 'lineShimmer 2.4s ease-in-out infinite' }}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      <style>{`
        @keyframes premiumSpin {
          to { transform: rotate(360deg); }
        }
        @keyframes softPulse {
          0% { opacity: 0.2; transform: scale(0.92); }
          50% { opacity: 0.65; transform: scale(1); }
          100% { opacity: 0.2; transform: scale(0.92); }
        }
        @keyframes lineShimmer {
          0% { transform: translateX(-60%); opacity: 0; }
          50% { transform: translateX(10%); opacity: 0.8; }
          100% { transform: translateX(80%); opacity: 0; }
        }
        @keyframes loaderGlow {
          0% { opacity: 0.15; transform: scale(0.98); }
          50% { opacity: 0.35; transform: scale(1.02); }
          100% { opacity: 0.15; transform: scale(0.98); }
        }
      `}</style>
      <div className="relative flex flex-col overflow-hidden h-full" style={{ background: '#080C12' }}>
        {/* Premium background with subtle gradient overlay */}
      <div className="fixed inset-0 pointer-events-none z-0" style={{ background: 'radial-gradient(ellipse at top, rgba(59, 130, 246, 0.05) 0%, transparent 50%)' }}></div>

      {/* Phase 2: Header Section - Modern Clean Header - Fixed on Mobile and Desktop */}
      <div className="flex-shrink-0 z-30" style={{ 
        transform: 'translateZ(0)',
      }}>
        <div 
          className="backdrop-blur-xl relative border-b"
          style={{
            background: 'rgba(15, 20, 25, 0.7)',
            borderColor: 'rgba(148, 163, 184, 0.1)',
            backdropFilter: 'blur(20px)',
          }}
        >
          
          <div className="px-4 sm:px-8 py-4 sm:py-5 relative">
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 sm:gap-4">
              <div className="flex items-center justify-between sm:justify-start gap-3">
                <div className="flex-1 sm:flex-initial">
                  {/* MarketWatch Title - Premium Gradient */}
                  <h1 
                    className="text-2xl sm:text-3xl font-extrabold"
                    style={{
                      background: 'linear-gradient(to right, #3B82F6, #8B5CF6)',
                      WebkitBackgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      backgroundClip: 'text',
                      filter: 'drop-shadow(0 0 20px rgba(59, 130, 246, 0.3))',
                    }}
                  >
                    MarketWatch
                  </h1>
                </div>
              </div>
              <div className="w-full sm:flex-1 sm:max-w-md lg:max-w-lg">
                <div className="relative">
                  {/* Search Icon */}
                  <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 w-4 h-4 pointer-events-none z-10" style={{ color: '#64748B' }} />
                  {/* Search Bar - Premium Glassmorphic */}
                  <input
                    type="text"
                    placeholder="Search by symbol..."
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    className="w-full pl-11 pr-12 rounded-xl text-sm transition-all duration-200"
                    style={{
                      height: '44px',
                      fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                      background: 'rgba(51, 65, 85, 0.6)',
                      backdropFilter: 'blur(12px)',
                      border: '1px solid rgba(148, 163, 184, 0.2)',
                      color: '#FFFFFF',
                    }}
                    onFocus={(e) => {
                      e.target.style.borderColor = '#3B82F6';
                      e.target.style.boxShadow = '0 0 0 4px rgba(59, 130, 246, 0.2)';
                    }}
                    onBlur={(e) => {
                      e.target.style.borderColor = 'rgba(148, 163, 184, 0.2)';
                      e.target.style.boxShadow = 'none';
                    }}
                  />
                  <style>{`
                    input::placeholder {
                      color: rgba(200, 200, 200, 0.7) !important;
                      font-weight: 300 !important;
                      font-size: 0.875rem !important;
                      
                    }
                  `}</style>
                  {/* Plus Button - Premium Blue */}
                  <button
                    onClick={handleSearchModalOpen}
                    className="absolute right-2 top-1/2 transform -translate-y-1/2 w-7 h-7 sm:w-9 sm:h-9 rounded-full transition-all duration-150 flex-shrink-0 flex items-center justify-center active:scale-95"
                    style={{
                      background: '#3B82F6',
                      boxShadow: '0 2px 8px rgba(59, 130, 246, 0.4)',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = '#2563EB';
                      e.currentTarget.style.transform = 'translateY(-50%) scale(1.05)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = '#3B82F6';
                      e.currentTarget.style.transform = 'translateY(-50%) scale(1)';
                    }}
                  >
                    <Plus className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

       {/* Phase 2: Navigation Tabs - Premium Capsule Style - Fixed on Mobile and Desktop */}
       <div 
         ref={tabsContainerRef}
         className="flex-shrink-0 z-30 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] px-4 sm:px-8 py-4"
          style={{
          minHeight: '72px',
          transform: 'translateZ(0)',
          background: 'rgba(8, 12, 18, 0.95)',
          backdropFilter: 'blur(20px)',
          borderBottom: '1px solid rgba(148, 163, 184, 0.08)',
        }}
       >
        <div className="flex gap-2 sm:gap-3 items-center justify-start sm:justify-center min-w-max">
          {(() => {
            // Don't reorder tabs, show them in original order
            return tabs.map((tab) => (
              <button
                key={tab.id}
                ref={(el) => {
                  if (el) {
                    tabRefs.current[tab.id] = el;
                  }
                }}
                onClick={() => handleTabChange(tab.id)}
                className="relative flex-shrink-0 px-4 sm:px-6 py-2 sm:py-3 text-sm sm:text-base font-semibold transition-all duration-300 whitespace-nowrap"
                style={{
                  minWidth: window.innerWidth < 640 ? '130px' : 'auto',
                  fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                  textRendering: 'optimizeLegibility',
                  borderRadius: '50px',
                  ...(activeTab === tab.id ? {
                    // Active Tab - Premium Gradient Capsule
                    color: '#FFFFFF',
                    fontWeight: 700,
                    background: 'linear-gradient(135deg, #3B82F6 0%, #2563EB 50%, #1D4ED8 100%)',
                    boxShadow: '0 4px 20px rgba(59, 130, 246, 0.4), 0 0 0 1px rgba(59, 130, 246, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.2)',
                    transform: 'translateY(-1px)',
                  } : {
                    // Inactive Tab - Subtle Capsule
                    color: '#94A3B8',
                    fontWeight: 600,
                    background: 'rgba(30, 41, 59, 0.5)',
                    boxShadow: '0 0 0 1px rgba(148, 163, 184, 0.1)',
                  })
                }}
                onMouseEnter={(e) => {
                  if (activeTab !== tab.id) {
                    e.currentTarget.style.background = 'rgba(51, 65, 85, 0.8)';
                    e.currentTarget.style.color = '#E2E8F0';
                    e.currentTarget.style.transform = 'translateY(-1px)';
                    e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.3), 0 0 0 1px rgba(148, 163, 184, 0.2)';
                  }
                }}
                onMouseLeave={(e) => {
                  if (activeTab !== tab.id) {
                    e.currentTarget.style.background = 'rgba(30, 41, 59, 0.5)';
                    e.currentTarget.style.color = '#94A3B8';
                    e.currentTarget.style.transform = 'translateY(0)';
                    e.currentTarget.style.boxShadow = '0 0 0 1px rgba(148, 163, 184, 0.1)';
                  }
                }}
              >
                {tab.label}
              </button>
            ));
          })()}
        </div>
      </div>

       {/* Phase 2: Market Watch Table - Full Width with Internal Scrolling */}
       <div ref={scrollContainerRef} className="flex-1 overflow-y-auto relative z-10 px-0 sm:px-0 pb-0 sm:pb-4 premium-scrollbar" style={{
        transform: 'translateZ(0)', 
        minHeight: 0,
        WebkitOverflowScrolling: 'touch',
        overscrollBehavior: 'contain',
      }}>
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 px-4">
            <div className="relative w-12 h-12 mb-4">
              <div className="absolute inset-0 border-3 border-app-border rounded-full"></div>
              <div className="absolute inset-0 border-3 border-app-blue border-t-transparent rounded-full animate-spin"></div>
                </div>
            <p className="text-app-text-primary text-sm font-medium">Loading market data...</p>
          </div>
        ) : filteredSymbols.length > 0 ? (
          <>
            {/* Desktop Only: Full Width List - No Container */}
            <div className="hidden sm:block w-full mt-0">
                {/* Table Headers - Desktop Only - Full Width */}
                <div 
                  className="sticky top-0 z-20 py-3 px-5 border-b"
                  style={{
                    background: 'rgba(15, 20, 25, 0.95)',
                    backdropFilter: 'blur(20px)',
                    borderColor: 'rgba(148, 163, 184, 0.2)',
                  }}
                >
                  <div className={`grid ${['CRYPTO', 'FOREX', 'COMMODITY'].includes(activeTab) ? 'grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr]' : 'grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_0.8fr_1fr]'} gap-5 relative z-10`} style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    fontSize: '12px',
                    fontWeight: 600,
                    letterSpacing: '0.05em',
                    color: '#94A3B8',
                    textTransform: 'uppercase',
                    textRendering: 'optimizeLegibility',
                  }}>
                    <div className="text-left">SYMBOLS</div>
                    <div className="text-center">BID</div>
                    <div className="text-center">ASK</div>
                    <div className="text-center">LTP</div>
                    <div className="text-center">CHG</div>
                    <div className="text-center">HIGH</div>
                    <div className="text-center">LOW</div>
                    <div className="text-center">OPEN</div>
                    <div className="text-center">CLOSE</div>
                    {!['CRYPTO', 'FOREX', 'COMMODITY'].includes(activeTab) && <div className="text-center">OI</div>}
                    <div className="text-center">VOL</div>
                  </div>
                </div>
                
                <div className="bg-transparent relative z-10 w-full">
                {filteredSymbols.map((symbol) => {
              // Check if this is a Crypto/Forex/Commodity tab (FX tabs)
              const isFXTab = ['CRYPTO', 'FOREX', 'COMMODITY'].includes(activeTab);
              
              // SIMPLIFIED: Only calculate percentage from close price - no raw chg values
              let changePercent = '0.00';
              let ltpValue = 0;
              
              if (isFXTab) {
                const ltpUSD = parseFloat(symbol.ltpUSD || 0);
                const closeINR = parseFloat(symbol.close || 0);
                const storedCloseUSD = parseFloat(symbol.closeUSD || 0);
                const closeUSD = storedCloseUSD > 0 ? storedCloseUSD : (closeINR > 0 && usdToInrRate > 0 ? closeINR / usdToInrRate : 0);
                ltpValue = ltpUSD;
                
                // Calculate percentage ONLY from close price
                if (closeUSD > 0 && ltpUSD > 0) {
                  const pct = ((ltpUSD - closeUSD) / closeUSD) * 100;
                  // Only show if reasonable (within ±15%)
                  if (Math.abs(pct) <= 15) {
                    changePercent = pct.toFixed(2);
                  }
                }
              } else {
                ltpValue = parseFloat(symbol.ltp || 0);
                const closePrice = parseFloat(symbol.close || 0);
                
                // Calculate percentage ONLY from close price
                if (closePrice > 0 && ltpValue > 0) {
                  const pct = ((ltpValue - closePrice) / closePrice) * 100;
                  // Only show if reasonable (within ±15%)
                  if (Math.abs(pct) <= 15) {
                    changePercent = pct.toFixed(2);
                  }
                }
              }
              
              // Use the calculated percentage for color (not raw chg value)
              const isPositive = parseFloat(changePercent) >= 0;
              const changeColor = isPositive ? 'text-emerald-400' : 'text-red-400';
              
              // Format prices based on exchange type
              let bidDisplay, askDisplay;
              const symbolNameParts = symbol.SymbolName?.split('_') || [];
              // Format symbol name with slash for crypto/forex/commodity
              const symbolDisplay = formatSymbolWithSlash(symbolNameParts[0] || 'N/A', symbol.ExchangeType || activeTab);
              
              // Extract and format date for MCX, NSE, OPT tabs
              const showDate = ['MCX', 'NSE', 'OPT'].includes(activeTab);
              const datePart = showDate && symbolNameParts.length > 1 ? symbolNameParts[1] : null;
              const formattedDate = datePart ? parseAndFormatDate(datePart) : null;
              
              if (isFXTab) {
                const exchangeType = symbol.ExchangeType || activeTab;
                const symbolName = symbol.SymbolName || '';
                const bidPrice = parseFloat(symbol.sellUSD || symbol.sell || 0);
                const askPrice = parseFloat(symbol.buyUSD || symbol.buy || 0);
                bidDisplay = bidPrice > 0 ? formatFXPrice(bidPrice, exchangeType, symbolName) : '-';
                askDisplay = askPrice > 0 ? formatFXPrice(askPrice, exchangeType, symbolName) : '-';
              } else {
                // MCX/NSE/OPTIONS: Show raw prices without rounding
                const bidPrice = parseFloat(symbol.sell || 0);
                const askPrice = parseFloat(symbol.buy || 0);
                bidDisplay = bidPrice > 0 ? bidPrice.toString() : '-';
                askDisplay = askPrice > 0 ? askPrice.toString() : '-';
              }
              
              // Format additional values
              let ltpDisplay, chgDisplay, highDisplay, lowDisplay, openDisplay, closeDisplay, oiDisplay, volumeDisplay;
              
              if (isFXTab) {
                const exchangeType = symbol.ExchangeType || activeTab;
                const symbolName = symbol.SymbolName || '';
                const ltpPrice = parseFloat(symbol.ltpUSD || symbol.ltp || 0);
                const highPrice = parseFloat(symbol.highUSD || symbol.high || 0); // Use highUSD for FX symbols
                const lowPrice = parseFloat(symbol.lowUSD || symbol.low || 0); // Use lowUSD for FX symbols
                const openPrice = parseFloat(symbol.openUSD || symbol.open || 0);
                const closePrice = parseFloat(symbol.closeUSD || symbol.close || 0);
                
                // Calculate change from LTP - Close (actual day change in USD)
                const chgPrice = (ltpPrice > 0 && closePrice > 0) ? (ltpPrice - closePrice) : 0;
                
                ltpDisplay = ltpPrice > 0 ? formatFXPrice(ltpPrice, exchangeType, symbolName) : '-';
                chgDisplay = chgPrice !== 0 ? (chgPrice > 0 ? '+' : '') + formatFXPrice(chgPrice, exchangeType, symbolName) : '-';
                highDisplay = highPrice > 0 ? formatFXPrice(highPrice, exchangeType, symbolName) : '-';
                lowDisplay = lowPrice > 0 ? formatFXPrice(lowPrice, exchangeType, symbolName) : '-';
                openDisplay = openPrice > 0 ? formatFXPrice(openPrice, exchangeType, symbolName) : '-';
                closeDisplay = closePrice > 0 ? formatFXPrice(closePrice, exchangeType, symbolName) : '-';
              } else {
                const ltpPrice = parseFloat(symbol.ltp || 0);
                const highPrice = parseFloat(symbol.high || 0);
                const lowPrice = parseFloat(symbol.low || 0);
                const openPrice = parseFloat(symbol.open || 0);
                const closePrice = parseFloat(symbol.close || 0);
                
                // Calculate change from LTP - Close (actual day change)
                const chgPrice = (ltpPrice > 0 && closePrice > 0) ? (ltpPrice - closePrice) : 0;
                
                // Format change to 2 decimal places
                const formattedChg = chgPrice !== 0 ? chgPrice.toFixed(2) : '0.00';
                
                ltpDisplay = ltpPrice > 0 ? ltpPrice.toFixed(2) : '-';
                chgDisplay = chgPrice !== 0 ? (chgPrice > 0 ? '+' : '') + formattedChg : '-';
                highDisplay = highPrice > 0 ? highPrice.toFixed(2) : '-';
                lowDisplay = lowPrice > 0 ? lowPrice.toFixed(2) : '-';
                openDisplay = openPrice > 0 ? openPrice.toFixed(2) : '-';
                closeDisplay = closePrice > 0 ? closePrice.toFixed(2) : '-';
              }
              
              const oiValue = parseFloat(symbol.oi || 0);
              const volumeValue = parseFloat(symbol.volume || 0);
              oiDisplay = oiValue > 0 ? oiValue.toLocaleString() : '-';
              volumeDisplay = volumeValue > 0 ? volumeValue.toLocaleString() : '-';
              
              // Calculate actual change for color (LTP - Close)
              const ltpForColor = isFXTab ? parseFloat(symbol.ltpUSD || symbol.ltp || 0) : parseFloat(symbol.ltp || 0);
              const closeForColor = isFXTab ? parseFloat(symbol.closeUSD || symbol.close || 0) : parseFloat(symbol.close || 0);
              const actualChange = (ltpForColor > 0 && closeForColor > 0) ? (ltpForColor - closeForColor) : 0;
              
              // Determine color for CHG based on positive/negative - Premium Emerald/Rose
              const chgColor = actualChange >= 0 
                ? 'linear-gradient(to bottom right, #059669, #10B981)' 
                : 'linear-gradient(to bottom right, #DC2626, #EF4444)';
              
              // Full-width table layout for all exchanges
              const rowIndex = filteredSymbols.indexOf(symbol);
              return (
                <div
                  key={symbol.SymbolToken}
                  className={`mb-3 sm:mb-0 rounded-xl sm:rounded-none bg-app-surface/40 border sm:border-0 sm:border-b sm:grid ${isFXTab ? 'sm:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr]' : 'sm:grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_1fr_0.8fr_1fr]'} sm:gap-5 px-4 sm:px-5 py-4 sm:py-3.5 transition-all duration-200 cursor-pointer group touch-manipulation relative`}
                  onClick={() => handleSymbolClick(symbol)}
                  style={{
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    minHeight: window.innerWidth >= 640 ? '60px' : 'auto',
                    borderColor: 'rgba(148, 163, 184, 0.15)',
                    textRendering: 'optimizeLegibility',
                    boxShadow: window.innerWidth < 640 ? '0 2px 8px rgba(0, 0, 0, 0.3)' : 'none',
                    background: window.innerWidth >= 640 && rowIndex % 2 === 1 ? 'rgba(255, 255, 255, 0.02)' : 'transparent',
                  }}
                  onMouseEnter={(e) => {
                    if (window.innerWidth >= 640) {
                      e.currentTarget.style.background = 'rgba(59, 130, 246, 0.08)';
                      e.currentTarget.style.borderColor = 'rgba(59, 130, 246, 0.3)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (window.innerWidth >= 640) {
                      e.currentTarget.style.background = rowIndex % 2 === 1 ? 'rgba(255, 255, 255, 0.02)' : 'transparent';
                      e.currentTarget.style.borderColor = 'rgba(148, 163, 184, 0.15)';
                    } else {
                      e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
                    }
                  }}
                  onTouchStart={(e) => {
                    e.currentTarget.style.background = 'rgba(59, 130, 246, 0.12)';
                  }}
                  onTouchEnd={(e) => {
                    setTimeout(() => {
                      if (window.innerWidth >= 640) {
                        e.currentTarget.style.background = rowIndex % 2 === 1 ? 'rgba(255, 255, 255, 0.02)' : 'transparent';
                      } else {
                        e.currentTarget.style.background = 'rgba(255, 255, 255, 0.04)';
                      }
                    }, 150);
                  }}
                >
                  {/* Mobile Layout - Simplified: Only Symbol, Bid, Ask with Pill Buttons */}
                  <div className="sm:hidden">
                    <div className="flex items-center justify-between gap-3 py-2">
                      {/* Symbol - Large and Bold */}
                      <div className="flex-1 min-w-0">
                        <span 
                          className="text-xl font-extrabold text-white block truncate"
                          style={{
                            fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                            letterSpacing: '-0.02em',
                          }}
                        >
                          {symbolDisplay}
                        </span>
                      </div>
                      
                      {/* BID and ASK - Dynamic Colors */}
                      <div className="flex gap-5 flex-shrink-0">
                        {/* BID - Dynamic Color */}
                        <span 
                          style={{
                            color: parseFloat(symbol.sell || 0) >= parseFloat(symbol.prevSell || symbol.sell || 0) ? '#10B981' : '#F43F5E',
                            fontSize: '1rem',
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', 'Consolas', monospace",
                            width: '85px',
                            textAlign: 'right',
                            letterSpacing: '-0.02em',
                            textShadow: parseFloat(symbol.sell || 0) >= parseFloat(symbol.prevSell || symbol.sell || 0) 
                              ? '0 0 8px rgba(16, 185, 129, 0.4)' 
                              : '0 0 8px rgba(244, 63, 94, 0.4)',
                          }}
                        >
                          {bidDisplay}
                        </span>
                        
                        {/* ASK - Dynamic Color */}
                        <span 
                          style={{
                            color: parseFloat(symbol.buy || 0) >= parseFloat(symbol.prevBuy || symbol.buy || 0) ? '#10B981' : '#F43F5E',
                            fontSize: '1rem',
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', 'Consolas', monospace",
                            width: '85px',
                            textAlign: 'right',
                            letterSpacing: '-0.02em',
                            textShadow: parseFloat(symbol.buy || 0) >= parseFloat(symbol.prevBuy || symbol.buy || 0) 
                              ? '0 0 8px rgba(16, 185, 129, 0.4)' 
                              : '0 0 8px rgba(244, 63, 94, 0.4)',
                          }}
                        >
                          {askDisplay}
                        </span>
                      </div>
                    </div>
                  </div>
                  
                  {/* Desktop Layout - Grid */}
                  <div className="hidden sm:contents">
                  {/* SYMBOLS Column - Typography */}
                  <div className="flex items-center min-w-0 relative z-10">
                      <div className="overflow-hidden w-full" style={{ 
                      fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                      textRendering: 'optimizeLegibility',
                    }}>
                        <div className="flex items-center gap-2 flex-wrap">
                        <span 
                            className="text-lg text-white font-bold"
                          style={{
                            color: '#FFFFFF',
                            fontWeight: 700,
                            fontSize: '1.125rem',
                            fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                            textRendering: 'optimizeLegibility',
                          }}
                        >
                          {symbolDisplay}
                        </span>
                        {formattedDate && (
                          <span 
                              className="text-xs px-2 py-0.5 rounded-full transition-all duration-200"
                            style={{
                              background: '#1A3C6B',
                              color: '#FFFFFF',
                              fontWeight: 500,
                              fontSize: '0.75rem',
                              boxShadow: 'inset 0 1px 2px rgba(0, 0, 0, 0.4), inset 0 -1px 1px rgba(255, 255, 255, 0.1)',
                              fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                              textRendering: 'optimizeLegibility',
                            }}
                          >
                            {formattedDate}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <span className="text-xs" style={{ 
                          fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                          fontWeight: 500,
                          color: '#94A3B8',
                          fontSize: '0.75rem',
                          textRendering: 'optimizeLegibility',
                        }}>{symbol.ExchangeType}</span>
                        <span className="text-xs" style={{ 
                          fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                          fontWeight: 500,
                          color: '#94A3B8',
                          fontSize: '0.75rem',
                          textRendering: 'optimizeLegibility',
                        }}>Lot: {symbol.Lotsize}</span>
                      </div>
                    </div>
                  </div>
                  
                    {/* BID Column - Dynamic Color */}
                  <div className="text-center flex items-center justify-center relative z-10">
                      <span 
                        style={{
                          color: parseFloat(symbol.sell || 0) >= parseFloat(symbol.prevSell || symbol.sell || 0) ? '#10B981' : '#F43F5E',
                          fontSize: '1.1rem',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', 'Consolas', monospace",
                          letterSpacing: '-0.02em',
                          textShadow: parseFloat(symbol.sell || 0) >= parseFloat(symbol.prevSell || symbol.sell || 0) 
                            ? '0 0 10px rgba(16, 185, 129, 0.3)' 
                            : '0 0 10px rgba(244, 63, 94, 0.3)',
                        }}
                      >
                        {bidDisplay}
                      </span>
                  </div>
                  
                    {/* ASK Column - Dynamic Color */}
                  <div className="text-center flex items-center justify-center relative z-10">
                      <span 
                        style={{
                          color: parseFloat(symbol.buy || 0) >= parseFloat(symbol.prevBuy || symbol.buy || 0) ? '#10B981' : '#F43F5E',
                          fontSize: '1.1rem',
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', 'Consolas', monospace",
                          letterSpacing: '-0.02em',
                          textShadow: parseFloat(symbol.buy || 0) >= parseFloat(symbol.prevBuy || symbol.buy || 0) 
                            ? '0 0 10px rgba(16, 185, 129, 0.3)' 
                            : '0 0 10px rgba(244, 63, 94, 0.3)',
                        }}
                      >
                        {askDisplay}
                      </span>
                  </div>
                  
                  {/* LTP Column - Numbers */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                    <span className="text-base whitespace-nowrap truncate font-bold" style={{ 
                      fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                      fontWeight: 700,
                      fontSize: '1rem',
                      color: '#FFFFFF',
                      letterSpacing: '-0.01em',
                      fontVariantNumeric: 'tabular-nums',
                      textRendering: 'optimizeLegibility',
                    }}>
                      {ltpDisplay}
                    </span>
                  </div>
                  
                  {/* CHG Column - Plain Text */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                      <span className="text-base whitespace-nowrap font-bold" style={{ 
                        fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                        color: parseFloat(symbol.chg || 0) >= 0 ? '#22C55E' : '#EF4444',
                        fontSize: '1rem',
                        letterSpacing: '-0.01em',
                        fontVariantNumeric: 'tabular-nums',
                        textRendering: 'optimizeLegibility',
                      }}>
                        {chgDisplay}
                      </span>
                  </div>
                  
                  {/* HIGH Column - Larger Numbers */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                    <span className="text-base whitespace-nowrap truncate font-semibold" style={{ 
                      fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                      fontWeight: 600,
                      fontSize: '1rem',
                      color: '#94A3B8',
                      letterSpacing: '-0.01em',
                      fontVariantNumeric: 'tabular-nums',
                      textRendering: 'optimizeLegibility',
                    }}>
                      {highDisplay}
                    </span>
                  </div>
                  
                  {/* LOW Column - Larger Numbers */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                    <span className="text-base whitespace-nowrap truncate font-semibold" style={{ 
                      fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                      fontWeight: 600,
                      fontSize: '1rem',
                      color: '#94A3B8',
                      letterSpacing: '-0.01em',
                      fontVariantNumeric: 'tabular-nums',
                      textRendering: 'optimizeLegibility',
                    }}>
                      {lowDisplay}
                    </span>
                  </div>
                  
                  {/* OPEN Column - Larger Numbers */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                    <span className="text-base whitespace-nowrap truncate font-semibold" style={{ 
                      fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                      fontWeight: 600,
                      fontSize: '1rem',
                      color: '#94A3B8',
                      letterSpacing: '-0.01em',
                      fontVariantNumeric: 'tabular-nums',
                      textRendering: 'optimizeLegibility',
                    }}>
                      {openDisplay}
                    </span>
                  </div>
                  
                  {/* CLOSE Column - Larger Numbers */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                    <span className="text-base whitespace-nowrap truncate font-semibold" style={{ 
                      fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                      fontWeight: 600,
                      fontSize: '1rem',
                      color: '#94A3B8',
                      letterSpacing: '-0.01em',
                      fontVariantNumeric: 'tabular-nums',
                      textRendering: 'optimizeLegibility',
                    }}>
                      {closeDisplay}
                    </span>
                  </div>
                  
                  {/* OI Column - Larger Numbers (Hidden for Crypto/Forex/Commodity) */}
                  {!isFXTab && (
                    <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                      <span className="text-base whitespace-nowrap truncate font-semibold" style={{ 
                        fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                        fontWeight: 600,
                        fontSize: '1rem',
                        color: '#94A3B8',
                        letterSpacing: '-0.01em',
                        fontVariantNumeric: 'tabular-nums',
                        textRendering: 'optimizeLegibility',
                      }}>
                        {oiDisplay}
                      </span>
                    </div>
                  )}
                  
                  {/* VOLUME Column - Larger Numbers */}
                  <div className="hidden sm:flex text-center items-center justify-center relative z-10">
                      <span className="text-base whitespace-nowrap truncate font-bold" style={{ 
                        fontFamily: "'SF Mono', 'Consolas', 'Monaco', 'Courier New', monospace",
                        fontWeight: 700,
                        fontSize: '1rem',
                        color: '#FFFFFF',
                        letterSpacing: '-0.01em',
                        fontVariantNumeric: 'tabular-nums',
                        textRendering: 'optimizeLegibility',
                      }}>
                        {volumeDisplay}
                      </span>
                  </div>
                  </div>
                </div>
              );
            })}
                </div>
            </div>
            
             {/* Mobile Only: Clean Professional List - Matching Reference Design */}
             <div className="sm:hidden pb-0">
              {/* Header Row - Sticky */}
              <div 
                className="flex items-center justify-between sticky top-0 z-20"
                style={{
                  padding: '12px 12px 12px 14px',
                  borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                  background: 'rgba(15, 23, 42, 0.98)',
                  backdropFilter: 'blur(20px)',
                }}
              >
                <div 
                  style={{
                    fontSize: '0.75rem',
                    color: 'rgba(148, 163, 184, 0.7)',
                    textTransform: 'uppercase',
                    letterSpacing: '0.06em',
                    fontWeight: 600,
                  }}
                >
                  Symbol
                </div>
                <div className="flex" style={{ gap: '16px' }}>
                  <div 
                    style={{
                      fontSize: '0.65rem',
                      color: 'rgba(148, 163, 184, 0.8)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      fontWeight: 600,
                      width: '85px',
                      textAlign: 'center',
                    }}
                  >
                    Bid
                  </div>
                  <div 
                    style={{
                      fontSize: '0.65rem',
                      color: 'rgba(148, 163, 184, 0.8)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.08em',
                      fontWeight: 600,
                      width: '85px',
                      textAlign: 'center',
                    }}
                  >
                    Ask
                  </div>
                </div>
              </div>
            {filteredSymbols.map((symbol) => {
              // Check if this is a Crypto/Forex/Commodity tab (FX tabs)
              const isFXTab = ['CRYPTO', 'FOREX', 'COMMODITY'].includes(activeTab);
              
              // Calculate change value and percentage
              let changeValue = 0;
              let changePercent = '0.00';
              let ltpValue = 0;
              
              if (isFXTab) {
                const ltpUSD = parseFloat(symbol.ltpUSD || 0);
                const closeINR = parseFloat(symbol.close || 0);
                const storedCloseUSD = parseFloat(symbol.closeUSD || 0);
                const closeUSD = storedCloseUSD > 0 ? storedCloseUSD : (closeINR > 0 && usdToInrRate > 0 ? closeINR / usdToInrRate : 0);
                ltpValue = ltpUSD;
                // Calculate day's change: LTP - Close (in USD)
                changeValue = (ltpUSD > 0 && closeUSD > 0) ? (ltpUSD - closeUSD) : 0;
                
                if (closeUSD > 0 && ltpUSD > 0) {
                  const pct = ((ltpUSD - closeUSD) / closeUSD) * 100;
                  if (Math.abs(pct) <= 15) {
                    changePercent = pct.toFixed(2);
                  }
                }
              } else {
                ltpValue = parseFloat(symbol.ltp || 0);
                const closePrice = parseFloat(symbol.close || 0);
                changeValue = parseFloat(symbol.chg || 0);
                
                if (closePrice > 0 && ltpValue > 0) {
                  const pct = ((ltpValue - closePrice) / closePrice) * 100;
                  if (Math.abs(pct) <= 15) {
                    changePercent = pct.toFixed(2);
                  }
                }
              }
              
              const isPositive = parseFloat(changePercent) >= 0;
              
              // Format prices based on exchange type
              let bidDisplay, askDisplay, lowDisplay, highDisplay;
              const symbolNameParts = symbol.SymbolName?.split('_') || [];
              const symbolDisplay = formatSymbolWithSlash(symbolNameParts[0] || 'N/A', symbol.ExchangeType || activeTab);
              
              // Extract and format date/time for display
              const showDate = ['MCX', 'NSE', 'OPT'].includes(activeTab);
              const datePart = showDate && symbolNameParts.length > 1 ? symbolNameParts[1] : null;
              const formattedDate = datePart ? parseAndFormatDate(datePart) : null;
              
              // Get current time for display (like 16:40:43)
              const now = new Date();
              const timeDisplay = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;
              
              if (isFXTab) {
                const exchangeType = symbol.ExchangeType || activeTab;
                const symbolName = symbol.SymbolName || '';
                const bidPrice = parseFloat(symbol.sellUSD || symbol.sell || 0);
                const askPrice = parseFloat(symbol.buyUSD || symbol.buy || 0);
                const lowPrice = parseFloat(symbol.lowUSD || symbol.low || 0); // Use lowUSD for FX symbols
                const highPrice = parseFloat(symbol.highUSD || symbol.high || 0); // Use highUSD for FX symbols
                bidDisplay = bidPrice > 0 ? formatFXPrice(bidPrice, exchangeType, symbolName) : '-';
                askDisplay = askPrice > 0 ? formatFXPrice(askPrice, exchangeType, symbolName) : '-';
                lowDisplay = lowPrice > 0 ? formatFXPrice(lowPrice, exchangeType, symbolName) : '-';
                highDisplay = highPrice > 0 ? formatFXPrice(highPrice, exchangeType, symbolName) : '-';
              } else {
                const bidPrice = parseFloat(symbol.sell || 0);
                const askPrice = parseFloat(symbol.buy || 0);
                const lowPrice = parseFloat(symbol.low || 0);
                const highPrice = parseFloat(symbol.high || 0);
                bidDisplay = bidPrice > 0 ? bidPrice.toString() : '-';
                askDisplay = askPrice > 0 ? askPrice.toString() : '-';
                lowDisplay = lowPrice > 0 ? lowPrice.toString() : '-';
                highDisplay = highPrice > 0 ? highPrice.toString() : '-';
              }
              
              // Format change display with sign
              const changeDisplay = (() => {
                if (changeValue === 0) return '0';
                if (isFXTab) {
                  const exchangeType = symbol.ExchangeType || activeTab;
                  const symbolName = symbol.SymbolName || '';
                  return (changeValue > 0 ? '+' : '') + formatFXPrice(changeValue, exchangeType, symbolName);
                }
                return (changeValue > 0 ? '+' : '') + Math.abs(changeValue).toFixed(0);
              })();
              
              return (
                <div
                  key={symbol.SymbolToken}
                  className="cursor-pointer touch-manipulation transition-all duration-150 active:bg-white/5"
                  onClick={() => handleSymbolClick(symbol)}
                  style={{
                    borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
                    padding: '14px 12px 14px 14px',
                    minHeight: '70px',
                  }}
                >
                  <div className="flex items-center justify-between">
                    {/* Left Section: Symbol, Exchange, Lot, Date */}
                    {(() => {
                      // If symbol is long (>12 chars), move date to second line
                      const isLongSymbol = symbolDisplay.length > 12;
                      return (
                        <div className="flex-1 min-w-0 pr-4">
                          {/* Symbol Name with Date (only if short symbol) */}
                          <div className="flex items-center gap-2">
                            <span 
                              className="font-bold text-white"
                              style={{
                                fontSize: '0.95rem',
                                letterSpacing: '-0.01em',
                                lineHeight: 1.3,
                              }}
                            >
                              {symbolDisplay}
                            </span>
                            {formattedDate && !isLongSymbol && (
                              <span 
                                style={{
                                  fontSize: '0.7rem',
                                  color: 'rgba(96, 165, 250, 0.9)',
                                  fontWeight: 500,
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {formattedDate}
                              </span>
                            )}
                          </div>
                          
                          {/* Exchange, Lot Info, and Date (only if long symbol) */}
                          <div 
                            className="flex items-center gap-2 mt-1"
                            style={{
                              fontSize: '0.75rem',
                              color: 'rgba(148, 163, 184, 0.7)',
                            }}
                          >
                            <span>{symbol.ExchangeType || activeTab}</span>
                            <span style={{ color: 'rgba(148, 163, 184, 0.4)' }}>•</span>
                            <span>Lot: {symbol.Lotsize || 1}</span>
                            {formattedDate && isLongSymbol && (
                              <>
                                <span style={{ color: 'rgba(148, 163, 184, 0.4)' }}>•</span>
                                <span style={{ color: 'rgba(96, 165, 250, 0.9)', fontWeight: 500 }}>
                                  {formattedDate}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                    
                    {/* Right Section: Two Price Values - Dynamic Colors */}
                    <div className="flex flex-shrink-0" style={{ gap: '16px' }}>
                      {/* BID - Dynamic Color */}
                      <div style={{ width: '85px', textAlign: 'center' }}>
                        <span 
                          style={{
                            color: parseFloat(symbol.sell || 0) >= parseFloat(symbol.prevSell || symbol.sell || 0) ? '#10B981' : '#F43F5E',
                            fontSize: '1rem',
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', 'Consolas', monospace",
                            letterSpacing: '-0.02em',
                            textShadow: parseFloat(symbol.sell || 0) >= parseFloat(symbol.prevSell || symbol.sell || 0) 
                              ? '0 0 6px rgba(16, 185, 129, 0.35)' 
                              : '0 0 6px rgba(244, 63, 94, 0.35)',
                          }}
                        >
                          {bidDisplay}
                        </span>
                      </div>
                      
                      {/* ASK - Dynamic Color */}
                      <div style={{ width: '85px', textAlign: 'center' }}>
                        <span 
                          style={{
                            color: parseFloat(symbol.buy || 0) >= parseFloat(symbol.prevBuy || symbol.buy || 0) ? '#10B981' : '#F43F5E',
                            fontSize: '1rem',
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            fontFamily: "'JetBrains Mono', 'Fira Code', 'SF Mono', 'Consolas', monospace",
                            letterSpacing: '-0.02em',
                            textShadow: parseFloat(symbol.buy || 0) >= parseFloat(symbol.prevBuy || symbol.buy || 0) 
                              ? '0 0 6px rgba(16, 185, 129, 0.35)' 
                              : '0 0 6px rgba(244, 63, 94, 0.35)',
                          }}
                        >
                          {askDisplay}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          </>
        ) : currentSymbols.length > 0 ? (
          <div className="flex flex-col items-center justify-center py-12 sm:py-16 text-center px-4 mt-8">
            <div className="relative mb-4 sm:mb-6">
              <div className="absolute inset-0 bg-gradient-to-r from-blue-500/30 to-cyan-500/30 rounded-full blur-3xl"></div>
              <div 
                className="relative backdrop-blur-[20px] rounded-full p-4 sm:p-5 border"
                style={{
                  background: 'rgba(20, 25, 35, 0.4)',
                  borderColor: 'rgba(255, 255, 255, 0.1)',
                  boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.37)',
                }}
              >
                <Search className="w-10 h-10 sm:w-12 sm:h-12 text-slate-400" />
              </div>
            </div>
            <h3 className="text-xl sm:text-2xl font-bold mb-2" style={{ fontFamily: 'system-ui, -apple-system, sans-serif', background: 'linear-gradient(180deg, #FFFFFF 0%, #BCCCDC 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>
              No symbols found
            </h3>
            <p className="text-slate-400 text-sm mb-6 sm:mb-8 max-w-sm leading-relaxed px-2" style={{ fontFamily: 'system-ui, -apple-system, sans-serif' }}>
              No symbols match your search "<span className="font-semibold text-white">{filterQuery}</span>"
            </p>
            <button
              onClick={() => setFilterQuery('')}
              className="px-6 sm:px-8 py-3 rounded-xl font-semibold text-sm transition-all duration-200 touch-manipulation"
              style={{
                background: 'linear-gradient(135deg, rgba(59, 130, 246, 1), rgba(6, 182, 212, 1))',
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)',
                color: 'white',
                fontFamily: 'system-ui, -apple-system, sans-serif',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.4), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.3)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)';
              }}
            >
              Clear Search
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-12 sm:py-16 text-center px-4 mt-8">
            <div className="relative mb-4 sm:mb-6">
              <div className="absolute inset-0 bg-gradient-to-r from-blue-500/30 to-cyan-500/30 rounded-full blur-3xl"></div>
              <div 
                className="relative backdrop-blur-[20px] rounded-full p-4 sm:p-5 border"
                style={{
                  background: 'rgba(20, 25, 35, 0.4)',
                  borderColor: 'rgba(255, 255, 255, 0.1)',
                  boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.37)',
                }}
              >
                <TrendingUp className="w-10 h-10 sm:w-12 sm:h-12 text-slate-400" />
              </div>
            </div>
            <h3 className="text-xl sm:text-2xl font-bold mb-2" style={{ fontFamily: 'system-ui, -apple-system, sans-serif', background: 'linear-gradient(180deg, #FFFFFF 0%, #BCCCDC 100%)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text' }}>
              No symbols in watchlist
            </h3>
            <p className="text-slate-400 text-sm mb-6 sm:mb-8 max-w-sm leading-relaxed px-2" style={{ fontFamily: 'system-ui, -apple-system, sans-serif' }}>
              Add symbols to your <span className="font-semibold text-white">{activeTab}</span> watchlist to start tracking live market data and prices
            </p>
            <button
              onClick={handleSearchModalOpen}
              className="px-6 sm:px-8 py-3 rounded-xl font-semibold text-sm transition-all duration-200 touch-manipulation"
              style={{
                background: 'linear-gradient(135deg, rgba(59, 130, 246, 1), rgba(6, 182, 212, 1))',
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)',
                color: 'white',
                fontFamily: 'system-ui, -apple-system, sans-serif',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.4), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.3)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)';
              }}
            >
              Add Symbols
            </button>
          </div>
        )}
      </div>

      {/* Search Modal - Premium Glassmorphism */}
      {showSearchModal && (
        <>
        <style>{`
          .modal-scrollbar::-webkit-scrollbar {
            width: 6px;
          }
          .modal-scrollbar::-webkit-scrollbar-track {
            background: transparent;
          }
          .modal-scrollbar::-webkit-scrollbar-thumb {
            background: rgba(100, 116, 139, 0.5);
            border-radius: 3px;
          }
          .modal-scrollbar::-webkit-scrollbar-thumb:hover {
            background: rgba(100, 116, 139, 0.7);
          }
        `}</style>
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4 pb-24 sm:p-6 sm:pb-24">
          <div 
            className="rounded-2xl p-4 sm:p-6 w-full max-w-lg max-h-[80vh] sm:max-h-[85vh] flex flex-col shadow-2xl backdrop-blur-[20px] relative"
            style={{
              background: 'rgba(20, 25, 35, 0.6)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5), inset 0 1px 0 0 rgba(255, 255, 255, 0.1)',
            }}
          >
            {/* Noise Texture Overlay */}
            <div 
              className="absolute inset-0 pointer-events-none rounded-2xl"
              style={{
                backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noiseFilter'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noiseFilter)' opacity='1'/%3E%3C/svg%3E")`,
                opacity: 0.03,
                mixBlendMode: 'overlay',
                borderRadius: '1rem',
              }}
            ></div>
            {/* Inner highlight */}
            <div 
              className="absolute top-0 left-0 right-0 h-[1px] pointer-events-none rounded-t-2xl"
              style={{
                background: 'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.1) 50%, transparent 100%)',
              }}
            ></div>
            <div className="flex justify-between items-center mb-4 sm:mb-5 relative z-10">
              <div className="flex-1 min-w-0 pr-2">
                <h3 
                  className="text-xl sm:text-2xl font-bold mb-1"
                  style={{
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    background: 'linear-gradient(180deg, #FFFFFF 0%, #BCCCDC 100%)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    backgroundClip: 'text',
                    textRendering: 'optimizeLegibility',
                  }}
                >
                  Search & Add Symbol
                </h3>
                <p className="text-xs sm:text-sm text-slate-400 hidden sm:block" style={{ 
                  fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                  textRendering: 'optimizeLegibility',
                }}>Find and add symbols to your watchlist</p>
              </div>
              <button
                onClick={() => {
                  setShowSearchModal(false);
                  setSearchQuery('');
                  setSearchResults([]);
                  setAllSuggestions([]);
                }}
                className="text-slate-400 hover:text-white transition-all p-2 rounded-xl flex-shrink-0 touch-manipulation relative z-10"
                style={{
                  background: 'rgba(255, 255, 255, 0.05)',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="mb-4 sm:mb-5 relative z-10">
              <div className="relative">
                <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search symbol..."
                  value={searchQuery}
                  onChange={handleSearchChange}
                  className="w-full pl-11 pr-4 py-3 rounded-xl text-sm text-white focus:outline-none transition-all backdrop-blur-xl"
                  style={{
                    background: 'rgba(20, 25, 35, 0.4)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 2px 0px rgba(0, 0, 0, 0.3)',
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    fontWeight: 400,
                    textRendering: 'optimizeLegibility',
                  }}
                  placeholderStyle={{
                    color: 'rgba(200, 200, 200, 0.6)',
                    fontWeight: 300,
                  }}
                  onFocus={(e) => {
                    e.target.style.border = '1px solid rgba(59, 130, 246, 0.5)';
                    e.target.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.4), inset 0px 1px 2px 0px rgba(0, 0, 0, 0.3)';
                  }}
                  onBlur={(e) => {
                    e.target.style.border = '1px solid rgba(255, 255, 255, 0.1)';
                    e.target.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 2px 0px rgba(0, 0, 0, 0.3)';
                  }}
                />
              </div>
              {searchResults.length > 0 && (
                <button
                  onClick={handleSelectAll}
                  className="mt-3 w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white transition-all duration-200 touch-manipulation"
                  style={{
                    background: 'linear-gradient(135deg, rgba(6, 182, 212, 1), rgba(59, 130, 246, 1))',
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)',
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.4), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.3)';
                    e.currentTarget.style.transform = 'translateY(-1px)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  Select All
                </button>
              )}
            </div>
            
            <div 
              className="flex-1 overflow-y-auto -mx-2 px-2 relative z-10 modal-scrollbar"
              style={{
                scrollbarWidth: 'thin',
                scrollbarColor: 'rgba(100, 116, 139, 0.5) transparent',
              }}
            >
              {modalLoading ? (
                renderModalLoader('Loading suggestions', 'Curating the best matches')
              ) : searchLoading ? (
                renderModalLoader('Searching', 'Looking across all instruments')
              ) : searchResults.length > 0 ? (
                <div className="space-y-2">
                  {searchResults.map((symbol) => {
                    const isSelected = selectedTokens.has(symbol.instrument_token.toString());
                    const symbolParts = symbol.tradingsymbol?.split('_') || [symbol.name];
                    
                    return (
                      <div
                        key={symbol.instrument_token}
                        className={`flex items-center justify-between p-3 sm:p-4 rounded-xl border cursor-pointer transition-all duration-200 touch-manipulation ${
                          isSelected 
                            ? '' 
                            : ''
                        }`}
                        onClick={() => handleSymbolSelect(symbol)}
                        style={{
                          background: isSelected 
                            ? 'linear-gradient(135deg, rgba(34, 197, 94, 0.15), rgba(6, 182, 212, 0.1))'
                            : 'rgba(20, 25, 35, 0.4)',
                          border: isSelected 
                            ? '1px solid rgba(34, 197, 94, 0.3)'
                            : '1px solid rgba(255, 255, 255, 0.1)',
                          boxShadow: isSelected 
                            ? '0 0 20px rgba(34, 197, 94, 0.3), inset 0 1px 0 0 rgba(255, 255, 255, 0.1)'
                            : 'inset 0 1px 0 0 rgba(255, 255, 255, 0.05)',
                          fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                          textRendering: 'optimizeLegibility',
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) {
                            e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
                            e.currentTarget.style.boxShadow = 'inset 0 1px 0 0 rgba(255, 255, 255, 0.05)';
                          }
                        }}
                        onMouseLeave={(e) => {
                          if (!isSelected) {
                            e.currentTarget.style.background = 'rgba(20, 25, 35, 0.4)';
                            e.currentTarget.style.boxShadow = 'inset 0 1px 0 0 rgba(255, 255, 255, 0.05)';
                          }
                        }}
                      >
                        <div className="flex-1 min-w-0 pr-2">
                          <div className="text-white font-bold text-sm truncate" style={{ 
                            fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                            fontWeight: 700,
                            textRendering: 'optimizeLegibility',
                          }}>
                            {symbolParts[0] || symbol.name}
                          </div>
                          <div className="flex items-center gap-2 flex-wrap mt-1">
                            {symbolParts[1] && (
                              <span 
                                className="text-xs px-2 py-0.5 rounded-full"
                                style={{
                                  background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(6, 182, 212, 0.2))',
                                  border: '1px solid rgba(59, 130, 246, 0.3)',
                                  color: '#60A5FA',
                                  fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                                  fontWeight: 500,
                                  textRendering: 'optimizeLegibility',
                                }}
                              >
                                {symbolParts[1]}
                              </span>
                            )}
                            <span className="text-xs text-slate-400" style={{ 
                              fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                              fontWeight: 400,
                              textRendering: 'optimizeLegibility',
                            }}>
                              Lot: <span className="font-semibold text-slate-300">{symbol.lot_size}</span>
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center ml-2 flex-shrink-0">
                          {isSelected ? (
                            <div 
                              className="flex items-center text-emerald-400 space-x-2 px-3 py-1.5 rounded-xl"
                              style={{
                                background: 'linear-gradient(135deg, rgba(34, 197, 94, 0.2), rgba(6, 182, 212, 0.2))',
                                border: '1px solid rgba(34, 197, 94, 0.3)',
                                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
                              }}
                            >
                              <Check className="w-4 h-4" />
                              <span className="text-xs font-semibold hidden sm:inline">Added</span>
                            </div>
                          ) : (
                            <div 
                              className="p-2 rounded-xl transition-all duration-200"
                              style={{
                                background: 'linear-gradient(135deg, rgba(6, 182, 212, 1), rgba(59, 130, 246, 1))',
                                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)',
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.4), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.3)';
                                e.currentTarget.style.transform = 'scale(1.1)';
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.3), inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)';
                                e.currentTarget.style.transform = 'scale(1)';
                              }}
                            >
                              <Plus className="w-4 h-4 text-white" />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : searchQuery.length >= 2 ? (
                <div className="text-center py-16">
                  <div className="text-slate-400 text-sm mb-2" style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}>No symbols found for</div>
                  <div className="text-white font-bold text-base mb-3" style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}>"{searchQuery}"</div>
                  <div className="text-slate-400 text-xs" style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}>Try a different search term</div>
                </div>
              ) : (
                <div className="text-center py-16">
                  <div className="text-slate-400 text-sm mb-2" style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}>Popular symbols for</div>
                  <div className="text-white font-bold text-base mb-3" style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}>{activeTab}</div>
                  <div className="text-slate-400 text-xs" style={{ 
                    fontFamily: "'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
                    textRendering: 'optimizeLegibility',
                  }}>Start typing to search</div>
                </div>
              )}
            </div>
          </div>
        </div>
        </>
      )}

      {/* Premium Custom Styles */}
      <style>{`
        /* Import Inter and JetBrains Mono Fonts */
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap');
        @import url('https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600;700&display=swap');
        
        /* Global Typography System */
        * {
          font-family: 'Inter', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol';
          text-rendering: optimizeLegibility;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        
        /* Premium Grid Overlay - Ultra-Fine with Parallax/Shimmer Animation */
        @keyframes gridParallax {
          0% {
            background-position: 0 0;
            opacity: 0.25;
          }
          50% {
            opacity: 0.3;
          }
          100% {
            background-position: 50px 50px;
            opacity: 0.25;
          }
        }
        
        .premium-grid-overlay {
          animation: gridParallax 40s linear infinite;
        }
        
        
        /* Ultra-Minimalist Scrollbar - Responsive */
        .premium-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        
        .premium-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        
        .premium-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(150, 160, 180, 0.3);
          border-radius: 2px;
        }
        
        .premium-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(74, 144, 226, 0.6);
        }
        
        /* Firefox scrollbar */
        .premium-scrollbar {
          scrollbar-width: thin;
          scrollbar-color: rgba(150, 160, 180, 0.3) transparent;
        }
        
        /* Smooth scrolling */
        .premium-scrollbar {
          scroll-behavior: smooth;
          -webkit-overflow-scrolling: touch;
          overscroll-behavior: contain;
        }
        
        /* Prevent layout shifts during scroll */
        .premium-scrollbar * {
          will-change: auto;
        }
        
        /* Underline animation */
        @keyframes slideIn {
          from {
            transform: scaleX(0);
            opacity: 0;
          }
          to {
            transform: scaleX(1);
            opacity: 1;
          }
        }
        
        /* Smooth touch interactions */
        @media (max-width: 640px) {
          * {
            -webkit-tap-highlight-color: transparent;
          }
        }
      `}</style>
    </div>
  </>
);
};

export default MarketWatch;