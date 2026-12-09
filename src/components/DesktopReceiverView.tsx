import React, { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Archive,
  Check,
  Laptop,
  Monitor,
  Pencil,
  Search,
  Smartphone,
  Trash2,
  Waves,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { DeviceNode, TransferPayload } from '../types/swyft';

interface DesktopReceiverViewProps {
  user: User;
  deviceId: string;
  deviceName: string;
  onRenameDevice: (newName: string) => Promise<void>;
  wsConnected: boolean;
  devices: DeviceNode[];
  transfers: TransferPayload[];
  spotlightTransfer: TransferPayload | null;
  arrivalSequenceKey: number;
  onSelectSpotlight: (transfer: TransferPayload) => void;
  onArchiveTransfer: (transferId: string) => Promise<void>;
  onDeleteTransfer: (transferId: string) => Promise<void>;
  onSwitchToMobileMode: () => void;
  onSignOut: () => void;
}

function formatTimeAgo(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 10_000) return 'Just now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString();
}

export const DesktopReceiverView: React.FC<DesktopReceiverViewProps> = ({
  user,
  deviceId,
  deviceName,
  onRenameDevice,
  wsConnected,
  devices,
  transfers,
  spotlightTransfer,
  arrivalSequenceKey,
  onSelectSpotlight,
  onArchiveTransfer,
  onDeleteTransfer,
  onSwitchToMobileMode,
  onSignOut,
}) => {
  const [activeSection, setActiveSection] = useState<'stage' | 'history' | 'devices'>('stage');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'arrived' | 'archived'>('all');
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(deviceName);

  const filteredTransfers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transfers.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.objectName.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.brand.toLowerCase().includes(q) ||
        t.summary.toLowerCase().includes(q)
      );
    });
  }, [transfers, statusFilter, searchQuery]);

  const onlineMobileCount = useMemo(
    () => devices.filter((d) => d.role === 'mobile' && d.online).length,
    [devices],
  );

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftName.trim()) return;
    await onRenameDevice(draftName.trim());
    setEditingName(false);
  };

  const stageAccent = spotlightTransfer?.dominantColor || '#EA580C';

  return (
    <div className="min-h-screen relative overflow-x-hidden bg-[#F5F4F0] text-slate-900 flex flex-col">
      {/* Subtle drifting atmospheric color spectrum */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="animate-ambient-a absolute -top-32 -left-24 w-[520px] h-[520px] rounded-full blur-3xl opacity-35 transition-colors duration-700"
          style={{ background: `radial-gradient(circle, ${stageAccent}44, transparent 70%)` }}
        />
        <div className="animate-ambient-b absolute top-1/4 -right-24 w-[480px] h-[480px] rounded-full bg-gradient-to-bl from-indigo-300/30 via-sky-200/20 to-transparent blur-3xl" />
        <div className="animate-ambient-a absolute -bottom-28 left-1/3 w-[440px] h-[440px] rounded-full bg-gradient-to-tr from-emerald-200/25 via-amber-200/20 to-transparent blur-3xl" />
      </div>

      {/* Top Bar Contract: 3 clean zones */}
      <header className="w-full border-b border-slate-200/90 bg-white/80 backdrop-blur-xl sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#stage"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('stage');
            }}
            className="font-display text-xl font-bold tracking-tight bg-gradient-to-r from-slate-950 via-slate-800 to-[#EA580C] bg-clip-text text-transparent whitespace-nowrap shrink-0"
          >
            SWYFT
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActiveSection('stage')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activeSection === 'stage'
                  ? 'border-[#EA580C] text-slate-950'
                  : 'border-transparent hover:text-slate-950'
              }`}
            >
              Receiving Stage
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('history')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activeSection === 'history'
                  ? 'border-indigo-600 text-slate-950'
                  : 'border-transparent hover:text-slate-950'
              }`}
            >
              Recent Transfers
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('devices')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activeSection === 'devices'
                  ? 'border-emerald-600 text-slate-950'
                  : 'border-transparent hover:text-slate-950'
              }`}
            >
              Account Devices
            </button>
          </nav>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[40px] px-3.5 sm:px-4 py-2 rounded-lg bg-slate-950 text-white text-xs font-medium hover:bg-slate-800 hover:-translate-y-0.5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </header>

      {/* Workspace Utility Strip */}
      <div className="relative z-10 w-full border-b border-slate-200/70 bg-white/60 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              {wsConnected ? (
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
              )}
              <span className="font-semibold text-slate-900">
                {wsConnected ? 'Ready to receive' : 'Reconnecting service...'}
              </span>
            </div>

            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>

            {editingName ? (
              <form onSubmit={handleSaveName} className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  maxLength={80}
                  className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-slate-900"
                  autoFocus
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-md bg-slate-900 text-white text-xs font-medium cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(deviceName);
                    setEditingName(false);
                  }}
                  className="px-2 py-1 text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDraftName(deviceName);
                  setEditingName(true);
                }}
                className="inline-flex items-center gap-1.5 text-slate-700 hover:text-slate-950 transition-colors cursor-pointer"
              >
                <Monitor className="w-3.5 h-3.5 text-indigo-600" />
                <span className="font-medium">{deviceName}</span>
                <Pencil className="w-3 h-3 text-slate-400" />
              </button>
            )}

            <span aria-hidden="true" className="hidden sm:inline text-slate-300">
              ·
            </span>
            <span className="truncate max-w-[200px] sm:max-w-none">{user.email}</span>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3">
            <span className="text-xs text-slate-600 truncate">
              {onlineMobileCount > 0
                ? `${onlineMobileCount} phone${onlineMobileCount > 1 ? 's' : ''} connected`
                : 'Open SWYFT on your phone'}
            </span>
            <button
              type="button"
              onClick={onSwitchToMobileMode}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-orange-200 bg-orange-50/80 text-xs font-medium text-[#EA580C] hover:bg-orange-100/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Phone camera
            </button>
          </div>
        </div>

        {/* Mobile Section Switcher (visible below md) */}
        <div className="md:hidden max-w-7xl mx-auto px-4 pb-2.5">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/60 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveSection('stage')}
              className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeSection === 'stage' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600'
              }`}
            >
              Stage
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('history')}
              className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeSection === 'history' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600'
              }`}
            >
              Transfers
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('devices')}
              className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeSection === 'devices' ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600'
              }`}
            >
              Devices
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8">
        {activeSection === 'stage' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            {/* Primary Spatial Arrival Stage (Left 7 cols) */}
            <section className="lg:col-span-7 bg-white/90 backdrop-blur-xl border border-slate-200/90 rounded-2xl sm:rounded-3xl p-4 sm:p-8 relative overflow-hidden min-h-[380px] sm:min-h-[500px] flex flex-col justify-between shadow-sm">
              {/* Chromatic corner ambient tint reacting to active object */}
              <div
                className="pointer-events-none absolute -top-20 -right-20 w-72 h-72 rounded-full blur-3xl opacity-25 transition-colors duration-700"
                style={{ backgroundColor: stageAccent }}
              />

              <div className="flex items-center justify-between gap-4 relative z-10">
                <div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
                    Spatial Arrival Workspace
                  </h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Objects shaken from your phone travel directly into this stage.
                  </p>
                </div>
                {spotlightTransfer && (
                  <span className="font-mono text-xs text-slate-500 whitespace-nowrap">
                    {formatTimeAgo(spotlightTransfer.createdAtMs)}
                  </span>
                )}
              </div>

              {/* Arrival Ripple + Spatial Card */}
              <div className="relative flex-1 flex items-center justify-center py-8">
                <AnimatePresence mode="wait">
                  {spotlightTransfer ? (
                    <motion.div
                      key={`${spotlightTransfer.transferId}-${arrivalSequenceKey}`}
                      initial={{ opacity: 0, scale: 0.58, y: -76, rotate: -2.5, filter: 'blur(14px)' }}
                      animate={{ opacity: 1, scale: 1, y: 0, rotate: 0, filter: 'blur(0px)' }}
                      exit={{ opacity: 0, scale: 0.94, y: 20 }}
                      transition={{
                        type: 'spring',
                        stiffness: 245,
                        damping: 22,
                        mass: 0.85,
                      }}
                      className="w-full max-w-lg relative z-10"
                    >
                      {/* Multi-layer chromatic shockwave rings on fresh arrival */}
                      {arrivalSequenceKey > 0 && (
                        <>
                          <motion.div
                            key={`ring-a-${arrivalSequenceKey}`}
                            initial={{ scale: 0.5, opacity: 0.7 }}
                            animate={{ scale: 1.7, opacity: 0 }}
                            transition={{ duration: 0.95, ease: [0.16, 1, 0.3, 1] }}
                            className="pointer-events-none absolute inset-0 rounded-3xl border-2"
                            style={{ borderColor: spotlightTransfer.dominantColor || '#EA580C' }}
                          />
                          <motion.div
                            key={`ring-b-${arrivalSequenceKey}`}
                            initial={{ scale: 0.65, opacity: 0.55 }}
                            animate={{ scale: 1.45, opacity: 0 }}
                            transition={{ duration: 1.15, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
                            className="pointer-events-none absolute inset-0 rounded-3xl border border-indigo-500/70"
                          />
                        </>
                      )}

                      {/* Subtle breathing chromatic glow under arrived card */}
                      <motion.div
                        animate={{ scale: [0.97, 1.03, 0.97], opacity: [0.22, 0.36, 0.22] }}
                        transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                        className="pointer-events-none absolute -inset-3 rounded-3xl blur-2xl -z-10"
                        style={{ backgroundColor: spotlightTransfer.dominantColor || '#EA580C' }}
                      />

                      <div className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-lg shadow-slate-900/5">
                        {spotlightTransfer.thumbnailDataUrl ? (
                          <div className="relative h-56 sm:h-64 w-full bg-slate-950 overflow-hidden">
                            <motion.img
                              initial={{ scale: 1.08 }}
                              animate={{ scale: 1 }}
                              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                              src={spotlightTransfer.thumbnailDataUrl}
                              alt={spotlightTransfer.objectName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                            <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs text-white/95">
                              <span>From {spotlightTransfer.sourceDeviceName}</span>
                              <span>Arrived on {spotlightTransfer.targetDeviceName}</span>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="h-36 w-full flex items-center justify-center"
                            style={{
                              background: `linear-gradient(135deg, ${spotlightTransfer.dominantColor}33, #EEF2FF)`,
                            }}
                          >
                            <Waves className="w-10 h-10 text-slate-600" />
                          </div>
                        )}

                        <div className="p-4 sm:p-6 space-y-4">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: spotlightTransfer.dominantColor }}
                              />
                              <span className="font-semibold text-slate-800">{spotlightTransfer.category}</span>
                              {spotlightTransfer.brand && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{spotlightTransfer.brand}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="capitalize">{spotlightTransfer.status}</span>
                            </div>

                            <h2 className="font-display text-xl sm:text-3xl font-bold tracking-tight text-slate-950">
                              {spotlightTransfer.objectName}
                            </h2>
                          </div>

                          <p className="text-sm text-slate-600 leading-relaxed">
                            {spotlightTransfer.summary}
                          </p>

                          {spotlightTransfer.attributes.length > 0 && (
                            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                              {spotlightTransfer.attributes.map((attr, idx) => (
                                <React.Fragment key={`${attr}-${idx}`}>
                                  {idx > 0 && (
                                    <span aria-hidden="true" className="text-slate-300">
                                      ·
                                    </span>
                                  )}
                                  <span>{attr}</span>
                                </React.Fragment>
                              ))}
                            </div>
                          )}

                          <div className="pt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100">
                            <span className="text-xs text-emerald-700 font-medium">
                              Saved to recent transfers
                            </span>
                            <div className="flex items-center gap-2">
                              {spotlightTransfer.status !== 'archived' && (
                                <button
                                  type="button"
                                  onClick={() => void onArchiveTransfer(spotlightTransfer.transferId)}
                                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                >
                                  <Archive className="w-3.5 h-3.5" />
                                  Archive
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void onDeleteTransfer(spotlightTransfer.transferId)}
                                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-red-600 hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="empty-stage"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="text-center max-w-md space-y-6 py-8"
                    >
                      {/* Animated spatial listening beacon */}
                      <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                        <span className="animate-beacon-ring absolute inset-0 rounded-full border-2 border-[#EA580C]/45" />
                        <span className="animate-beacon-ring-delayed absolute inset-0 rounded-full border-2 border-indigo-500/40" />
                        <motion.div
                          animate={{ scale: [1, 1.06, 1] }}
                          transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
                          className="relative w-16 h-16 rounded-2xl bg-gradient-to-br from-[#EA580C] via-rose-500 to-indigo-600 shadow-lg shadow-orange-500/25 flex items-center justify-center text-white"
                        >
                          <Waves className="w-7 h-7" />
                        </motion.div>
                      </div>

                      <div className="space-y-2">
                        <h2 className="font-display text-xl font-semibold text-slate-950">
                          Awaiting shake transfer
                        </h2>
                        <p className="text-sm text-slate-600 leading-relaxed">
                          Open SWYFT on your smartphone under{' '}
                          <span className="font-medium text-slate-900">{user.email}</span>, point the
                          camera at any physical object, and shake your phone to send it here.
                        </p>
                      </div>

                      <div className="pt-1 flex items-center justify-center gap-3 text-xs font-medium">
                        <span className="text-[#EA580C]">01. View</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-indigo-600">02. Shake</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-emerald-600">03. Instant Arrival</span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </section>

            {/* Recent Transfers Sidebar (Right 5 cols) */}
            <aside className="lg:col-span-5 bg-white/90 backdrop-blur-xl border border-slate-200/90 rounded-2xl sm:rounded-3xl p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-sm">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-950">Recent Transfers</h2>
                  <p className="text-xs text-slate-500">
                    {transfers.length} object{transfers.length === 1 ? '' : 's'} received on this account
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSection('history')}
                  className="text-xs font-semibold text-[#EA580C] hover:underline whitespace-nowrap cursor-pointer"
                >
                  View all
                </button>
              </div>

              {transfers.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2 border border-dashed border-slate-200 rounded-2xl bg-gradient-to-b from-slate-50/70 to-transparent">
                  <p className="text-xs font-medium text-slate-700">No objects transferred yet</p>
                  <p className="text-xs text-slate-500">Shaken items appear here with live arrival animation.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  <AnimatePresence initial={false}>
                    {transfers.slice(0, 6).map((item) => {
                      const isActive = spotlightTransfer?.transferId === item.transferId;
                      return (
                        <motion.button
                          key={item.transferId}
                          layout
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.95 }}
                          whileHover={{ x: 4 }}
                          transition={{ duration: 0.2 }}
                          type="button"
                          onClick={() => onSelectSpotlight(item)}
                          className={`w-full py-3.5 px-3 -mx-3 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-gradient-to-r from-orange-50/90 via-indigo-50/50 to-transparent'
                              : 'hover:bg-slate-50/90'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {item.thumbnailDataUrl ? (
                              <img
                                src={item.thumbnailDataUrl}
                                alt={item.objectName}
                                referrerPolicy="no-referrer"
                                className="w-11 h-11 rounded-xl object-cover border-2 shrink-0"
                                style={{ borderColor: `${item.dominantColor}55` }}
                              />
                            ) : (
                              <div
                                className="w-11 h-11 rounded-xl border border-slate-200 shrink-0 flex items-center justify-center"
                                style={{ backgroundColor: `${item.dominantColor}22` }}
                              >
                                <Waves className="w-4 h-4" style={{ color: item.dominantColor }} />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {item.objectName}
                              </p>
                              <p className="text-xs text-slate-500 truncate">
                                {item.category} · {item.sourceDeviceName}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {formatTimeAgo(item.createdAtMs)}
                          </span>
                        </motion.button>
                      );
                    })}
                  </AnimatePresence>
                </div>
              )}
            </aside>
          </div>
        )}

        {activeSection === 'history' && (
          <section className="bg-white/90 backdrop-blur-xl border border-slate-200/90 rounded-2xl sm:rounded-3xl p-4 sm:p-8 space-y-5 sm:space-y-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-950">
                  Recent Transfers
                </h1>
                <p className="text-xs sm:text-sm text-slate-500">
                  Every physical object captured and shaken to your desktop workspace.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full sm:w-auto">
                <div className="relative w-full sm:w-56">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search objects..."
                    className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs bg-[#F6F6F4] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-[#F4F3EF] rounded-lg w-full sm:w-auto">
                  {(['all', 'arrived', 'archived'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setStatusFilter(tab)}
                      className={`flex-1 sm:flex-none min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                        statusFilter === tab
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredTransfers.length === 0 ? (
              <div className="py-16 text-center space-y-2 border border-dashed border-slate-200 rounded-2xl">
                <p className="text-sm font-medium text-slate-700">No matching transfers found</p>
                <p className="text-xs text-slate-500">
                  Try clearing your search filter or shake an object from your phone.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {filteredTransfers.map((item) => (
                  <motion.div
                    key={item.transferId}
                    whileHover={{ y: -3 }}
                    transition={{ duration: 0.2 }}
                    className="border border-slate-200/90 rounded-2xl overflow-hidden bg-white flex flex-col justify-between shadow-sm hover:shadow-md transition-shadow"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSpotlight(item);
                        setActiveSection('stage');
                      }}
                      className="text-left cursor-pointer group"
                    >
                      {item.thumbnailDataUrl ? (
                        <div className="h-40 w-full bg-slate-900 overflow-hidden relative">
                          <img
                            src={item.thumbnailDataUrl}
                            alt={item.objectName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                          />
                          <div
                            className="absolute bottom-0 inset-x-0 h-1"
                            style={{ backgroundColor: item.dominantColor }}
                          />
                        </div>
                      ) : (
                        <div
                          className="h-28 w-full flex items-center justify-center"
                          style={{
                            background: `linear-gradient(135deg, ${item.dominantColor}28, #F1F5F9)`,
                          }}
                        >
                          <Waves className="w-6 h-6" style={{ color: item.dominantColor }} />
                        </div>
                      )}
                      <div className="p-4 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="font-medium text-slate-700">{item.category}</span>
                          <span className="font-mono text-[11px]">{formatTimeAgo(item.createdAtMs)}</span>
                        </div>
                        <h3 className="font-display text-base font-semibold text-slate-950 truncate">
                          {item.objectName}
                        </h3>
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{item.summary}</p>
                      </div>
                    </button>

                    <div className="px-4 py-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                      <span className="truncate">From {item.sourceDeviceName}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        {item.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => void onArchiveTransfer(item.transferId)}
                            className="p-1.5 rounded-md hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="Archive"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDeleteTransfer(item.transferId)}
                          className="p-1.5 rounded-md hover:bg-red-50 text-red-600 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeSection === 'devices' && (
          <section className="bg-white/90 backdrop-blur-xl border border-slate-200/90 rounded-3xl p-6 sm:p-8 space-y-6 shadow-sm">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
                Account Devices
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Devices signed into <span className="font-medium text-slate-800">{user.email}</span> discover
                each other automatically—no QR codes required.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {devices.map((dev) => {
                const isThisDevice = dev.deviceId === deviceId;
                const isMobile = dev.role === 'mobile';
                return (
                  <div
                    key={dev.deviceId}
                    className="p-4 rounded-2xl border border-slate-200/90 bg-white flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                          isMobile
                            ? 'bg-gradient-to-br from-orange-500/15 to-rose-500/15 text-[#EA580C]'
                            : 'bg-gradient-to-br from-indigo-500/15 to-blue-500/15 text-indigo-700'
                        }`}
                      >
                        {isMobile ? (
                          <Smartphone className="w-5 h-5" />
                        ) : (
                          <Laptop className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {dev.name} {isThisDevice ? '· This browser' : ''}
                        </p>
                        <p className="text-xs text-slate-500">
                          {isMobile ? 'Mobile Scanner' : 'Receiving Computer'} · {dev.platform}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs font-medium shrink-0">
                      {dev.online ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700">
                          <Check className="w-3.5 h-3.5" />
                          Connected
                        </span>
                      ) : (
                        <span className="text-slate-400">
                          Offline · {formatTimeAgo(dev.lastSeenAtMs)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
