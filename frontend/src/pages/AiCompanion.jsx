import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import BookCover from '../components/BookCover';
import { useLibrary } from '../context/LibraryContext';
import { buildBookDetailUrl } from '../utils/mangaDetection';
import { API_ORIGIN } from '../config/apiBase';
import { prefetchBookOnHover, cancelBookHoverPrefetch } from '../services/api';
import {
  getAiScholarMessages,
  saveAiScholarMessages,
  clearAiScholarSession,
} from '../services/aiScholarSession';

const AI_CHAT_URL = `${API_ORIGIN}/api/ai/chat`;
const LOCAL_KEY_STORAGE = 'folio_concierge_local_api_key';

function isValidUserKey(val) {
  const s = String(val || '').trim();
  return Boolean(s) && s !== 'PASTE_YOUR_OWN_API_KEY' && !/paste[_\s-]*your[_\s-]*own/i.test(s);
}

const SUGGESTIONS = [
  'Give me books that motivate me',
  'Recommend a short classic under 200 pages',
  'Something similar to what I am currently reading',
  'Take me to a great English manga series',
];

export default function AiCompanion() {
  const navigate = useNavigate();
  const location = useLocation();
  const { savedBooks, readingBooks, completedBooks, saveBook, isSaved } = useLibrary();

  const [messages, setMessages] = useState(() => getAiScholarMessages());
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  // API key stored locally in browser storage
  const [apiKey, setApiKey] = useState(() => {
    try {
      const stored = window.localStorage.getItem(LOCAL_KEY_STORAGE) || '';
      return isValidUserKey(stored) ? stored : '';
    } catch {
      return '';
    }
  });

  const [keyDraft, setKeyDraft] = useState(() => apiKey);
  const [showKeyText, setShowKeyText] = useState(false);
  // Pop up initially whenever the user visits AI Companion and has no valid API key saved
  const [showKeyModal, setShowKeyModal] = useState(() => !isValidUserKey(apiKey));
  const [pendingPrompt, setPendingPrompt] = useState(null);

  const messagesEndRef = useRef(null);
  const initialQueryHandled = useRef(false);

  useEffect(() => {
    if (!isValidUserKey(apiKey)) {
      setShowKeyModal(true);
    }
  }, [location.key]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // Persist active AI Scholar session + temporary IA book URLs while AI Scholar remains open
  useEffect(() => {
    if (messages.length > 0) {
      saveAiScholarMessages(messages);
    }
  }, [messages]);

  const handleResetSession = () => {
    clearAiScholarSession();
    setMessages([]);
    setInputValue('');
  };

  const handleCloseScholarWindow = () => {
    clearAiScholarSession();
    setMessages([]);
    setInputValue('');
    navigate('/');
  };

  const executeToolActions = (actions = []) => {
    for (const act of actions) {
      if (!act?.book) continue;
      if (act.type === 'addToLibrary') {
        saveBook(act.book);
      } else if (act.type === 'openBook') {
        navigate(buildBookDetailUrl(act.book));
      } else if (act.type === 'startReading') {
        const type = act.book.isManga ? 'manga' : act.book.textUrl ? 'text' : 'pdf';
        const p = new URLSearchParams({ type, title: act.book.title });
        if (act.book.author) p.set('author', act.book.author);
        if (act.book.coverUrl) p.set('cover', act.book.coverUrl);
        if (act.book.pdfUrl) p.set('pdf', act.book.pdfUrl);
        if (act.book.textUrl) p.set('textUrl', act.book.textUrl);
        if (act.book.iaId) p.set('iaId', act.book.iaId);
        if (act.book.pageCount) p.set('pages', String(act.book.pageCount));
        navigate(`/read/${encodeURIComponent(act.book.olid || act.book.id)}?${p}`);
      }
    }
  };

  const sendPromptWithKey = async (prompt, keyToUse) => {
    const nextMessages = [...messages, { role: 'user', text: prompt }];
    setMessages(nextMessages);
    setInputValue('');
    setIsTyping(true);

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (isValidUserKey(keyToUse)) {
        headers['x-ai-api-key'] = keyToUse.trim();
      }

      const res = await fetch(AI_CHAT_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          messages: nextMessages,
          userLibrary: {
            savedBooks,
            readingBooks,
            completedBooks,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
      }

      if (data.needsApiKey) {
        setShowKeyModal(true);
      }

      setMessages((prev) => [
        ...prev,
        {
          role: 'ai',
          text: data.reply || 'Here are my recommendations from the Folio catalog.',
          books: data.recommendedBooks || [],
          actions: data.actions || [],
        },
      ]);

      if (Array.isArray(data.actions) && data.actions.length) {
        executeToolActions(data.actions);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'ai',
          text: `Could not complete request: ${err.message}. Please check your API key and try again.`,
          books: [],
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleSend = (text) => {
    const prompt = String(text || '').trim();
    if (!prompt || isTyping) return;

    if (!isValidUserKey(apiKey)) {
      setPendingPrompt(prompt);
      setKeyDraft('');
      setShowKeyModal(true);
      return;
    }

    sendPromptWithKey(prompt, apiKey);
  };

  const handleContinueWithKey = (e) => {
    e.preventDefault();
    const cleaned = keyDraft.trim();
    if (!isValidUserKey(cleaned)) return;

    setApiKey(cleaned);
    try {
      window.localStorage.setItem(LOCAL_KEY_STORAGE, cleaned);
    } catch {
      // ignore storage errors
    }
    setShowKeyModal(false);

    if (pendingPrompt) {
      const toRun = pendingPrompt;
      setPendingPrompt(null);
      sendPromptWithKey(toRun, cleaned);
    }
  };

  const handleOpenChangeKey = () => {
    setKeyDraft(apiKey);
    setShowKeyModal(true);
  };

  // Support initialQuery passed from Home.jsx magic search bar
  useEffect(() => {
    const initialQ = location.state?.initialQuery;
    if (initialQ && !initialQueryHandled.current) {
      initialQueryHandled.current = true;
      handleSend(initialQ);
    }
  }, [location.state]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      handleSend(inputValue);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-8.5rem)] md:h-[calc(100dvh-4.5rem)] w-full max-w-4xl mx-auto px-3.5 sm:px-4 py-3 md:py-6 gap-3 sm:gap-4 relative">
      {/* Top bar: New Chat / Close AI Scholar session + Change API Key */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {messages.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleResetSession}
                title="Clear conversation and fetch fresh books"
                className="px-3 py-1.5 rounded-full border border-outline-variant/40 bg-white hover:bg-surface-container-low text-xs font-medium text-on-surface-variant hover:text-on-surface flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px] text-primary">refresh</span>
                <span>New Chat</span>
              </button>
              <button
                type="button"
                onClick={handleCloseScholarWindow}
                title="Close AI Scholar and clear temporary book URLs"
                className="px-3 py-1.5 rounded-full border border-outline-variant/40 bg-white hover:bg-surface-container-low text-xs font-medium text-on-surface-variant hover:text-on-surface flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">close</span>
                <span>Close</span>
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleOpenChangeKey}
          className="px-3 py-1.5 rounded-full border border-outline-variant/40 bg-white hover:bg-surface-container-low text-xs font-medium text-on-surface-variant hover:text-on-surface flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-[15px] text-primary">key</span>
          <span>{isValidUserKey(apiKey) ? 'Change API Key' : 'Paste API Key'}</span>
        </button>
      </div>

      {/* MESSAGES AREA */}
      <div className="flex-1 overflow-y-auto flex flex-col gap-5 pb-4 px-1">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-4 text-center pb-6">
            <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-1 shadow-sm border border-primary/20">
              <span className="material-symbols-outlined text-[32px]">auto_awesome</span>
            </div>
            <h2 className="font-headline-lg text-headline-lg text-on-surface">
              Folio Concierge
            </h2>
            <p className="font-body-md text-on-surface-variant max-w-md">
              Your personal reading guide. Ask for book recommendations by mood, genre, page
              length, or books similar to your favorites.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {messages.map((msg, idx) => (
              <div
                key={idx}
                className={`flex flex-col gap-3 max-w-[94%] md:max-w-[85%] ${
                  msg.role === 'user' ? 'self-end items-end' : 'self-start items-start'
                }`}
              >
                <div
                  className={`p-4 shadow-sm ${
                    msg.role === 'user'
                      ? 'bg-primary text-white rounded-2xl rounded-tr-sm'
                      : 'bg-white border border-outline-variant/20 text-on-surface rounded-2xl rounded-tl-sm'
                  }`}
                >
                  <p className="font-body-md leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                </div>

                {/* Real Catalog Book Cards returned by Folio Concierge tools */}
                {Array.isArray(msg.books) && msg.books.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                    {msg.books.map((book) => {
                      const saved = isSaved(book.olid || book.id, book.title);
                      return (
                        <div
                          key={book.id || book.olid}
                          onMouseEnter={() => prefetchBookOnHover(book)}
                          onMouseLeave={() => cancelBookHoverPrefetch()}
                          className="bg-white border border-outline-variant/30 rounded-xl p-3 flex gap-3.5 shadow-2xs hover:shadow-md transition-all"
                        >
                          <div
                            onClick={() => navigate(buildBookDetailUrl(book))}
                            className="w-16 aspect-[2/3] rounded-lg overflow-hidden shrink-0 shadow-xs bg-surface-container cursor-pointer"
                          >
                            <BookCover
                              title={book.title}
                              author={book.author}
                              coverUrl={book.coverUrl}
                              className="w-full h-full object-cover"
                            />
                          </div>

                          <div className="flex-1 min-w-0 flex flex-col justify-between">
                            <div>
                              <h4
                                onClick={() => navigate(buildBookDetailUrl(book))}
                                className="font-headline-sm text-[14.5px] font-semibold text-on-surface leading-snug line-clamp-2 hover:text-primary cursor-pointer"
                              >
                                {book.title}
                              </h4>
                              <p className="text-xs text-on-surface-variant italic truncate mt-0.5">
                                {book.author}
                                {book.firstPublishYear ? ` · ${book.firstPublishYear}` : ''}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                              <button
                                type="button"
                                onClick={() => navigate(buildBookDetailUrl(book))}
                                className="px-2.5 py-1 rounded-md bg-primary text-on-primary text-[11px] font-semibold hover:opacity-95 cursor-pointer"
                              >
                                Open Book
                              </button>
                              <button
                                type="button"
                                onClick={() => saveBook(book)}
                                className="px-2.5 py-1 rounded-md border border-outline-variant/50 text-[11px] font-medium text-on-surface hover:bg-surface-container cursor-pointer"
                              >
                                {saved ? 'In Library ✓' : '+ Library'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
            {isTyping && (
              <div className="self-start bg-white border border-outline-variant/20 px-5 py-4 rounded-2xl rounded-tl-sm shadow-sm flex items-center gap-1.5 h-14">
                <span className="w-2 h-2 rounded-full bg-primary/40 animate-bounce"></span>
                <span
                  className="w-2 h-2 rounded-full bg-primary/60 animate-bounce"
                  style={{ animationDelay: '150ms' }}
                ></span>
                <span
                  className="w-2 h-2 rounded-full bg-primary/80 animate-bounce"
                  style={{ animationDelay: '300ms' }}
                ></span>
              </div>
            )}
            <div ref={messagesEndRef} className="h-1" />
          </div>
        )}
      </div>

      {/* INPUT AREA */}
      <div className="flex flex-col gap-3 pt-1 shrink-0 relative bg-surface">
        {messages.length === 0 && (
          <div className="flex flex-wrap items-center gap-2 mb-1 justify-center">
            {SUGGESTIONS.map((sug) => (
              <button
                key={sug}
                onClick={() => handleSend(sug)}
                className="bg-white hover:bg-primary/5 text-on-surface-variant text-[13px] px-4 py-2 rounded-full transition-colors shadow-xs border border-outline-variant/30 hover:text-primary hover:border-primary/30 cursor-pointer"
              >
                {sug}
              </button>
            ))}
          </div>
        )}

        <div className="relative p-[2px] rounded-2xl shadow-sm group bg-outline-variant/40 transition-shadow duration-300 focus-within:shadow-[0_0_15px_rgba(157,62,26,0.2)]">
          <div className="absolute inset-0 rounded-2xl ai-gradient-border opacity-0 group-focus-within:opacity-100 transition-opacity duration-300 pointer-events-none z-0"></div>

          <div className="relative z-10 w-full flex items-center bg-white rounded-[14px] overflow-hidden">
            <input
              className="w-full bg-transparent py-3.5 pl-5 pr-14 text-body-md font-body-md text-on-surface placeholder:text-outline border-0 outline-none"
              placeholder="Ask Folio Concierge for a book, mood, or action..."
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <button
              onClick={() => handleSend(inputValue)}
              disabled={!inputValue.trim() || isTyping}
              className="absolute right-2 w-9 h-9 bg-primary disabled:bg-surface-container-high disabled:text-outline text-white rounded-[10px] flex items-center justify-center hover:bg-primary/90 transition-all shadow-xs disabled:shadow-none cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">arrow_upward</span>
            </button>
          </div>
        </div>
      </div>

      {/* INITIAL POPUP WINDOW: PASTE YOUR API KEY TO CONTINUE */}
      {showKeyModal && (
        <div
          onClick={() => setShowKeyModal(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-outline-variant/40 rounded-2xl max-w-md w-full p-6 shadow-2xl flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-200"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary shrink-0">
                  <span className="material-symbols-outlined text-[22px]">key</span>
                </div>
                <div>
                  <h3 className="font-headline-sm text-lg font-bold text-on-surface">
                    Paste Your API Key to Continue
                  </h3>
                  <p className="text-xs text-on-surface-variant">
                    Folio Concierge AI Setup
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                aria-label="Close popup"
                title="Do this later"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <p className="text-sm text-on-surface-variant leading-relaxed">
              To chat with Folio Concierge and get personalized book recommendations, please paste
              your AI API key below to continue.
            </p>

            <form onSubmit={handleContinueWithKey} className="flex flex-col gap-3">
              <div className="relative">
                <input
                  type={showKeyText ? 'text' : 'password'}
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  placeholder="Paste your API key here..."
                  autoFocus
                  className="w-full rounded-xl border border-outline-variant/60 bg-surface-container-low px-4 py-3 pr-16 text-sm font-mono text-on-surface outline-none focus:border-primary transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyText((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-on-surface-variant hover:text-on-surface px-1.5 py-0.5 cursor-pointer"
                >
                  {showKeyText ? 'Hide' : 'Show'}
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {isValidUserKey(apiKey) && (
                  <button
                    type="button"
                    onClick={() => {
                      setApiKey('');
                      setKeyDraft('');
                      try {
                        window.localStorage.removeItem(LOCAL_KEY_STORAGE);
                      } catch {
                        // ignore
                      }
                    }}
                    className="px-3.5 py-2.5 rounded-xl border border-outline-variant/50 text-xs font-medium text-on-surface-variant hover:text-on-surface cursor-pointer"
                  >
                    Clear Key
                  </button>
                )}

                <button
                  type="submit"
                  disabled={!isValidUserKey(keyDraft)}
                  className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-primary disabled:bg-surface-container-high disabled:text-outline text-on-primary text-sm font-semibold hover:opacity-95 transition-all cursor-pointer disabled:cursor-not-allowed"
                >
                  Continue
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
