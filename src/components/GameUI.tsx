import type { CSSProperties, ReactNode } from "react";
import { ROLE_META } from "../config/gameRules";
import type { CharacterRole, Player } from "../types/game";

export const accentStyle = (accent: string): CSSProperties =>
  ({ "--accent": accent }) as CSSProperties;

export const TEAM_LABEL: Record<"mafia" | "citizens", string> = {
  mafia: "فريق المافيا",
  citizens: "فريق المواطنين",
};

const ROLE_IMAGES: Record<CharacterRole, string> = {
  mafia_boss: "/cards/boss.jpg",
  mafia_silencer: "/cards/silencer.jpg",
  hospital: "/cards/doctor.jpg",
  righteous_boy: "/cards/righteous.jpg",
  good_citizen: "/cards/citizen.jpg",
};

const CARD_BACK_IMAGE = "/cards/card-back.jpg";

function CardArt({
  src,
  alt,
  fallback,
  className = "",
}: {
  src: string;
  alt: string;
  fallback: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-amber-500/25 bg-[#120d16] ${className}`}
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className="w-full h-full object-cover block"
        onError={(e) => {
          const img = e.currentTarget;
          img.style.display = "none";
          const fb = img.nextElementSibling as HTMLElement | null;
          if (fb) fb.style.display = "grid";
        }}
      />
      <div className="hidden w-full h-full place-items-center">{fallback}</div>
    </div>
  );
}

/* ───────────── أيقونات الشخصيات (SVG - احتياط) ───────────── */

export function RoleEmblem({ role }: { role: CharacterRole }) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {role === "mafia_boss" && (
        <>
          <ellipse cx="32" cy="41" rx="24" ry="8" />
          <path d="M21 39 L23 21 Q32 14 41 21 L43 39" />
          <path d="M22 31 H42" />
        </>
      )}
      {role === "mafia_silencer" && (
        <>
          <path d="M10 32 Q21 22 32 28 Q43 22 54 32 Q43 46 32 46 Q21 46 10 32Z" />
          <path d="M10 32 Q32 37 54 32" />
          <path d="M12 54 L52 10" />
        </>
      )}
      {role === "hospital" && (
        <path
          d="M26 10h12v16h16v12H38v16H26V38H10V26h16z"
          fill="currentColor"
          fillOpacity={0.15}
        />
      )}
      {role === "good_citizen" && (
        <>
          <path d="M32 8 L52 16 V32 C52 44 43 52 32 57 C21 52 12 44 12 32 V16 Z" />
          <path d="M23 32 L30 39 L42 25" />
        </>
      )}
      {role === "righteous_boy" && (
        <>
          <ellipse cx="32" cy="10" rx="10" ry="3.5" />
          <circle cx="32" cy="27" r="9" />
          <path d="M14 57 C14 44 22 39 32 39 C42 39 50 44 50 57" />
        </>
      )}
    </svg>
  );
}

/* ───────────── بطاقة الشخصية ───────────── */

type CardSize = "sm" | "md" | "lg";

const CARD_SIZES: Record<
  CardSize,
  { box: string; art: string; title: string; tag: string }
> = {
  sm: {
    box: "w-[6.4rem] p-1.5 gap-1.5",
    art: "w-full aspect-[3/4]",
    title: "text-[12px]",
    tag: "text-[9px]",
  },
  md: {
    box: "w-40 p-2 gap-2",
    art: "w-full aspect-[3/4]",
    title: "text-sm",
    tag: "text-[10px]",
  },
  lg: {
    box: "w-full h-full p-2.5 gap-2",
    art: "w-full flex-1 min-h-0",
    title: "text-lg",
    tag: "text-xs",
  },
};

interface RoleCardProps {
  role: CharacterRole;
  size?: CardSize;
  layout?: "tall" | "row";
  caption?: string;
  className?: string;
}

export function RoleCard({
  role,
  size = "md",
  layout = "tall",
  caption,
  className = "",
}: RoleCardProps) {
  const meta = ROLE_META[role];

  if (layout === "row") {
    return (
      <div
        className={`role-card flex items-start gap-3.5 p-3.5 ${className}`}
        style={accentStyle(meta.accent)}
      >
        <CardArt
          src={ROLE_IMAGES[role]}
          alt={meta.arabicName}
          className="w-16 h-20 shrink-0"
          fallback={
            <div className="role-emblem w-12 h-12">
              <RoleEmblem role={role} />
            </div>
          }
        />
        <div className="min-w-0 relative">
          <p className="text-[10px] font-semibold" style={{ color: meta.accent }}>
            {TEAM_LABEL[meta.team]}
          </p>
          <h3 className="font-display text-lg font-bold leading-tight">
            {meta.arabicName}
          </h3>
          <p className="text-xs text-white/75 leading-relaxed mt-1">
            {meta.shortAbility}
          </p>
        </div>
      </div>
    );
  }

  const sz = CARD_SIZES[size];
  return (
    <div
      className={`role-card flex flex-col items-center text-center ${sz.box} ${className}`}
      style={accentStyle(meta.accent)}
    >
      {caption && (
        <p className="relative text-[10px] text-white/60 truncate max-w-full">
          {caption}
        </p>
      )}
      <CardArt
        src={ROLE_IMAGES[role]}
        alt={meta.arabicName}
        className={sz.art}
        fallback={
          <div className="role-emblem w-16 h-16">
            <RoleEmblem role={role} />
          </div>
        }
      />
      <h3
        className={`relative font-display font-extrabold leading-tight ${sz.title}`}
      >
        {meta.arabicName}
      </h3>
      <p className={`relative ${sz.tag}`} style={{ color: meta.accent }}>
        {meta.tagline}
      </p>
    </div>
  );
}

export function FlipRoleCard({
  role,
  flipped,
}: {
  role: CharacterRole;
  flipped: boolean;
}) {
  return (
    <div className={`flip mx-auto w-64 h-[23rem] ${flipped ? "is-flipped" : ""}`}>
      <div className="flip-inner">
        <div className="flip-face">
          <div className="role-card card-back w-full h-full p-2">
            <CardArt
              src={CARD_BACK_IMAGE}
              alt="ظهر البطاقة"
              className="w-full h-full"
              fallback={
                <div className="role-emblem w-24 h-24 font-display text-5xl font-extrabold">
                  ؟
                </div>
              }
            />
          </div>
        </div>
        <div className="flip-face flip-front">
          <RoleCard role={role} size="lg" className="w-full h-full" />
        </div>
      </div>
    </div>
  );
}

/* ───────────── بطاقة الإقصاء (تُظهر نوع الكرت) ───────────── */

export function EliminationCard({
  name,
  role,
  label,
  delayMs = 0,
}: {
  name: string;
  role: CharacterRole;
  label: string;
  delayMs?: number;
}) {
  const meta = ROLE_META[role];
  return (
    <div
      className="card-drop flex flex-col items-center gap-2 min-w-0"
      style={{ animationDelay: `${delayMs}ms` }}
    >
      <span className="text-[11px] font-semibold text-white/55">{label}</span>
      <span className="font-display text-base font-bold truncate max-w-40">
        {name}
      </span>
      <RoleCard role={role} size="md" />
      <p className="text-xs text-white/80">
        كرته:{" "}
        <b className="font-extrabold" style={{ color: meta.accent }}>
          {meta.arabicName}
        </b>
      </p>
    </div>
  );
}

/* ───────────── عناصر الواجهة العامة ───────────── */

export function Panel({
  accent = "#C8A45D",
  className = "",
  children,
}: {
  accent?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`panel space-y-5 ${className}`} style={accentStyle(accent)}>
      {children}
    </section>
  );
}

export function Pill({
  accent = "#C8A45D",
  children,
}: {
  accent?: string;
  children: ReactNode;
}) {
  return (
    <span className="pill" style={accentStyle(accent)}>
      {children}
    </span>
  );
}

export function PanelHeader({
  role,
  accent,
  badge,
  title,
  hint,
}: {
  role?: CharacterRole;
  accent: string;
  badge: string;
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex items-start gap-3.5" style={accentStyle(accent)}>
      {role && (
        <CardArt
          src={ROLE_IMAGES[role]}
          alt={ROLE_META[role].arabicName}
          className="w-14 h-16 shrink-0"
          fallback={
            <div className="role-emblem w-14 h-14">
              <RoleEmblem role={role} />
            </div>
          }
        />
      )}
      <div className="space-y-1.5 min-w-0">
        <Pill accent={accent}>{badge}</Pill>
        <h2 className="font-display text-2xl font-bold leading-tight">{title}</h2>
        {hint && <p className="text-xs text-white/65 leading-relaxed">{hint}</p>}
      </div>
    </div>
  );
}

export function WaitNote({ children }: { children: ReactNode }) {
  return (
    <div className="inset-box p-3 text-center text-xs text-white/70">
      <span className="dots">{children}</span>
    </div>
  );
}

export function PlayerTile({
  name,
  accent,
  selected,
  idleLabel,
  selectedLabel,
  onClick,
  disabled = false,
  isYou = false,
}: {
  name: string;
  accent: string;
  selected: boolean;
  idleLabel: string;
  selectedLabel: string;
  onClick?: () => void;
  disabled?: boolean;
  isYou?: boolean;
}) {
  const initial = Array.from(name.trim())[0] ?? "؟";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      className={`player-tile ${selected ? "is-selected" : ""}`}
      style={accentStyle(accent)}
    >
      <span className="tile-avatar">{initial}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold truncate">
          {name}
          {isYou && <span className="ms-1 text-[10px] text-white/55">(أنت)</span>}
        </span>
        <span className="block text-[11px] tile-label">
          {selected ? selectedLabel : idleLabel}
        </span>
      </span>
      {selected && <span className="tile-check">✓</span>}
    </button>
  );
}

export function StatusChips({
  alivePlayers,
  eliminatedPlayers,
  myPlayerId,
}: {
  alivePlayers: Player[];
  eliminatedPlayers: Player[];
  myPlayerId: string;
}) {
  const silencedNames = alivePlayers
    .filter((p) => p.isSilencedToday)
    .map((p) => p.name);

  return (
    <div className="inset-box p-4 space-y-3">
      <div className="flex items-center justify-between text-xs text-white/60">
        <span>اللاعبون الأحياء ({alivePlayers.length})</span>
        {silencedNames.length > 0 && (
          <span className="text-amber-300">
            مسكّت: {silencedNames.join("، ")}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {alivePlayers.map((p) => {
          const isSilenced = Boolean(p.isSilencedToday);
          return (
            <span
              key={p.id}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold ${
                isSilenced
                  ? "bg-amber-500/15 border-amber-400/60 text-amber-200"
                  : "bg-[#141318] border-white/15 text-[#F5EFE6]"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isSilenced ? "bg-amber-400" : "bg-emerald-400"
                }`}
              />
              <span>{p.name}</span>
              {p.id === myPlayerId && (
                <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] text-white/80">
                  أنت
                </span>
              )}
              {isSilenced && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/25 text-[10px] font-bold text-amber-300">
                  مسكّت
                </span>
              )}
            </span>
          );
        })}
      </div>

      {eliminatedPlayers.length > 0 && (
        <div className="pt-2.5 border-t border-white/10 space-y-2">
          <p className="text-[11px] text-white/45">
            المستبعدون ({eliminatedPlayers.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {eliminatedPlayers.map((p) => {
              const meta = ROLE_META[p.role];
              return (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#141318]/80 border border-white/10 text-[11px] text-white/55"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ background: meta.accent }}
                  />
                  <span className="line-through">{p.name}</span>
                  <span style={{ color: meta.accent }}>{meta.arabicName}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}