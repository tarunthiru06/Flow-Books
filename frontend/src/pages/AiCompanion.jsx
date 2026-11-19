import React, { useState, useRef, useEffect } from 'react';

const SUGGESTIONS = [
  "Explain the themes of 1984",
  "Recommend classic sci-fi books",
  "Summarize chapter 1 of Moby Dick"
];

export default function AiCompanion() {
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isTyping]);

  const handleSend = (text) => {
    if (!text.trim()) return;
    
    // Add user message
    setMessages(prev => [...prev, { role: 'user', text }]);
    setInputValue('');
    setIsTyping(true);

    // Fake AI response delay
    setTimeout(() => {
      setMessages(prev => [...prev, { 
        role: 'ai', 
        text: "I am Folio AI. As a design prototype, I cannot actually read books for you yet, but I appreciate your excellent question! In a fully functional version, I would provide a detailed literary analysis right here." 
      }]);
      setIsTyping(false);
    }, 1200);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      handleSend(inputValue);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-7rem)] md:h-[calc(100vh-4.5rem)] w-full max-w-3xl mx-auto px-4 py-4 md:py-6">
      
      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto flex flex-col gap-5 pb-4 px-1">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-4 text-center pb-10">
            <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-2 shadow-sm border border-primary/20">
              <span className="material-symbols-outlined text-[32px]">auto_awesome</span>
            </div>
            <h2 className="font-headline-lg text-headline-lg text-on-surface">Folio AI Scholar</h2>
            <p className="font-body-md text-on-surface-variant max-w-sm">
              Your personal literary assistant. Ask me anything about books, authors, or literary history.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {messages.map((msg, idx) => (
              <div 
                key={idx} 
                className={`p-4 shadow-sm max-w-[90%] md:max-w-[80%] ${
                  msg.role === 'user' 
                    ? 'self-end bg-primary text-white rounded-2xl rounded-tr-sm' 
                    : 'self-start bg-white border border-outline-variant/10 text-on-surface rounded-2xl rounded-tl-sm'
                }`}
              >
                <p className="font-body-md leading-relaxed">{msg.text}</p>
              </div>
            ))}
            {isTyping && (
              <div className="self-start bg-white border border-outline-variant/10 px-5 py-4 rounded-2xl rounded-tl-sm shadow-sm flex items-center gap-1.5 h-14">
                <span className="w-2 h-2 rounded-full bg-primary/40 animate-bounce"></span>
                <span className="w-2 h-2 rounded-full bg-primary/60 animate-bounce" style={{ animationDelay: '150ms' }}></span>
                <span className="w-2 h-2 rounded-full bg-primary/80 animate-bounce" style={{ animationDelay: '300ms' }}></span>
              </div>
            )}
            <div ref={messagesEndRef} className="h-1" />
          </div>
        )}
      </div>

      {/* Input Area */}
      <div className="flex flex-col gap-3 pt-2 shrink-0 relative bg-surface">
        {messages.length === 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-1 justify-center">
            {SUGGESTIONS.map(sug => (
              <button 
                key={sug}
                onClick={() => handleSend(sug)}
                className="bg-white hover:bg-primary/5 text-on-surface-variant text-[13px] px-4 py-2 rounded-full transition-colors shadow-xs border border-outline-variant/30 hover:text-primary hover:border-primary/30"
              >
                {sug}
              </button>
            ))}
          </div>
        )}

        <div className="relative p-[2px] rounded-2xl shadow-sm group bg-outline-variant/40 transition-shadow duration-300 focus-within:shadow-[0_0_15px_rgba(157,62,26,0.2)]">
          {/* Spinning Conic Gradient Background (Hidden by default) */}
          <div className="absolute inset-0 rounded-2xl ai-gradient-border opacity-0 group-focus-within:opacity-100 transition-opacity duration-300 pointer-events-none z-0"></div>
          
          {/* Inner Content sitting on top */}
          <div className="relative z-10 w-full flex items-center bg-white rounded-[14px] overflow-hidden">
            <input 
              className="w-full bg-transparent py-3.5 pl-5 pr-14 text-body-md font-body-md text-on-surface placeholder:text-outline border-0 outline-none" 
              placeholder="Ask the Scholar a question..." 
              type="text" 
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <button 
              onClick={() => handleSend(inputValue)}
              disabled={!inputValue.trim()}
              className="absolute right-2 w-9 h-9 bg-primary disabled:bg-surface-container-high disabled:text-outline text-white rounded-[10px] flex items-center justify-center hover:bg-primary/90 transition-all shadow-xs disabled:shadow-none"
            >
              <span className="material-symbols-outlined text-[20px]">arrow_upward</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
