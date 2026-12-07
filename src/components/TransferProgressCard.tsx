import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { LanDevice, TransferSession } from '../types/zephrix';
import {
  buildSparklinePath,
  formatBytes,
  formatEta,
  formatSpeed,
} from '../utils/formatters';

interface TransferProgressCardProps {
  session: TransferSession | null;
  selectedDevice: LanDevice;
  onCancelTransfer: (transferId: string) => void;
  onRunSampleTransfer: () => void;
  compact?: boolean;
}

const IDLE_SPARKLINE = [68.4, 74.2, 79.1, 82.0, 80.5, 84.6, 82.3, 86.1, 83.8, 82.0];

export function TransferProgressCard({
  session,
  selectedDevice,
  onCancelTransfer,
  onRunSampleTransfer,
  compact = false,
}: TransferProgressCardProps) {
  const isActive =
    session !== null &&
    (session.status === 'transferring' || session.status === 'verifying');
  const isCompleted = session !== null && session.status === 'completed';
  const isCancelled = session !== null && session.status === 'cancelled';

  const progress = isActive || isCompleted ? session.progressPercent : 0;
  const speedSamples =
    session && session.speedHistory.length > 0 ? session.speedHistory : IDLE_SPARKLINE;
  const displaySpeed = isActive
    ? formatSpeed(session.speedMbps)
    : isCompleted
      ? formatSpeed(session.speedMbps)
      : '82.0 MB/s';

  const sparkWidth = compact ? 320 : 420;
  const sparkHeight = compact ? 64 : 84;
  const spark = buildSparklinePath(speedSamples, sparkWidth, sparkHeight, 8);

  // Circular progress ring math
  const ringSize = compact ? 88 : 112;
  const strokeWidth = compact ? 7 : 8;
  const radius = (ringSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (progress / 100) * circumference;

  const gradientId = compact ? 'zephrix-ring-mobile' : 'zephrix-ring-desktop';
  const sparkLineId = compact ? 'zephrix-spark-line-m' : 'zephrix-spark-line-d';
  const sparkFillId = compact ? 'zephrix-spark-fill-m' : 'zephrix-spark-fill-d';

  return (
    <section
      aria-label="Transfer Progress"
      className="bento-card rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4 relative overflow-hidden"
    >
      {/* Top row: Throughput Speed & Live Status */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs text-zinc-400">
            <Activity className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {isActive
                ? session.direction === 'sent'
                  ? `Sending to ${session.peerName}`
                  : `Receiving from ${session.peerName}`
                : isCompleted
                  ? `Verified · ${session.peerName}`
                  : isCancelled
                    ? 'Transfer cancelled'
                    : `LAN Link · ${selectedDevice.name}`}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span
              data-testid="transfer-speed-value"
              className="font-mono-tabular text-2xl sm:text-3xl font-semibold tracking-tight text-white whitespace-nowrap"
            >
              {displaySpeed}
            </span>
            <span className="text-xs text-zinc-400 whitespace-nowrap">
              {isActive ? 'Live throughput' : isCompleted ? 'Peak rate' : 'Est. LAN link'}
            </span>
          </div>
        </div>

        {isActive ? (
          <button
            type="button"
            onClick={() => onCancelTransfer(session.id)}
            aria-label="Cancel active transfer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 text-xs font-medium text-rose-300 hover:bg-rose-500/20 hover:border-rose-400/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onRunSampleTransfer}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-cyan-400/30 bg-cyan-500/10 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 hover:border-cyan-300/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>Test Transfer</span>
          </button>
        )}
      </div>

      {/* Live SVG Speed Sparkline Chart */}
      <div className="relative rounded-xl bg-[#070A10]/70 border border-white/5 px-2 pt-2 pb-1">
        <svg
          viewBox={`0 0 ${sparkWidth} ${sparkHeight}`}
          className="w-full h-16 sm:h-[84px] overflow-visible"
          role="img"
          aria-label={`Transfer speed sparkline currently ${displaySpeed}`}
        >
          <defs>
            <linearGradient id={sparkLineId} x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#00E5FF" />
              <stop offset="55%" stopColor="#60A5FA" />
              <stop offset="100%" stopColor="#D946EF" />
            </linearGradient>
            <linearGradient id={sparkFillId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#D946EF" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Subtle horizontal reference gridlines */}
          <line
            x1="0"
            y1={sparkHeight * 0.25}
            x2={sparkWidth}
            y2={sparkHeight * 0.25}
            stroke="rgba(255,255,255,0.05)"
            strokeDasharray="3 4"
          />
          <line
            x1="0"
            y1={sparkHeight * 0.65}
            x2={sparkWidth}
            y2={sparkHeight * 0.65}
            stroke="rgba(255,255,255,0.05)"
            strokeDasharray="3 4"
          />

          {spark.areaPath && (
            <path d={spark.areaPath} fill={`url(#${sparkFillId})`} />
          )}
          {spark.linePath && (
            <path
              d={spark.linePath}
              fill="none"
              stroke={`url(#${sparkLineId})`}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {spark.lastPoint && (
            <g>
              <circle
                cx={spark.lastPoint.x}
                cy={spark.lastPoint.y}
                r="6"
                fill={isActive ? 'rgba(217, 70, 239, 0.3)' : 'rgba(0, 229, 255, 0.22)'}
              />
              <circle
                cx={spark.lastPoint.x}
                cy={spark.lastPoint.y}
                r="3"
                fill={isActive ? '#D946EF' : '#00E5FF'}
              />
            </g>
          )}
        </svg>
      </div>

      {/* Circular Progress Ring + Active File Details */}
      <div className="flex items-center gap-4 pt-1">
        <div className="relative shrink-0" style={{ width: ringSize, height: ringSize }}>
          <svg
            width={ringSize}
            height={ringSize}
            viewBox={`0 0 ${ringSize} ${ringSize}`}
            className="-rotate-90"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#00E5FF" />
                <stop offset="100%" stopColor="#D946EF" />
              </linearGradient>
            </defs>
            <circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={radius}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={strokeWidth}
            />
            <circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={radius}
              fill="none"
              stroke={`url(#${gradientId})`}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              className="transition-[stroke-dashoffset] duration-150 ease-out"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span
              data-testid="transfer-progress-percent"
              className="font-mono-tabular text-xl font-semibold text-white leading-none"
            >
              {progress}%
            </span>
            <span className="text-[10px] text-zinc-400 mt-1">
              {isActive
                ? session.status === 'verifying'
                  ? 'SHA-256'
                  : formatEta(session.etaSeconds)
                : isCompleted
                  ? 'Done'
                  : 'Ready'}
            </span>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          {session ? (
            <>
              <div className="flex items-center gap-1.5">
                {session.direction === 'sent' ? (
                  <ArrowUpRight className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
                ) : (
                  <ArrowDownLeft className="w-4 h-4 text-fuchsia-400 shrink-0" aria-hidden="true" />
                )}
                <p
                  data-testid="active-transfer-filename"
                  title={session.fileName}
                  className="text-sm font-semibold text-white truncate"
                >
                  {session.fileName}
                </p>
              </div>
              <p className="font-mono-tabular text-xs text-zinc-300">
                {formatBytes(session.transferredBytes)}{' '}
                <span className="text-zinc-500">/</span>{' '}
                {formatBytes(session.totalBytes)}
              </p>
              {isCompleted ? (
                <div className="inline-flex items-center gap-1.5 text-xs text-emerald-300 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>SHA-256 Verified</span>
                </div>
              ) : isActive ? (
                <div className="inline-flex items-center gap-1.5 text-xs text-cyan-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Direct TLS LAN stream</span>
                </div>
              ) : (
                <p className="text-xs text-zinc-400">
                  Drop files or click Test Transfer to send again.
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-white">
                Ready for Direct LAN Stream
              </p>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Zero cloud relays. Files stream peer-to-peer over port{' '}
                <span className="font-mono-tabular text-zinc-200">53317</span> with
                automatic SHA-256 checksum verification.
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
