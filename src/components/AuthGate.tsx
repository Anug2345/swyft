import React, { useEffect, useState } from 'react';
import { ArrowRight, Smartphone, Monitor, Waves } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

interface AuthGateProps {
  onSignIn: () => void;
  loading: boolean;
  errorMessage: string | null;
}

const DEMO_OBJECTS = [
  { name: 'Coca-Cola Classic', category: 'Beverage', color: '#E11D48', gradient: 'from-rose-500 to-orange-500' },
  { name: 'Sony WH-1000XM5', category: 'Audio Hardware', color: '#2563EB', gradient: 'from-blue-600 to-indigo-600' },
  { name: 'Matcha Ceramic Cup', category: 'Tableware', color: '#059669', gradient: 'from-emerald-500 to-teal-600' },
];

export const AuthGate: React.FC<AuthGateProps> = ({ onSignIn, loading, errorMessage }) => {
  const [stagePhase, setStagePhase] = useState<'view' | 'shake' | 'transfer'>('view');
  const [demoIndex, setDemoIndex] = useState(0);

  useEffect(() => {
    const timers: number[] = [];
    const runCycle = () => {
      setStagePhase('view');
      timers.push(window.setTimeout(() => setStagePhase('shake'), 1500));
      timers.push(window.setTimeout(() => setStagePhase('transfer'), 2400));
      timers.push(
        window.setTimeout(() => {
          setDemoIndex((idx) => (idx + 1) % DEMO_OBJECTS.length);
        }, 4200),
      );
    };

    runCycle();
    const interval = window.setInterval(runCycle, 4400);
    return () => {
      window.clearInterval(interval);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const currentItem = DEMO_OBJECTS[demoIndex];

  return (
    <div className="min-h-screen relative overflow-hidden bg-[#F7F6F2] text-slate-900 flex flex-col justify-between">
      {/* Radiant drifting ambient color washes */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="animate-ambient-a absolute -top-28 -left-24 w-[520px] h-[520px] rounded-full bg-gradient-to-br from-orange-300/35 via-rose-200/25 to-transparent blur-3xl" />
        <div className="animate-ambient-b absolute top-1/3 -right-24 w-[540px] h-[540px] rounded-full bg-gradient-to-bl from-indigo-300/30 via-sky-200/25 to-transparent blur-3xl" />
        <div className="animate-ambient-a absolute -bottom-32 left-1/3 w-[440px] h-[440px] rounded-full bg-gradient-to-tr from-emerald-200/30 via-amber-100/25 to-transparent blur-3xl" />
      </div>

      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 border-b border-slate-900/10">
        <span className="font-display text-xl font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0">
          SWYFT
        </span>
        <span className="text-xs font-medium text-slate-600 truncate">
          Account-based spatial transfer
        </span>
      </header>

      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-6 space-y-5 sm:space-y-6"
        >
          <p className="text-sm font-semibold tracking-tight bg-gradient-to-r from-[#EA580C] via-rose-600 to-indigo-600 bg-clip-text text-transparent">
            View · Shake · Transfer
          </p>
          <h1
            className="font-display text-3xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-slate-950 leading-[1.08]"
            style={{ textWrap: 'balance' }}
          >
            Point your phone at an object. Shake to send it to your desk.
          </h1>
          <p className="text-sm sm:text-lg text-slate-600 max-w-xl leading-relaxed">
            No QR codes, no pairing steps, and no send button. Sign in with the same account on your
            computer and smartphone—SWYFT tracks what you are viewing and moves it the moment you shake.
          </p>

          <div className="pt-1 sm:pt-2 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={onSignIn}
              disabled={loading}
              className="w-full sm:w-auto min-h-[48px] group relative inline-flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 text-white text-sm font-semibold shadow-lg shadow-slate-900/15 hover:shadow-xl hover:shadow-orange-500/15 hover:-translate-y-0.5 active:translate-y-0 transition-all disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <span>{loading ? 'Connecting account...' : 'Sign in with Google'}</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
            <span className="text-xs text-slate-600 text-center sm:text-left">
              Sign in on both devices to link automatically
            </span>
          </div>

          {errorMessage && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 max-w-xl">
              {errorMessage}
            </div>
          )}
        </motion.div>

        {/* Kinetic Spatial Transfer Showcase */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-6"
        >
          <div className="relative bg-white/85 backdrop-blur-xl border border-slate-200/90 rounded-3xl p-4 sm:p-8 shadow-xl shadow-slate-900/5 space-y-5 sm:space-y-6 overflow-hidden">
            {/* Animated spatial choreography preview */}
            <div className="relative h-44 sm:h-52 rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-3 sm:p-5 flex items-center justify-between gap-2 sm:gap-3 overflow-hidden">
              <div
                className="pointer-events-none absolute -top-12 -right-12 w-48 h-48 rounded-full blur-2xl opacity-45 transition-colors duration-700"
                style={{ backgroundColor: currentItem.color }}
              />

              {/* Smartphone stage */}
              <motion.div
                animate={
                  stagePhase === 'shake'
                    ? { x: [0, -7, 7, -6, 6, -3, 3, 0], rotate: [0, -4, 4, -3, 3, 0] }
                    : { x: 0, rotate: 0 }
                }
                transition={{ duration: 0.55, ease: 'easeInOut' }}
                className="relative z-10 w-[34%] min-w-[90px] max-w-[118px] h-32 sm:h-36 rounded-2xl border border-white/20 bg-white/10 backdrop-blur-md p-2 sm:p-2.5 flex flex-col justify-between shrink-0"
              >
                <div className="flex items-center justify-between text-[10px] text-white/75">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{stagePhase === 'shake' ? 'Shake!' : 'Camera'}</span>
                </div>
                <div className="flex-1 my-1.5 rounded-xl bg-black/35 border border-white/15 flex items-center justify-center relative overflow-hidden">
                  <div
                    className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-gradient-to-br ${currentItem.gradient} shadow-lg transition-all duration-300 ${
                      stagePhase === 'transfer' ? 'opacity-25 scale-75' : 'opacity-100 scale-100'
                    }`}
                  />
                  {stagePhase === 'view' && (
                    <div className="animate-scan-sweep absolute inset-x-1 h-0.5 bg-orange-400/90" />
                  )}
                </div>
                <p className="text-[10px] font-medium text-white truncate">{currentItem.name}</p>
              </motion.div>

              {/* Flying trajectory beam */}
              <div className="relative flex-1 min-w-[28px] h-20 flex items-center justify-center">
                <div className="w-full h-px bg-gradient-to-r from-orange-400/40 via-white/40 to-indigo-400/40" />
                <AnimatePresence>
                  {stagePhase === 'transfer' && (
                    <motion.div
                      key={`fly-${demoIndex}`}
                      initial={{ x: -32, y: 8, scale: 0.85, opacity: 0 }}
                      animate={{ x: 32, y: -6, scale: 1.05, opacity: [0, 1, 1, 0] }}
                      transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1] }}
                      className={`absolute w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br ${currentItem.gradient} shadow-xl flex items-center justify-center text-white`}
                    >
                      <Waves className="w-4 h-4" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Desktop receiver stage */}
              <div className="relative z-10 w-[38%] min-w-[102px] max-w-[144px] h-32 sm:h-36 rounded-2xl border border-white/20 bg-white/10 backdrop-blur-md p-2 sm:p-3 flex flex-col justify-between shrink-0">
                <div className="flex items-center justify-between text-[10px] text-white/75">
                  <Monitor className="w-3.5 h-3.5 shrink-0" />
                  <span>Desktop</span>
                </div>
                <div className="flex-1 flex items-center justify-center overflow-hidden">
                  <AnimatePresence mode="wait">
                    {stagePhase === 'transfer' ? (
                      <motion.div
                        key={`landed-${demoIndex}`}
                        initial={{ scale: 0.6, opacity: 0, y: -12 }}
                        animate={{ scale: 1, opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 280, damping: 20, delay: 0.3 }}
                        className="text-center space-y-1 px-1 w-full"
                      >
                        <div className={`w-8 h-8 sm:w-10 sm:h-10 mx-auto rounded-xl bg-gradient-to-br ${currentItem.gradient} shadow-lg`} />
                        <p className="text-[10px] sm:text-[11px] font-semibold text-white leading-tight truncate">
                          {currentItem.name}
                        </p>
                        <p className="text-[9px] text-white/70 truncate">{currentItem.category}</p>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="awaiting"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="text-center text-[10px] text-white/55"
                      >
                        Ready to receive
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Crisp numbered workflow */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 pt-1">
              <div className="p-3.5 rounded-2xl bg-orange-50/75 border border-orange-200/60 space-y-1">
                <p className="text-xs font-semibold text-[#EA580C]">01. View</p>
                <p className="text-xs text-slate-700 leading-relaxed">
                  Camera locks onto the object in frame automatically.
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-indigo-50/75 border border-indigo-200/60 space-y-1">
                <p className="text-xs font-semibold text-indigo-700">02. Shake</p>
                <p className="text-xs text-slate-700 leading-relaxed">
                  Intentional wrist shake fires an instant transfer.
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-emerald-50/75 border border-emerald-200/60 space-y-1">
                <p className="text-xs font-semibold text-emerald-700">03. Receive</p>
                <p className="text-xs text-slate-700 leading-relaxed">
                  Lands on your connected desktop and saves history.
                </p>
              </div>
            </div>
          </div>
        </motion.div>
      </main>

      <footer className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-5 border-t border-slate-900/10 text-xs text-slate-600 flex items-center justify-between gap-4">
        <span>SWYFT Spatial Transfer</span>
        <span className="truncate">Real-time account discovery</span>
      </footer>
    </div>
  );
};
