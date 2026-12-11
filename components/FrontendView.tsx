import React, { useState, useEffect } from 'react';
import { Quiz, UserStats, Cyclist } from '../types';
import { INITIAL_CYCLISTS } from '../constants';
import { supabase } from '../supabaseClient';
import { getLocalDate } from '../utils/date';
import { saveDailyResult, hasPlayedDate, getScoreForDate, migrateLegacyData } from '../utils/history';
import { Leaderboard } from './Leaderboard';
import SwipeGame from './SwipeGame';

// --- HULP COMPONENT: COUNTDOWN TIMER ---
const CountdownTimer = () => {
  const [timeLeft, setTimeLeft] = useState('');

  useEffect(() => {
    const calculateTimeLeft = () => {
      const now = new Date();
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 0, 0, 0); 
      
      const diff = tomorrow.getTime() - now.getTime();
      
      const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
      const minutes = Math.floor((diff / 1000 / 60) % 60);
      const seconds = Math.floor((diff / 1000) % 60);

      return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    };

    const timer = setInterval(() => {
      setTimeLeft(calculateTimeLeft());
    }, 1000);

    setTimeLeft(calculateTimeLeft()); 

    return () => clearInterval(timer);
  }, []);

  return (
    <div className="bg-[#0d1c12] rounded-lg px-4 py-2 inline-block border border-[#22492f]">
        <p className="text-xl md:text-2xl font-mono font-bold text-primary tracking-widest">{timeLeft}</p>
    </div>
  );
};

interface FrontendViewProps {
  quiz: Quiz;
  cyclists: Cyclist[];
  userStats: UserStats;
  updateStats: (score: number, quizDate: string) => void;
  onGoAdmin: () => void;
}

const FrontendView: React.FC<FrontendViewProps> = ({ quiz: initialQuiz, cyclists, userStats, updateStats, onGoAdmin }) => {
  // STATE
  const [activeQuiz, setActiveQuiz] = useState<Quiz>(initialQuiz);
  const [activeDate, setActiveDate] = useState<string>(getLocalDate());
  
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [score, setScore] = useState(0);
  
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [showLeaderboardModal, setShowLeaderboardModal] = useState(false);
  
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [isLoadingArchive, setIsLoadingArchive] = useState(false);

  // --- LEADERBOARD & TIMER & TABS STATES ---
  const [startTime, setStartTime] = useState<number | null>(null);
  const [usernameInput, setUsernameInput] = useState('');
  const [savedUsername, setSavedUsername] = useState<string | null>(null);
  const [resultTab, setResultTab] = useState<'result' | 'leaderboard'>('result');
  
  // Refresh trigger zodat het leaderboard direct update na opslaan/submitten
  const [leaderboardKey, setLeaderboardKey] = useState<number>(0);

  const activeCyclistList = cyclists.length > 0 ? cyclists : INITIAL_CYCLISTS;

  useEffect(() => {
    let uid = localStorage.getItem('ci_user_id');
    if (!uid) {
        // Veilige generator met fallback voor oudere iPhones of strikte browsers
        try {
            uid = crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
                const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
                return v.toString(16);
            });
        } catch (e) {
            uid = 'fallback-' + Date.now() + '-' + Math.random();
        }
        localStorage.setItem('ci_user_id', uid);
    }
    const storedName = localStorage.getItem('ci_username');
    if (storedName) {
        setSavedUsername(storedName);
    }
    checkPlayedStatus(activeDate);
  }, []);

  useEffect(() => {
    migrateLegacyData();
    checkPlayedStatus(activeDate);
    setStartTime(Date.now());
    setResultTab('result'); 
  }, [activeDate]);

  const checkPlayedStatus = (date: string) => {
    if (hasPlayedDate(date)) {
        const savedScore = getScoreForDate(date);
        setScore(savedScore || 0);
        setIsSubmitted(true);
        
        // Herstel de selecties uit localStorage zodat de share-grid exact weet wat je koos
        const savedSelected = localStorage.getItem(`ci_selected_${date}`);
        if (savedSelected) {
            setSelectedIds(JSON.parse(savedSelected));
        } else {
            setSelectedIds([]);
        }
    } else {
        setIsSubmitted(false);
        setScore(0);
        setSelectedIds([]);
    }
  };

  // Lijst van speelbare datums (nieuwste eerst), ook gebruikt voor vorige/volgende
  const fetchArchiveDates = async () => {
    const today = getLocalDate();

    const { data } = await supabase
        .from('daily_quizzes')
        .select('date')
        .lte('date', today)
        .order('date', { ascending: false });
    
    if (data) {
        const hiddenDates = ['2026-01-12', '2026-01-13']; 
        const filteredList = data
            .map(d => d.date)
            .filter(date => !hiddenDates.includes(date));
        setAvailableDates(filteredList);
    }
  };

  const openArchive = async () => {
    setShowArchiveModal(true);
    fetchArchiveDates();
  };

  useEffect(() => { fetchArchiveDates(); }, []);

  const loadQuizForDate = async (date: string) => {
    setIsLoadingArchive(true);
    setShowArchiveModal(false);

    try {
        const { data } = await supabase
            .from('daily_quizzes')
            .select('*')
            .eq('date', date)
            .single();

        if (data) {
            setActiveQuiz({
                id: data.id,
                statement: data.statement,
                slots: data.slots
            });
            setActiveDate(date);
        }
    } catch (err) {
        console.error("Kon quiz niet laden", err);
    } finally {
        setIsLoadingArchive(false);
    }
  };

  const toggleSelect = (id: string) => {
    if (isSubmitted) return;
    setSelectedIds(prev => 
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (ids: string[] = selectedIds) => {
    setSelectedIds(ids);
    const isReplay = hasPlayedDate(activeDate);
    const endTime = Date.now();
    const duration = startTime ? endTime - startTime : 0;

    let currentScore = 0;
    activeQuiz.slots.forEach(slot => {
      const isSelected = ids.includes(slot.cyclistId);
      const correctlyIdentified = (isSelected && !slot.isImposter) || (!isSelected && slot.isImposter);
      if (correctlyIdentified) currentScore++;
    });
    
    setScore(currentScore);
    setIsSubmitted(true);
    setResultTab('result');
    
    const today = getLocalDate();
    
    if (activeDate === today && !isReplay) {
        updateStats(currentScore, activeDate);
    }
    
    saveDailyResult(activeDate, currentScore);
    
    // SLA DE SELECTIES OP IN LOCALSTORAGE VOOR DE SHARE GRID!
    localStorage.setItem(`ci_selected_${activeDate}`, JSON.stringify(ids));
    
    if (currentScore === 8) {
        createCelebration();
    }

    if (isReplay) return; 

    try {
        const uid = localStorage.getItem('ci_user_id') || crypto.randomUUID();
        const currentUsername = localStorage.getItem('ci_username');
        localStorage.setItem('ci_user_id', uid);

        await supabase.from('game_results').insert({
            quiz_date: activeDate,
            score: currentScore,
            max_score: 8,
            user_id: uid,
            username: currentUsername || null,
            time_taken_ms: duration,
            is_perfect_score: currentScore === 8
        });

        // Trigger direct een leaderboard refresh
        setLeaderboardKey(prev => prev + 1);
    } catch (error) {
        console.error("Kon score niet opslaan:", error);
    }
  };

  const handleSaveUsername = async () => {
    if (!usernameInput.trim()) return;
    const cleanName = usernameInput.trim().slice(0, 15);
    
    localStorage.setItem('ci_username', cleanName);
    setSavedUsername(cleanName);

    const uid = localStorage.getItem('ci_user_id');
    if (uid) {
        await supabase.from('game_results')
            .update({ username: cleanName })
            .eq('user_id', uid); 

        // Trigger direct een leaderboard refresh na het opslaan van de naam
        setLeaderboardKey(prev => prev + 1);
    }
  };

  const handleShare = async () => {
    const shareUrl = "https://cyclingimposter.com";
    
    // Bepaal per slot of de speler een punt heeft gekregen (groen) of niet (rood)
    const emojiGrid = activeQuiz.slots.map(slot => {
        const isSelected = selectedIds.includes(slot.cyclistId);
        const isImposter = slot.isImposter;
        const gotPoint = (isSelected && !isImposter) || (!isSelected && isImposter);
        return gotPoint ? '🟩' : '🟥';
    });

    // Detecteer of het scherm groot genoeg is voor 4 kolommen (desktop/laptop)
    const isDesktop = window.innerWidth >= 1024;

    let rowsText = '';
    if (isDesktop) {
        // Desktop layout: 2 rijen van 4 emoji's (matcht de 4 kolommen)
        const row1 = emojiGrid.slice(0, 4).join(' ');
        const row2 = emojiGrid.slice(4, 8).join(' ');
        rowsText = `${row1}\n${row2}`;
    } else {
        // Mobiele layout: 4 rijen van 2 emoji's (matcht de 2 kolommen)
        const row1 = emojiGrid.slice(0, 2).join(' ');
        const row2 = emojiGrid.slice(2, 4).join(' ');
        const row3 = emojiGrid.slice(4, 6).join(' ');
        const row4 = emojiGrid.slice(6, 8).join(' ');
        rowsText = `${row1}\n${row2}\n${row3}\n${row4}`;
    }
    
    const text = `Cycling Imposter | ${activeDate}\nScore: ${score}/8 (Streak 🔥${userStats.streak})\n\n${rowsText}\n\nCan you spot the fake rider?\n${shareUrl}`;
    
    const isMobileDevice = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

    if (isMobileDevice && navigator.share) {
        try {
            await navigator.share({ text: text });
            return;
        } catch (err) { console.log("Share cancelled", err); }
    }

    try {
        await navigator.clipboard.writeText(text);
        alert("Result copied to clipboard! 📋 Ready to paste.");
    } catch (err) { 
        alert("Could not copy automatically."); 
    }
  };

  const handleOpenLeaderboard = () => {
      if (isSubmitted) {
          setResultTab('leaderboard');
          window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
          setShowLeaderboardModal(true);
      }
  };

  const createCelebration = () => {
    const emojis = ['🏆', '🎉', '✨', '🥇'];
    const container = document.body;
    for (let i = 0; i < 20; i++) {
      spawnParticle(container, emojis[Math.floor(Math.random() * emojis.length)], 'slow');
    }
  };

  const spawnParticle = (container: HTMLElement, content: string, speed: 'slow' | 'fast') => {
    const div = document.createElement('div');
    div.className = 'celebration-emoji'; 
    div.textContent = content;
    div.style.left = `${Math.random() * 90 + 5}%`;
    div.style.bottom = '-80px';
    div.style.position = 'fixed';
    div.style.zIndex = '100';
    div.style.pointerEvents = 'none'; 
    div.style.willChange = 'transform, opacity';
    const size = Math.random() * 2 + 1.5; 
    div.style.fontSize = `${size}rem`;
    if (content.length > 2) {
        div.style.fontSize = `${size * 0.7}rem`;
        div.style.fontWeight = '900';
        div.style.color = '#fff';
        div.style.textShadow = '2px 2px 0px #000';
        div.style.fontFamily = 'system-ui, sans-serif';
        div.style.whiteSpace = 'nowrap';
    }
    const duration = speed === 'fast' ? 1200 + Math.random() * 800 : 2500 + Math.random() * 1000;
    const animation = div.animate([
      { transform: 'translateY(0) scale(0.5)', opacity: 0 },
      { transform: 'translateY(-20vh) scale(1.1)', opacity: 1, offset: 0.15 },
      { transform: `translateY(-110vh) scale(1) rotate(${Math.random() * 40 - 20}deg)`, opacity: 0 }
    ], { duration: duration, easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)' });
    container.appendChild(div);
    animation.onfinish = () => div.remove();
  };

  const isToday = activeDate === getLocalDate();
  // availableDates is nieuwste eerst: 'vorige' = ouder, 'volgende' = recenter (max. vandaag)
  const olderDate = availableDates.find(d => d < activeDate);
  const newerDate = [...availableDates].reverse().find(d => d > activeDate);

  const ArchiveNav = ({ big }: { big?: boolean }) => (
    <div className={`flex items-center justify-center ${big ? 'gap-3 w-full' : 'gap-2'}`}>
      <button onClick={() => olderDate && loadQuizForDate(olderDate)} disabled={!olderDate} aria-label="Previous quiz"
        className={`flex items-center justify-center gap-1 rounded-full border border-[#22492f] font-bold text-white transition-all hover:border-primary/50 disabled:opacity-30 ${big ? 'flex-1 py-3' : 'size-8'}`}>
        <span className="material-symbols-outlined text-[18px]">chevron_left</span>{big && 'Previous'}
      </button>
      {!big && <span className="text-xs font-bold uppercase tracking-wider text-yellow-500">Archive: {activeDate}</span>}
      <button onClick={() => newerDate && loadQuizForDate(newerDate)} disabled={!newerDate} aria-label="Next quiz"
        className={`flex items-center justify-center gap-1 rounded-full border border-[#22492f] font-bold text-white transition-all hover:border-primary/50 disabled:opacity-30 ${big ? 'flex-1 py-3' : 'size-8'}`}>
        {big && 'Next'}<span className="material-symbols-outlined text-[18px]">chevron_right</span>
      </button>
    </div>
  );

  const getScoreMessage = (s: number) => {
    if (s === 8) return "Perfect Score! Master of the peloton! 🏆";
    if (s >= 6) return "Great job! Almost perfect! 🔥";
    if (s >= 4) return "Not bad, a solid effort! 👍";
    if (s >= 1) return "Tough day in the saddle... 🚴";
    return "A flat tire from the start! 💥";
  };

  const renderCyclistGrid = () => (
    <div className="grid grid-cols-2 gap-4 sm:gap-6 md:grid-cols-3 lg:grid-cols-4 w-full">
        {activeQuiz.slots.map((slot) => {
            const cyclist = activeCyclistList.find(c => c.id === slot.cyclistId);
            if (!cyclist) return <div key={slot.cyclistId} className="aspect-[3/4] bg-[#102216] rounded-xl border border-dashed border-[#22492f] flex items-center justify-center text-xs text-gray-600">Loading...</div>;
            
            const isSelected = selectedIds.includes(cyclist.id);
            const isImposter = slot.isImposter;
            const isCorrect = (isSelected && !isImposter) || (!isSelected && isImposter);
            
            let borderClass = 'hover:shadow-xl';
            let overlayColor = '';
            let statusText = '';
            let statusIcon = '';

            if (isSubmitted) {
                // Kleur = juist/fout, label = de waarheid + wat jij zei. Imposters altijd grijs.
                borderClass = `ring-4 ring-offset-2 ring-offset-background-dark ${isCorrect ? 'ring-green-500' : 'ring-red-500'}`;
                overlayColor = isCorrect ? 'bg-green-900/20' : 'bg-red-900/30';
                statusText = isImposter ? 'IMPOSTER' : 'MATCH';
                statusIcon = `You said ${isSelected ? 'match' : 'imposter'}`;
            } else if (isSelected) {
            borderClass = 'ring-4 ring-primary ring-offset-2 ring-offset-background-dark shadow-neon';
            }

            return (
            <div key={cyclist.id} onClick={() => toggleSelect(cyclist.id)} className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl bg-card-dark transition-all hover:-translate-y-1 ${borderClass}`}>
                <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#0d1c12]">
                <img src={cyclist.imageUrl} alt={cyclist.name} className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 ${isSubmitted && isImposter ? 'grayscale' : ''}`} onError={(e) => (e.currentTarget.src = 'https://placehold.co/400x600?text=No+Image')} />
                {!isSubmitted && (
                    <div className={`absolute top-3 right-3 z-20 flex size-8 items-center justify-center rounded-full border-2 transition-all ${isSelected ? 'bg-primary border-primary text-background-dark shadow-neon' : 'border-white/30 bg-black/20 opacity-0 group-hover:opacity-100'}`}>
                    <span className="material-symbols-outlined font-bold text-sm">check</span>
                    </div>
                )}
                {isSubmitted && (
                    <>
                        <div className={`absolute inset-0 z-10 ${overlayColor}`}></div>
                        <div className={`absolute top-2 left-2 right-2 z-30 flex flex-col items-center rounded-xl px-2 py-1 text-white ${isCorrect ? 'bg-green-600/90' : 'bg-red-600/90'}`}>
                            <span className="flex items-center gap-1 text-xs sm:text-sm font-black tracking-wider">
                                <span className="material-symbols-outlined text-sm">{isCorrect ? 'check_circle' : 'cancel'}</span>{statusText}
                            </span>
                            <span className="text-[10px] sm:text-xs font-medium opacity-90">{statusIcon}</span>
                        </div>
                    </>
                )}
                {/* Naam blijft op de foto staan, ook als er een uitleg onder komt */}
                <div className="absolute bottom-0 left-0 z-20 w-full p-3 bg-gradient-to-t from-black/90 via-black/60 to-transparent">
                <p className="text-base font-bold leading-tight text-white">{cyclist.name}</p>
                <p className="text-xs text-gray-400">{cyclist.team}</p>
                </div>
                </div>
                {isSubmitted && slot.note && (
                    <p className="px-3 py-2 text-xs leading-snug text-gray-300 bg-[#0d1c12]">{slot.note}</p>
                )}
            </div>
            );
        })}
    </div>
  );

  return (
    <div className="flex grow flex-col items-center w-full overflow-x-clip">
      <header className="sticky top-0 z-40 w-full border-b border-[#22492f] bg-[#102316]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[960px] items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-full bg-primary text-background-dark shadow-neon">
              <span className="material-symbols-outlined text-2xl">directions_bike</span>
            </div>
            <h1 className="hidden text-xl font-bold tracking-tight text-white sm:block">Cycling Imposter</h1>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-3">
            <button onClick={handleOpenLeaderboard} className="flex size-10 items-center justify-center rounded-full bg-[#1a3322] text-primary transition-all hover:bg-primary/20 hover:scale-110 active:scale-95" title="Leaderboard">
                <span className="material-symbols-outlined">social_leaderboard</span>
            </button>
            <button onClick={openArchive} className="flex size-10 items-center justify-center rounded-full bg-[#1a3322] text-primary transition-all hover:bg-primary/20 hover:scale-110 active:scale-95" title="Archive"><span className="material-symbols-outlined">calendar_month</span></button>
            <button onClick={() => setShowRulesModal(true)} className="flex size-10 items-center justify-center rounded-full bg-[#1a3322] text-primary transition-all hover:bg-primary/20 hover:scale-110 active:scale-95" title="How to Play"><span className="material-symbols-outlined">help</span></button>
            <button onClick={() => setShowSupportModal(true)} className="flex hidden sm:flex size-10 items-center justify-center rounded-full bg-[#1a3322] text-red-400 transition-all hover:bg-red-500/20 hover:scale-110 active:scale-95" title="Support the Dev"><span className="material-symbols-outlined">favorite</span></button>
          </div>
        </div>
      </header>

      {isLoadingArchive && (
         <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary"></div></div>
      )}

      <main className="flex grow flex-col items-center w-full pb-40">
        <div className="flex w-full max-w-[960px] flex-col px-4 py-4 sm:py-8 sm:px-6 lg:px-8">
          
          <div className="mb-4 sm:mb-8 flex flex-col items-center justify-center gap-1 sm:gap-2 text-center">
            {isToday ? (
              <div className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wider border-primary/30 bg-primary/10 text-primary">
                <span className="material-symbols-outlined text-[14px]">today</span>
                Daily Challenge
              </div>
            ) : (
              <ArchiveNav />
            )}
            <h2 className="mt-1 sm:mt-2 max-w-2xl text-2xl font-extrabold leading-snug sm:leading-tight tracking-tight text-white sm:text-5xl lg:text-6xl">
              {activeQuiz.statement}
            </h2>
            <p className="mt-1 sm:mt-2 text-sm sm:text-lg font-medium text-gray-400">{isSubmitted ? 'Here is how you did.' : 'Does this rider match the statement?'}</p>
          </div>

          {!isSubmitted ? (
            <SwipeGame key={activeDate} quiz={activeQuiz} cyclists={activeCyclistList} onComplete={(ids) => handleSubmit(ids)} />
          ) : (
            <div className="w-full flex flex-col items-center animate-in fade-in slide-in-from-bottom-4 duration-700">
                
                {/* TABS MENU */}
                <div className="flex bg-[#102316] p-1 rounded-xl mb-8 border border-[#22492f] w-full max-w-md">
                    <button 
                        onClick={() => setResultTab('result')} 
                        className={`flex-1 py-3 text-sm font-bold rounded-lg transition-colors flex items-center justify-center gap-2 ${resultTab === 'result' ? 'bg-primary text-background-dark shadow-neon' : 'text-gray-400 hover:text-white'}`}
                    >
                        <span className="material-symbols-outlined text-[18px]">sports_score</span> Result
                    </button>
                    <button 
                        onClick={() => setResultTab('leaderboard')} 
                        className={`flex-1 py-3 text-sm font-bold rounded-lg transition-colors flex items-center justify-center gap-2 ${resultTab === 'leaderboard' ? 'bg-primary text-background-dark shadow-neon' : 'text-gray-400 hover:text-white'}`}
                    >
                        <span className="material-symbols-outlined text-[18px]">social_leaderboard</span> Leaderboard
                    </button>
                </div>

                {/* TAB 1: RESULTAAT */}
                {resultTab === 'result' && (
                    <div className="w-full flex flex-col items-center">
                        {/* COMPACTE SCORE: score + share in één rij, zodat de antwoorden meteen in beeld komen */}
                        <div className="bg-[#1a3322] border border-[#22492f] rounded-2xl p-4 sm:p-6 w-full max-w-md shadow-2xl relative overflow-hidden mb-6">
                            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-primary to-transparent"></div>
                            <div className="flex items-center gap-4">
                                <span className="material-symbols-outlined text-4xl sm:text-5xl text-primary">
                                    {score === 8 ? 'military_tech' : (score >= 4 ? 'thumb_up' : 'sentiment_dissatisfied')}
                                </span>
                                <div className="flex-1 min-w-0">
                                    <h3 className="text-3xl font-black text-white leading-none">{score} / 8</h3>
                                    <p className="text-gray-400 text-sm font-medium mt-1">{getScoreMessage(score)}</p>
                                </div>
                                <button onClick={handleShare} className="bg-primary hover:bg-primary-dark text-background-dark font-bold p-3 sm:px-4 rounded-xl flex items-center gap-2 transition-colors" title="Share Result">
                                    <span className="material-symbols-outlined">share</span><span className="hidden sm:inline">Share</span>
                                </button>
                            </div>
                        </div>

                        {/* ANTWOORDEN */}
                        <div className="w-full">
                            <h3 className="text-xl font-bold text-white mb-4 text-center">Your Answers</h3>
                            {renderCyclistGrid()}
                        </div>

                        {/* STATS & VOLGENDE QUIZ */}
                        <div className="bg-[#1a3322] border border-[#22492f] rounded-2xl p-6 w-full max-w-md text-center mt-8">
                            {isToday ? (
                                <>
                                    <div className="grid grid-cols-2 gap-4 pb-6">
                                        <div><p className="text-xs uppercase tracking-wider text-gray-500 font-bold">Streak</p><p className="text-2xl font-bold text-white flex items-center justify-center gap-1">{userStats.streak} <span className="text-orange-500 text-lg">🔥</span></p></div>
                                        <div><p className="text-xs uppercase tracking-wider text-gray-500 font-bold">Total Played</p><p className="text-2xl font-bold text-white">{userStats.played}</p></div>
                                    </div>
                                    <div className="border-t border-[#22492f] pt-4">
                                        <p className="text-xs uppercase tracking-wider text-gray-500 font-bold mb-2">Next Challenge In</p>
                                        <CountdownTimer />
                                    </div>
                                </>
                            ) : (
                                <div className="flex flex-col items-center gap-4">
                                    <ArchiveNav big />
                                    <button onClick={() => loadQuizForDate(getLocalDate())} className="text-primary hover:underline text-sm font-bold">Back to Today's Quiz</button>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* TAB 2: LEADERBOARD */}
                {resultTab === 'leaderboard' && (
                    <div className="w-full max-w-2xl flex flex-col items-center">
                        {!savedUsername && (
                            <div className="bg-[#0d1c12] border border-[#22492f] p-6 rounded-2xl w-full text-center shadow-lg mb-8 animate-in fade-in zoom-in duration-500">
                                <span className="material-symbols-outlined text-3xl text-primary mb-2">social_leaderboard</span>
                                <h3 className="text-xl font-bold text-white mb-1">Claim your spot! 🏆</h3>
                                <p className="text-gray-400 mb-4 text-sm">Pick a username to get on the leaderboard.</p>
                                <div className="flex flex-col sm:flex-row gap-3">
                                    <input 
                                        type="text" 
                                        maxLength={15}
                                        placeholder="GoGigi22"
                                        value={usernameInput}
                                        onChange={(e) => setUsernameInput(e.target.value)}
                                        className="flex-1 bg-[#102316] border border-[#22492f] rounded-xl p-3 text-white focus:border-primary outline-none text-center font-bold"
                                    />
                                    <button 
                                        onClick={handleSaveUsername}
                                        disabled={!usernameInput.trim()}
                                        className="bg-primary text-background-dark font-bold py-3 px-6 rounded-xl transition-all disabled:opacity-50 hover:bg-green-400"
                                    >
                                        Save
                                    </button>
                                </div>
                            </div>
                        )}
                        <Leaderboard 
                            key={leaderboardKey} 
                            onOpenArchive={openArchive} 
                        />
                    </div>
                )}
            </div>
          )}

          <div className="mt-24 mb-8 flex flex-col items-center gap-4 text-center w-full">
            <p className="text-xs text-gray-500 opacity-80">Proudly presented by the <span className="font-bold text-primary">Georg Zimmermann Community</span></p>
            <div className="flex gap-4 text-xs text-gray-400">
              <a href="https://www.instagram.com/georgzimmermann_fa/" target="_blank" rel="noopener noreferrer" className="hover:text-primary transition-colors hover:underline">Instagram</a>
              <span>•</span>
              <a href="mailto:hello@cyclingimposter.com" className="hover:text-primary transition-colors hover:underline">Contact & Bugs</a>
            </div>
            <button onClick={onGoAdmin} className="mt-4 opacity-20 hover:opacity-100 transition-opacity flex items-center gap-1 text-[10px] text-gray-500"><span className="material-symbols-outlined text-[12px]">lock</span> Admin</button>
          </div>
        </div>
      </main>

      {/* MODALS VOOR NAVIGATIE (ARCHIEF, LEADERBOARD, REGELS, SUPPORT) */}
      {showLeaderboardModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-[#0d1c12] border border-[#22492f] w-full max-w-2xl rounded-2xl p-6 shadow-2xl relative flex flex-col max-h-[90vh]">
                <div className="flex items-center justify-between mb-4">
                    <h3 className="text-xl font-bold text-white flex items-center gap-2"><span className="material-symbols-outlined text-primary">social_leaderboard</span> Leaderboard</h3>
                    <button onClick={() => setShowLeaderboardModal(false)} className="text-gray-500 hover:text-white"><span className="material-symbols-outlined">close</span></button>
                </div>
                <div className="flex-1 overflow-y-auto pr-2">
                    <Leaderboard 
                        key={`modal-${leaderboardKey}`} 
                        onOpenArchive={openArchive} 
                    />
                </div>
            </div>
        </div>
      )}

      {showArchiveModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-[#0d1c12] border border-[#22492f] w-full max-w-sm rounded-2xl p-6 shadow-2xl relative flex flex-col max-h-[80vh]">
                <div className="flex items-center justify-between mb-4">
                    <h3 className="text-xl font-bold text-white flex items-center gap-2"><span className="material-symbols-outlined text-primary">history</span> Archive</h3>
                    <button onClick={() => setShowArchiveModal(false)} className="text-gray-500 hover:text-white"><span className="material-symbols-outlined">close</span></button>
                </div>
                <div className="flex-1 overflow-y-auto space-y-2 pr-2">
                    {availableDates.map(date => {
                        const isPlayed = hasPlayedDate(date);
                        const score = getScoreForDate(date);
                        const isCurrent = date === activeDate;
                        const isTodayDate = date === getLocalDate();
                        return (
                            <button key={date} onClick={() => loadQuizForDate(date)} className={`w-full p-3 rounded-xl flex items-center justify-between border transition-all ${isCurrent ? 'bg-primary/20 border-primary' : 'bg-[#102316] border-[#22492f] hover:border-primary/50'}`}>
                                <div className="flex flex-col items-start">
                                    <span className={`text-sm font-bold ${isCurrent ? 'text-primary' : 'text-white'}`}>{date} {isTodayDate && '(Today)'}</span>
                                    <span className="text-[10px] text-gray-500">Daily Challenge</span>
                                </div>
                                {isPlayed ? (
                                    <div className="flex items-center gap-2"><span className="text-xs font-bold text-white">{score}/8</span><span className="material-symbols-outlined text-green-500 text-sm">check_circle</span></div>
                                ) : ( <span className="text-xs text-gray-500 italic">Play</span> )}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
      )}

      {showRulesModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-[#0d1c12] border border-[#22492f] w-full max-w-sm rounded-2xl p-6 shadow-2xl relative">
                <button onClick={() => setShowRulesModal(false)} className="absolute top-4 right-4 text-gray-500 hover:text-white"><span className="material-symbols-outlined">close</span></button>
                <div className="flex flex-col text-left">
                    <div className="flex items-center gap-3 mb-6"><span className="material-symbols-outlined text-3xl text-primary">help</span><h3 className="text-2xl font-bold text-white">How to Play</h3></div>
                    <ul className="space-y-4 text-sm text-gray-300">
                        <li className="flex gap-3"><span className="font-bold text-primary">1.</span><span>Read the <strong>Daily Statement</strong>.</span></li>
                        <li className="flex gap-3"><span className="font-bold text-primary">2.</span><span><strong>Select</strong> the matching riders.</span></li>
                        <li className="flex gap-3"><span className="font-bold text-primary">3.</span><span><strong>Avoid</strong> the imposters.</span></li>
                    </ul>
                    <div className="mt-8 pt-6 border-t border-[#22492f] text-center"><button onClick={() => setShowRulesModal(false)} className="bg-primary text-background-dark font-bold py-3 px-8 rounded-xl hover:scale-105 transition-transform">Got it!</button></div>
                </div>
            </div>
        </div>
      )}

      {showSupportModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-[#0d1c12] border border-[#22492f] w-full max-w-sm rounded-2xl p-6 shadow-2xl relative">
                <button onClick={() => setShowSupportModal(false)} className="absolute top-4 right-4 text-gray-500 hover:text-white"><span className="material-symbols-outlined">close</span></button>
                <div className="flex flex-col items-center text-center">
                    <div className="bg-red-500/10 p-4 rounded-full mb-4"><span className="material-symbols-outlined text-4xl text-red-500">favorite</span></div>
                    <h3 className="text-2xl font-bold text-white mb-2">Enjoying the Game?</h3>
                    <p className="text-gray-400 text-sm mb-6">Cycling Imposter is a free hobby project. If you'd like to fuel the developer's rides, a coffee is always appreciated! ☕️</p>
                    <a href="https://buymeacoffee.com/zimmerfann" target="_blank" rel="noreferrer" className="w-full bg-[#FFDD00] text-black font-bold py-3 rounded-xl flex items-center justify-center gap-2 hover:brightness-110 transition-all mb-3"><span className="material-symbols-outlined">coffee</span>Buy me a Coffee</a>
                    <p className="text-xs text-gray-600 mt-4">Thank you for playing & keep riding! 🚴</p>
                </div>
            </div>
        </div>
      )}
    </div>
  );
};

export default FrontendView;
