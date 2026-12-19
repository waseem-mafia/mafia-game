import type { CharacterRole, RoomSettings } from "../types/game";

export const MIN_PLAYERS = 4;

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  mafiaCount: 1,
  enableRighteousBoy: true,
};

export interface RoleInfo {
  arabicName: string;
  shortAbility: string;
  badgeBg: string;
  /** لون الشخصية المستخدم في البطاقة والتحديد (عرض فقط) */
  accent: string;
  /** عبارة قصيرة تظهر على البطاقة (عرض فقط) */
  tagline: string;
  /** اسم الفريق للعرض فقط */
  team: "mafia" | "citizens";
}

export const ROLE_META: Record<CharacterRole, RoleInfo> = {
  mafia_boss: {
    arabicName: "شيخ المافيا",
    shortAbility:
      "يختار هدف الاغتيال في الليل (لا يغتال نفسه أو زميله)، ويتولى التسكيت أيضاً إذا خرج زميله أو إذا كان هو فرد المافيا الوحيد.",
    badgeBg: "bg-[#7A1220]/25 border-[#7A1220] text-[#F5EFE6]",
    accent: "#D0475A",
    tagline: "يأمر فيُنفَّذ",
    team: "mafia",
  },
  mafia_silencer: {
    arabicName: "مافيا التسكيت",
    shortAbility:
      "يختار إجبارياً لاعباً لتسكيته في الليل فيُمنع من الكلام نهاراً لكنه يصوّت، ويتولى الاغتيال أيضاً إذا خرج زميله.",
    badgeBg: "bg-[#5A0E18]/30 border-[#C8A45D]/50 text-[#F5EFE6]",
    accent: "#C8A45D",
    tagline: "يُسكِت من يشاء",
    team: "mafia",
  },
  hospital: {
    arabicName: "المستشفى",
    shortAbility:
      "يختار إجبارياً لاعباً لحمايته من الاغتيال في الليل (ويمكنه حماية نفسه) ما دام على قيد الحياة.",
    badgeBg: "bg-emerald-950/50 border-emerald-600/50 text-emerald-200",
    accent: "#34D399",
    tagline: "يحمي من يختار",
    team: "citizens",
  },
  good_citizen: {
    arabicName: "مواطن صالح",
    shortAbility:
      "يحلل أحداث الليل والنهار ويشارك في التصويت لكشف أفراد المافيا وإقصائهم.",
    badgeBg: "bg-[#1F1D26] border-white/15 text-[#F5EFE6]",
    accent: "#E6DCC8",
    tagline: "صوت المدينة",
    team: "citizens",
  },
  righteous_boy: {
    arabicName: "الولد الصالح",
    shortAbility:
      "من فريق المواطنين: إذا قُتل ليلاً يخرج بشكل طبيعي، أما إذا خرج بتصويت النهار (عند تفعيل البطاقة من الإعدادات) فتظهر له قائمة خاصة ليختار لاعباً واحداً من الأحياء (غير نفسه وغير المقصيين سابقاً) ليخرج معه.",
    badgeBg: "bg-sky-950/50 border-sky-500/50 text-sky-200",
    accent: "#4CC3F5",
    tagline: "ضمير المدينة",
    team: "citizens",
  },
};

function randomIntBelow(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;

  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    const maxUint32 = 0xffffffff;
    const limit = maxUint32 - (maxUint32 % maxExclusive);
    const buffer = new Uint32Array(1);

    while (true) {
      globalThis.crypto.getRandomValues(buffer);
      if (buffer[0] < limit) {
        return buffer[0] % maxExclusive;
      }
    }
  }

  return Math.floor(Math.random() * maxExclusive);
}

export function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomIntBelow(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function assignRolesRandomly(
  playerCount: number,
  settings: RoomSettings = DEFAULT_ROOM_SETTINGS
): CharacterRole[] {
  const roles: CharacterRole[] = [];

  const desiredMafia = settings.mafiaCount === 2 ? 2 : 1;
  const maxAllowedMafia = Math.max(1, playerCount - 1);
  const actualMafiaCount = Math.min(desiredMafia, maxAllowedMafia);

  if (actualMafiaCount >= 2) {
    roles.push("mafia_boss", "mafia_silencer");
  } else {
    roles.push("mafia_boss");
  }

  if (playerCount - roles.length >= 1) {
    roles.push("hospital");
  }

  if (settings.enableRighteousBoy && playerCount - roles.length >= 1) {
    roles.push("righteous_boy");
  }

  while (roles.length < playerCount) {
    roles.push("good_citizen");
  }

  return shuffleArray(roles);
}
