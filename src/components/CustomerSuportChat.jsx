import React, { useEffect, useRef, useState } from 'react'
import Pusher from 'pusher-js'
import axios from 'axios'
import { Send, Smile, Paperclip } from 'lucide-react'

/**
 * Standalone Chat Component
 * 
 * Usage:
 * <AppChatComponent customerId={123} />
 * 
 * Props:
 * - customerId (number, required): The customer ID to chat as
 * - className (string, optional): Additional CSS classes for the container
 * - apiBaseUrl (string, optional): Backend API base URL (defaults to env or fallback)
 * - pusherKey (string, optional): Pusher key (defaults to env or can be passed)
 * - pusherCluster (string, optional): Pusher cluster (defaults to env or 'mt1')
 */
export default function AppChatComponent({ 
  customerId, 
  className = '',
  apiBaseUrl,
  pusherKey,
  pusherCluster,
  active = true, // allow parent to toggle visibility without unmount; triggers reload on reopen
}) {
  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [agent, setAgent] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const messagesEndRef = useRef(null)
  const pusherRef = useRef(null)
  const channelRef = useRef(null)

  // API configuration
  const baseURL = apiBaseUrl || import.meta.env?.VITE_BACKEND_BASE_URL || 'https://hrm.twmresearchalert.com/'
  const pusherAppKey = pusherKey || import.meta.env?.VITE_PUSHER_KEY || 'a85a8d585c3584c6a92b'
  const pusherAppCluster = pusherCluster || import.meta.env?.VITE_PUSHER_CLUSTER || 'ap2'

  // Create axios instance
  const api = axios.create({
    baseURL,
    headers: { 'Content-Type': 'application/json' },
    timeout: 10000
  })

  // API functions
  const getMessages = async (customer_id) => {
    return api.get(`/getMessages.php`, { params: { customer_id } }).then(r => r.data)
  }

  const sendMessageAPI = async (payload) => {
    // Customer messages are 'incoming' from backend perspective
    const enhancedPayload = {
      ...payload,
      type: 'incoming',
      sender: 'customer'
    }
    return api.post('/sendMessage.php', enhancedPayload).then(r => r.data)
  }

  const getAssignedAgent = async (customer_id) => {
    return api.get(`/getAssignedAgent.php`, { params: { customer_id } }).then(r => r.data)
  }

  // Scroll to bottom helper
  const scrollToBottom = () => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }

  // Format timestamp
  const formatTime = (timestamp) => {
    if (!timestamp) return ''
    const date = new Date(timestamp)
    let hours = date.getHours()
    const minutes = date.getMinutes()
    const ampm = hours >= 12 ? 'pm' : 'am'
    hours = hours % 12
    hours = hours || 12
    const minutesStr = minutes < 10 ? '0' + minutes : minutes
    return `${hours}:${minutesStr} ${ampm}`
  }

  // Load message history and agent info
  useEffect(() => {
    if (!active) return

    if (!customerId) {
      setError('Customer ID is required')
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    setMessages([])
    setAgent(null)

    let mounted = true

    async function load() {
      try {
        // Load messages
        const res = await getMessages(customerId)
        if (res.status === 'success' && mounted) {
          setMessages(res.messages || [])
          setTimeout(scrollToBottom, 50)
        }

        // Load agent info
        if (mounted) {
          try {
            const ag = await getAssignedAgent(customerId)
            if (ag.status === 'success' && ag.agent && mounted) {
              setAgent(ag.agent)
            }
          } catch (err) {
            console.warn('Could not fetch agent details', err)
          }
        }
      } catch (err) {
        console.error('Failed to load messages', err)
        if (mounted) {
          setError('Failed to load chat. Please refresh the page.')
        }
      } finally {
        if (mounted) {
          setLoading(false)
        }
      }
    }

    load()

    return () => { mounted = false }
  }, [customerId, active])

  // Subscribe to Pusher for real-time updates
  useEffect(() => {
    if (!active || !customerId || !pusherAppKey) {
      if (!pusherAppKey) {
        console.warn('Pusher key not configured - real-time updates will not work')
      }
      return
    }

    console.log('Initializing Pusher connection...')
    const pusher = new Pusher(pusherAppKey, { 
      cluster: pusherAppCluster, 
      forceTLS: true 
    })
    pusherRef.current = pusher

    const channelName = `chat_channel_${customerId}`
    console.log('Subscribing to channel:', channelName)
    const channel = pusher.subscribe(channelName)
    channelRef.current = channel

    const handler = (payload) => {
      console.log('Pusher received:', payload)

      // Append payload to messages with ID-based deduplication
      setMessages((prev) => {
        if (payload.id) {
          const exists = prev.some(msg => msg.id && msg.id === payload.id)
          if (exists) {
            console.log('Duplicate ID detected, skipping:', payload.id)
            return prev
          }
        }
        console.log('Adding new message')
        return [...prev, payload]
      })
      setTimeout(scrollToBottom, 50)
    }

    channel.bind('new_message', handler)

    return () => {
      console.log('Cleaning up Pusher connection...')
      if (channel) {
        channel.unbind('new_message')
        pusher.unsubscribe(channelName)
      }
      if (pusher) {
        pusher.disconnect()
      }
    }
  }, [customerId, pusherAppKey, pusherAppCluster])

  // Send message handler
  const handleSend = async () => {
    if (!text.trim() || !customerId) return

    const messageText = text.trim()
    setText('') // Clear input immediately for better UX

    const payload = {
      customer_id: Number(customerId),
      message: messageText
    }

    try {
      const res = await sendMessageAPI(payload)
      if (res.status === 'success') {
        // Message will appear via Pusher, no need to add optimistically
        console.log('Message sent successfully')
      } else {
        console.error('Send failed', res)
        setText(messageText) // Restore text on failure
        setError('Failed to send message. Please try again.')
      }
    } catch (err) {
      console.error('Send error', err)
      setText(messageText) // Restore text on error
      setError('Failed to send message. Please check your connection.')
    }
  }

  // Enter key to send
  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  // Show error state if customerId is not provided
  if (!customerId) {
    return (
      <div className={`flex flex-col items-center justify-center p-8 bg-slate-50 rounded-lg border border-slate-200 ${className}`}>
        <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
          </svg>
        </div>
        <p className="text-slate-600 font-medium">Customer ID is required</p>
        <p className="text-sm text-slate-400 mt-1">Please provide customerId as a prop</p>
      </div>
    )
  }

  // Show loading state
  if (loading) {
    return (
      <div className={`flex flex-col items-center justify-center p-8 bg-app-bg text-app-text-primary ${className}`}>
        <div className="w-8 h-8 border-4 border-app-blue border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-app-text-secondary font-medium">Loading chat...</p>
      </div>
    )
  }

  return (
    <div className={`flex flex-col h-full bg-app-bg text-app-text-primary overflow-hidden ${className}`}>
      {/* Header */}
      <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-app-border bg-app-surface flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-gradient-to-tr from-blue-500 to-indigo-500 flex items-center justify-center text-white font-bold shadow-md">
            {agent?.username ? agent.username.charAt(0).toUpperCase() : 'A'}
          </div>
          <div>
            <div className="font-semibold text-app-text-primary leading-tight text-sm sm:text-base">
              {agent?.username ? agent.username : `Agent #${agent?.id ?? '...'}`}
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="w-2 h-2 bg-app-green rounded-full animate-pulse"></span>
              <span className="text-[11px] font-medium text-app-text-secondary">Online</span>
            </div>
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="px-4 sm:px-6 py-2 bg-app-red/10 border-b border-app-red/40">
          <p className="text-xs sm:text-sm text-app-red">{error}</p>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 bg-app-bg scroll-smooth">
        <div className="max-w-3xl mx-auto">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center h-48 sm:h-64 text-center">
              <div className="w-14 h-14 bg-app-surface rounded-full flex items-center justify-center mb-4 border border-app-border">
                <Smile size={28} className="text-app-text-tertiary" />
              </div>
              <p className="text-app-text-secondary font-medium text-sm sm:text-base">No messages yet</p>
              <p className="text-xs sm:text-sm text-app-text-tertiary">Start the conversation!</p>
            </div>
          )}

          <div className="space-y-6 pb-4">
            {messages.map((m) => {
              // Customer messages are 'incoming' from backend perspective
              const isMine = m.type === 'incoming'

              return (
                <div
                  key={m.id ? `${m.type}-${m.id}` : `local-${Date.now()}-${Math.random()}`}
                  className={`flex w-full ${isMine ? 'justify-end' : 'justify-start'}`}
                >
                  <div className={`flex max-w-[75%] md:max-w-[60%] ${isMine ? 'flex-row-reverse' : 'flex-row'} items-end gap-2`}>
                    {!isMine && (
                      <div className="w-6 h-6 rounded-full bg-app-surface flex-shrink-0 mb-1 border border-app-border" />
                    )}

                    <div
                      className={`group relative p-3.5 px-5 rounded-2xl shadow-sm transition-all hover:shadow-lg ${
                        isMine
                          ? 'bg-app-blue text-white rounded-br-sm'
                          : 'bg-app-surface text-app-text-primary border border-app-border rounded-bl-sm'
                      }`}
                    >
                      <div className="text-[13px] sm:text-[15px] leading-relaxed break-words">{m.message}</div>
                      <div
                        className={`text-[10px] font-medium mt-1 text-right opacity-70 ${
                          isMine ? 'text-app-text-tertiary' : 'text-app-text-tertiary'
                        }`}
                      >
                        {formatTime(m.created_at)}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
            <div ref={messagesEndRef} />
          </div>
        </div>
      </div>

      {/* Input */}
      <div className="p-3 sm:p-4 bg-app-surface border-t border-app-border">
        <div className="max-w-3xl mx-auto flex items-end gap-2 bg-app-bg p-2 rounded-2xl border border-app-border focus-within:border-app-blue focus-within:ring-4 focus-within:ring-app-blue/10 transition-all shadow-sm">
          <button className="p-2 text-app-text-tertiary hover:text-app-blue hover:bg-app-surface rounded-full transition-colors self-center">
            <Paperclip size={20} />
          </button>

          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Type your message..."
            className="flex-1 bg-transparent resize-none p-2.5 focus:outline-none text-app-text-primary placeholder:text-app-text-tertiary max-h-32"
            rows={1}
            style={{ minHeight: '44px' }}
          />

          <button className="p-2 text-app-text-tertiary hover:text-app-blue hover:bg-app-surface rounded-full transition-colors self-center">
            <Smile size={20} />
          </button>

          <button
            onClick={handleSend}
            disabled={!text.trim()}
            className="p-3 bg-app-blue text-white rounded-xl hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-app-blue/40 transition-all hover:scale-105 active:scale-95 self-center"
          >
            <Send size={18} />
          </button>
        </div>
        <div className="text-center mt-2.5">
          <p className="text-[10px] text-app-text-tertiary">
            Press <kbd className="font-sans px-1 py-0.5 bg-app-surface border border-app-border rounded text-app-text-secondary">Enter</kbd> to send
          </p>
        </div>
      </div>
    </div>
  )
}

