import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { get, onValue, ref, remove, set, update } from "firebase/database";
import {
  DEFAULT_ROOM_SETTINGS,
  MIN_PLAYERS,
  ROLE_META,
  assignRolesRandomly,
  shuffleArray,
} from "./config/gameRules";
import { db } from "./firebase";
import type {
  CharacterRole,
  GamePhase,
  NightActions,
  NightOutcome,
  Player,
  RighteousBoyChoiceState,
  RoomSettings,
  RoomState,
  VictoryState,
  VoteOutcome,
} from "./types/game";
import {
  EliminationCard,
  FlipRoleCard,
  Panel,
  PanelHeader,
  PlayerTile,
  Pill,
  RoleCard,
  RoleEmblem,
  StatusChips,
  WaitNote,
  accentStyle,
} from "./components/GameUI";

const STORAGE_ROOM_KEY = "mafia_active_room_code";
const STORAGE_PLAYER_KEY = "mafia_my_player_id";
const STALE_ROOM_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const CRIMSON = "#D0475A";
const GOLD = "#C8A45D";
const EMERALD = "#34D399";
const SKY = "#4CC3F5";

const NIGHT_PHASES: GamePhase[] = [
  "night_boss",
  "night_silencer",
  "night_hospital",
  "night_pending_reveal",
];
const DAY_PHASES: GamePhase[] = [
  "first_day_intro",
  "night_results",
  "day_discussion",
  "voting",
  "righteous_boy_choice",
  "vote_result",
];

type RoomStateWithMeta = RoomState & { createdAt?: number };

function getSavedSession(): {
  roomCode: string;
  playerId: string;
  inviteCode: string;
} {
  try {
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get("room")?.trim().toUpperCase() ?? "";

    return {
      roomCode: localStorage.getItem(STORAGE_ROOM_KEY) ?? "",
      playerId: localStorage.getItem(STORAGE_PLAYER_KEY) ?? "",
      inviteCode,
    };
  } catch {
    return { roomCode: "", playerId: "", inviteCode: "" };
  }
}

function syncSessionToStorageAndUrl(roomCode: string, playerId: string) {
  try {
    if (roomCode && playerId) {
      localStorage.setItem(STORAGE_ROOM_KEY, roomCode);
      localStorage.setItem(STORAGE_PLAYER_KEY, playerId);
    } else {
      localStorage.removeItem(STORAGE_ROOM_KEY);
      localStorage.removeItem(STORAGE_PLAYER_KEY);
    }

    const url = new URL(window.location.href);
    if (url.searchParams.has("room") || url.searchParams.has("pid")) {
      url.searchParams.delete("room");
      url.searchParams.delete("pid");
      window.history.replaceState({}, "", url.toString());
    }
  } catch {
    // تجاهل في حال تقييد المتصفح
  }
}

function isRoomFromDifferentDayOrExpired(val: RoomStateWithMeta): boolean {
  const createdAt = val.createdAt;
  if (!createdAt || typeof createdAt !== "number") return false;

  const now = Date.now();
  if (now - createdAt > STALE_ROOM_MAX_AGE_MS) return true;

  const createdDate = new Date(createdAt);
  const today = new Date(now);
  const sameDay =
    createdDate.getFullYear() === today.getFullYear() &&
    createdDate.getMonth() === today.getMonth() &&
    createdDate.getDate() === today.getDate();

  return !sameDay;
}

function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function isMafiaRole(role: Player["role"]): boolean {
  return role === "mafia_boss" || role === "mafia_silencer";
}

function evaluateVictory(list: Player[]): VictoryState | null {
  const alive = list.filter((p) => p.status === "alive");
  const aliveMafia = alive.filter((p) => isMafiaRole(p.role));
  const aliveOthers = alive.filter((p) => !isMafiaRole(p.role));

  if (aliveMafia.length === 0) {
    return {
      winner: "citizens",
      reason: "تم القضاء على جميع أفراد المافيا واستعادت المدينة أمانها.",
    };
  }

  if (aliveMafia.length >= aliveOthers.length) {
    return {
      winner: "mafia",
      reason:
        "سيطرت المافيا على الأغلبية العددية بين الأحياء وحسمت اللعبة لصالحها.",
    };
  }

  return null;
}

const EMPTY_NIGHT_ACTIONS: NightActions = {
  killTargetId: null,
  silenceTargetId: null,
  protectTargetId: null,
};

const ALL_ROLES = Object.keys(ROLE_META) as CharacterRole[];

export default function App() {
  const savedSession = useMemo(() => getSavedSession(), []);
  const [screen, setScreen] = useState<"home" | "game" | "rules">(
    savedSession.roomCode && savedSession.playerId ? "game" : "home"
  );
  const [playerName, setPlayerName] = useState("");
  const [joinCodeInput, setJoinCodeInput] = useState(savedSession.inviteCode);
  const [activeRoomCode, setActiveRoomCode] = useState(savedSession.roomCode);
  const [myPlayerId, setMyPlayerId] = useState(savedSession.playerId);
  const [isRestoringSession, setIsRestoringSession] = useState(
    Boolean(savedSession.roomCode && savedSession.playerId)
  );
  const [roomData, setRoomData] = useState<RoomState | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [isRoleVisible, setIsRoleVisible] = useState<boolean>(false);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [draftMafiaCount, setDraftMafiaCount] = useState<1 | 2>(1);
  const [draftEnableRighteousBoy, setDraftEnableRighteousBoy] =
    useState<boolean>(true);

  const [isEndGameConfirmOpen, setIsEndGameConfirmOpen] = useState(false);

  useEffect(() => {
    syncSessionToStorageAndUrl(activeRoomCode, myPlayerId);
  }, [activeRoomCode, myPlayerId]);

  useEffect(() => {
    if (!activeRoomCode) {
      setIsRestoringSession(false);
      return;
    }

    const roomRef = ref(db, `rooms/${activeRoomCode}`);
    const unsubscribe = onValue(roomRef, (snapshot) => {
      setIsRestoringSession(false);

      if (!snapshot.exists()) {
        syncSessionToStorageAndUrl("", "");
        setScreen("home");
        setActiveRoomCode("");
        setMyPlayerId("");
        setRoomData(null);
        setIsRoleVisible(false);
        setIsSettingsOpen(false);
        setIsEndGameConfirmOpen(false);
        return;
      }

      const val = snapshot.val() as RoomStateWithMeta;
      const stillInRoom = Boolean(myPlayerId && val.players?.[myPlayerId]);

      if (!stillInRoom) {
        syncSessionToStorageAndUrl("", "");
        setScreen("home");
        setActiveRoomCode("");
        setMyPlayerId("");
        setRoomData(null);
        setIsRoleVisible(false);
        setIsSettingsOpen(false);
        setIsEndGameConfirmOpen(false);
        setErrorMsg("انتهت جلستك في الغرفة أو تم إخراجك بواسطة المضيف.");
        return;
      }

      if (isRoomFromDifferentDayOrExpired(val)) {
        syncSessionToStorageAndUrl("", "");
        setScreen("home");
        setActiveRoomCode("");
        setMyPlayerId("");
        setRoomData(null);
        setIsRoleVisible(false);
        setIsSettingsOpen(false);
        setIsEndGameConfirmOpen(false);
        setErrorMsg("تم إنهاء الجلسة السابقة تلقائياً لأنها من يوم سابق.");
        return;
      }

      setRoomData(val);
      setScreen("game");
    });

    return () => unsubscribe();
  }, [activeRoomCode, myPlayerId]);

  const players = useMemo(() => {
    if (!roomData?.players) return [];
    return Object.values(roomData.players);
  }, [roomData]);

  const me = useMemo(
    () => players.find((p) => p.id === myPlayerId) ?? null,
    [players, myPlayerId]
  );

  const settings: RoomSettings = useMemo(
    () => ({
      mafiaCount: roomData?.settings?.mafiaCount ?? DEFAULT_ROOM_SETTINGS.mafiaCount,
      enableRighteousBoy:
        roomData?.settings?.enableRighteousBoy ??
        DEFAULT_ROOM_SETTINGS.enableRighteousBoy,
    }),
    [roomData?.settings]
  );

  const isAliveMe = me?.status === "alive";
  const isHost = me?.permission === "host";
  const phase: GamePhase = roomData?.phase ?? "lobby";
  const dayNumber: number = roomData?.dayNumber ?? 1;
  const nightActions: NightActions =
    roomData?.nightActions ?? EMPTY_NIGHT_ACTIONS;
  const nightOutcome: NightOutcome | null = roomData?.nightOutcome ?? null;
  const voteTargetId: string = roomData?.voteTargetId ?? "";
  const voteOutcome: VoteOutcome | null = roomData?.voteOutcome ?? null;
  const righteousBoyChoice: RighteousBoyChoiceState | null =
    roomData?.righteousBoyChoice ?? null;
  const victoryState: VictoryState | null = roomData?.victoryState ?? null;
  const pendingVictoryState: VictoryState | null =
    roomData?.pendingVictoryState ?? null;

  const alivePlayers = useMemo(
    () => players.filter((p) => p.status === "alive"),
    [players]
  );

  const eliminatedPlayers = useMemo(
    () => players.filter((p) => p.status !== "alive"),
    [players]
  );

  const aliveMafiaPlayers = useMemo(
    () => alivePlayers.filter((p) => isMafiaRole(p.role)),
    [alivePlayers]
  );

  const hasAliveBoss = useMemo(
    () => alivePlayers.some((p) => p.role === "mafia_boss"),
    [alivePlayers]
  );

  const hasAliveSilencer = useMemo(
    () => alivePlayers.some((p) => p.role === "mafia_silencer"),
    [alivePlayers]
  );

  const hasAliveHospital = useMemo(
    () => alivePlayers.some((p) => p.role === "hospital"),
    [alivePlayers]
  );

  const combinedSingleMafiaId = useMemo(() => {
    if (aliveMafiaPlayers.length === 1) {
      return aliveMafiaPlayers[0].id;
    }
    return null;
  }, [aliveMafiaPlayers]);

  const canActAsKillBoss = useMemo(() => {
    if (!me || !isAliveMe) return false;
    if (me.role === "mafia_boss") return true;
    if (!hasAliveBoss && combinedSingleMafiaId === me.id) return true;
    return false;
  }, [me, isAliveMe, hasAliveBoss, combinedSingleMafiaId]);

  const canActAsSilencer = useMemo(() => {
    if (!me || !isAliveMe) return false;
    if (me.role === "mafia_silencer") return true;
    if (!hasAliveSilencer && combinedSingleMafiaId === me.id) return true;
    return false;
  }, [me, isAliveMe, hasAliveSilencer, combinedSingleMafiaId]);

  const canActAsHospital = useMemo(() => {
    return Boolean(me && isAliveMe && me.role === "hospital");
  }, [me, isAliveMe]);

  const killableTargets = useMemo(
    () => alivePlayers.filter((p) => !isMafiaRole(p.role)),
    [alivePlayers]
  );

  const canSilenceTonight = useMemo(() => {
    return aliveMafiaPlayers.length > 0;
  }, [aliveMafiaPlayers.length]);

  const righteousBoyEligibleTargets = useMemo(() => {
    if (!righteousBoyChoice) return [];
    return players.filter(
      (p) => p.status === "alive" && p.id !== righteousBoyChoice.boyPlayerId
    );
  }, [players, righteousBoyChoice]);

  const handleGoHome = () => {
    syncSessionToStorageAndUrl("", "");
    setScreen("home");
    setActiveRoomCode("");
    setMyPlayerId("");
    setRoomData(null);
    setErrorMsg("");
    setIsRoleVisible(false);
    setIsSettingsOpen(false);
    setIsEndGameConfirmOpen(false);
  };

  const patchRoom = async (partial: Partial<RoomState>) => {
    if (!activeRoomCode) return;
    await update(ref(db, `rooms/${activeRoomCode}`), partial);
  };

  const openSettingsModal = () => {
    setDraftMafiaCount(settings.mafiaCount);
    setDraftEnableRighteousBoy(settings.enableRighteousBoy);
    setIsSettingsOpen(true);
  };

  const handleSaveSettings = async () => {
    if (!isHost) return;
    setErrorMsg("");
    await patchRoom({
      settings: {
        mafiaCount: draftMafiaCount,
        enableRighteousBoy: draftEnableRighteousBoy,
      },
    });
    setIsSettingsOpen(false);
  };

  const handleKickPlayer = async (targetPlayerId: string) => {
    if (!isHost || !activeRoomCode || phase !== "lobby") return;
    if (targetPlayerId === myPlayerId) return;
    setErrorMsg("");
    await remove(ref(db, `rooms/${activeRoomCode}/players/${targetPlayerId}`));
  };

  const handleConfirmEndGameToLobby = async () => {
    if (!isHost) return;
    setErrorMsg("");
    setIsEndGameConfirmOpen(false);
    setIsRoleVisible(false);

    const resetPlayersMap: Record<string, Player> = {};
    for (const p of players) {
      resetPlayersMap[p.id] = {
        ...p,
        role: "good_citizen",
        status: "alive",
        isSilencedToday: false,
        hasConfirmedRole: false,
      };
    }

    await patchRoom({
      phase: "lobby",
      dayNumber: 1,
      players: resetPlayersMap,
      nightActions: EMPTY_NIGHT_ACTIONS,
      nightOutcome: null,
      voteTargetId: null,
      voteOutcome: null,
      righteousBoyChoice: null,
      victoryState: null,
      pendingVictoryState: null,
    });
  };

  const resolveNightWithActions = async (
    currentPlayers: Player[],
    actions: NightActions,
    holdForAdminReveal = false
  ) => {
    const currentAlive = currentPlayers.filter((p) => p.status === "alive");
    const currentKillable = currentAlive.filter((p) => !isMafiaRole(p.role));
    const hospitalAlive = currentAlive.some((p) => p.role === "hospital");
    const mafiaAliveCount = currentAlive.filter((p) =>
      isMafiaRole(p.role)
    ).length;
    const silenceActive = mafiaAliveCount > 0;

    const killTarget = currentKillable.find(
      (p) => p.id === actions.killTargetId
    );
    const silenceTarget = silenceActive
      ? currentAlive.find((p) => p.id === actions.silenceTargetId)
      : null;
    const protectTarget = hospitalAlive
      ? currentAlive.find((p) => p.id === actions.protectTargetId)
      : null;

    const wasProtected =
      Boolean(killTarget) &&
      Boolean(protectTarget) &&
      killTarget?.id === protectTarget?.id;

    const summaryLines: string[] = [];
    let eliminatedId: string | null = null;
    let eliminatedName: string | null = null;
    let eliminatedRole: Player["role"] | null = null;

    if (killTarget) {
      if (wasProtected) {
        summaryLines.push("فشلت عملية الاغتيال.");
      } else {
        eliminatedId = killTarget.id;
        eliminatedName = killTarget.name;
        eliminatedRole = killTarget.role;
        summaryLines.push(
          `تم اغتيال ${killTarget.name} خلال الليل — كرته: ${
            ROLE_META[killTarget.role].arabicName
          }.`
        );
      }
    }

    let silencedId: string | null = null;
    let silencedName: string | null = null;

    if (silenceTarget) {
      silencedId = silenceTarget.id;
      silencedName = silenceTarget.name;
      summaryLines.push(
        `تم تسكيت ${silenceTarget.name} لليوم الحالي (لا يمكنه الكلام في النقاش لكن يحق له التصويت).`
      );
    }

    const updatedPlayers = currentPlayers.map((p) => ({
      ...p,
      status: p.id === eliminatedId ? ("eliminated" as const) : p.status,
      isSilencedToday: p.id === silencedId,
    }));

    const playersMap: Record<string, Player> = {};
    for (const p of updatedPlayers) {
      playersMap[p.id] = p;
    }

    const outcome: NightOutcome = {
      eliminatedPlayerId: eliminatedId,
      eliminatedPlayerName: eliminatedName,
      eliminatedPlayerRole: eliminatedRole,
      wasProtected,
      silencedPlayerId: silencedId,
      silencedPlayerName: silencedName,
      summaryLines,
    };

    const winAfterNight = evaluateVictory(updatedPlayers);

    if (holdForAdminReveal) {
      await patchRoom({
        players: playersMap,
        nightOutcome: outcome,
        righteousBoyChoice: null,
        pendingVictoryState: winAfterNight,
        phase: "night_pending_reveal",
      });
      return;
    }

    if (winAfterNight) {
      await patchRoom({
        players: playersMap,
        nightOutcome: outcome,
        righteousBoyChoice: null,
        victoryState: winAfterNight,
        pendingVictoryState: null,
        phase: "victory",
      });
      return;
    }

    await patchRoom({
      players: playersMap,
      nightOutcome: outcome,
      righteousBoyChoice: null,
      pendingVictoryState: null,
      phase: "night_results",
    });
  };

  const handleRevealNightResultsByAdmin = async () => {
    if (!isHost) return;
    setErrorMsg("");

    if (pendingVictoryState) {
      await patchRoom({
        victoryState: pendingVictoryState,
        pendingVictoryState: null,
        phase: "victory",
      });
      return;
    }

    await patchRoom({
      pendingVictoryState: null,
      phase: "night_results",
    });
  };

  const handleCreateRoom = async () => {
    const trimmed = playerName.trim();
    if (!trimmed) {
      setErrorMsg("يرجى إدخال اسمك أولاً قبل إنشاء الغرفة.");
      return;
    }
    setErrorMsg("");

    const code = generateRoomCode();
    const hostId = crypto.randomUUID();
    const hostPlayer: Player = {
      id: hostId,
      name: trimmed,
      permission: "host",
      role: "good_citizen",
      status: "alive",
      isSilencedToday: false,
      hasConfirmedRole: false,
    };

    const initialState: RoomStateWithMeta = {
      roomCode: code,
      createdAt: Date.now(),
      phase: "lobby",
      dayNumber: 1,
      settings: { ...DEFAULT_ROOM_SETTINGS },
      players: { [hostId]: hostPlayer },
      nightActions: EMPTY_NIGHT_ACTIONS,
      nightOutcome: null,
      voteTargetId: null,
      voteOutcome: null,
      righteousBoyChoice: null,
      victoryState: null,
      pendingVictoryState: null,
    };

    try {
      await set(ref(db, `rooms/${code}`), initialState);
      syncSessionToStorageAndUrl(code, hostId);
      setActiveRoomCode(code);
      setMyPlayerId(hostId);
      setIsRoleVisible(false);
      setIsSettingsOpen(false);
      setIsEndGameConfirmOpen(false);
      setScreen("game");
    } catch {
      setErrorMsg(
        "تعذر إنشاء الغرفة، تحقق من اتصالك بالإنترنت وإعدادات قاعدة البيانات."
      );
    }
  };

  const handleJoinRoom = async () => {
    const trimmedName = playerName.trim();
    const trimmedCode = joinCodeInput.trim().toUpperCase();
    if (!trimmedName) {
      setErrorMsg("يرجى إدخال اسمك أولاً.");
      return;
    }
    if (trimmedCode.length < 4) {
      setErrorMsg("يرجى إدخال رمز الغرفة الصحيح.");
      return;
    }
    setErrorMsg("");

    try {
      const snap = await get(ref(db, `rooms/${trimmedCode}`));
      if (!snap.exists()) {
        setErrorMsg("الغرفة غير موجودة، تأكد من رمز الغرفة.");
        return;
      }

      const existing = snap.val() as RoomStateWithMeta;
      if (isRoomFromDifferentDayOrExpired(existing)) {
        setErrorMsg("هذه الغرفة منتهية أو من يوم سابق، أنشئ غرفة جديدة.");
        return;
      }

      const existingPlayers = Object.values(existing.players ?? {});
      const matchedPlayer = existingPlayers.find(
        (p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );

      if (existing.phase !== "lobby") {
        if (!matchedPlayer) {
          setErrorMsg(
            "اللعبة بدأت بالفعل في هذه الغرفة ولا يوجد لاعب مسجل بهذا الاسم."
          );
          return;
        }

        syncSessionToStorageAndUrl(trimmedCode, matchedPlayer.id);
        setActiveRoomCode(trimmedCode);
        setMyPlayerId(matchedPlayer.id);
        setIsRoleVisible(false);
        setIsSettingsOpen(false);
        setIsEndGameConfirmOpen(false);
        setScreen("game");
        return;
      }

      if (matchedPlayer) {
        setErrorMsg("هذا الاسم مستخدم بالفعل في الغرفة، اختر اسماً آخر.");
        return;
      }

      const newId = crypto.randomUUID();
      const newPlayer: Player = {
        id: newId,
        name: trimmedName,
        permission: "player",
        role: "good_citizen",
        status: "alive",
        isSilencedToday: false,
        hasConfirmedRole: false,
      };

      await set(ref(db, `rooms/${trimmedCode}/players/${newId}`), newPlayer);
      syncSessionToStorageAndUrl(trimmedCode, newId);
      setActiveRoomCode(trimmedCode);
      setMyPlayerId(newId);
      setIsRoleVisible(false);
      setIsSettingsOpen(false);
      setIsEndGameConfirmOpen(false);
      setScreen("game");
    } catch {
      setErrorMsg("تعذر الانضمام للغرفة، تحقق من الاتصال بالإنترنت.");
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(activeRoomCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg("تعذر نسخ الرمز تلقائياً، انسخه يدوياً من الشاشة.");
    }
  };

  const handleStartGame = async () => {
    if (!isHost) return;
    if (players.length < MIN_PLAYERS) {
      setErrorMsg(`الحد الأدنى لبدء اللعبة هو ${MIN_PLAYERS} لاعبين.`);
      return;
    }
    setErrorMsg("");

    const shuffledPlayers = shuffleArray(players);
    const assignedRoles = shuffleArray(
      assignRolesRandomly(shuffledPlayers.length, settings)
    );

    const playersMap: Record<string, Player> = {};
    shuffledPlayers.forEach((p, idx) => {
      playersMap[p.id] = {
        ...p,
        role: assignedRoles[idx],
        status: "alive",
        isSilencedToday: false,
        hasConfirmedRole: false,
      };
    });

    setIsRoleVisible(false);
    await patchRoom({
      players: playersMap,
      phase: "role_reveal",
      dayNumber: 1,
      nightActions: EMPTY_NIGHT_ACTIONS,
      nightOutcome: null,
      voteTargetId: null,
      voteOutcome: null,
      righteousBoyChoice: null,
      victoryState: null,
      pendingVictoryState: null,
    });
  };

  const handleConfirmMyRole = async () => {
    if (!myPlayerId || !activeRoomCode) return;
    await update(ref(db, `rooms/${activeRoomCode}/players/${myPlayerId}`), {
      hasConfirmedRole: true,
    });
    setIsRoleVisible(false);
  };

  const allConfirmedRoles =
    players.length > 0 && players.every((p) => p.hasConfirmedRole);

  const handleEnterNight = async () => {
    if (!isHost) return;
    setErrorMsg("");

    const playersMap: Record<string, Player> = {};
    for (const p of players) {
      playersMap[p.id] = {
        ...p,
        isSilencedToday: false,
      };
    }

    await patchRoom({
      players: playersMap,
      nightActions: EMPTY_NIGHT_ACTIONS,
      nightOutcome: null,
      voteOutcome: null,
      righteousBoyChoice: null,
      pendingVictoryState: null,
      phase: "night_boss",
    });
  };

  const handleConfirmBossAction = async () => {
    if (!canActAsKillBoss) return;
    if (!nightActions.killTargetId) {
      setErrorMsg("يرجى اختيار هدف الاغتيال قبل الانتقال.");
      return;
    }
    setErrorMsg("");
    if (canSilenceTonight) {
      await patchRoom({ phase: "night_silencer" });
    } else if (hasAliveHospital) {
      await patchRoom({ phase: "night_hospital" });
    } else {
      await resolveNightWithActions(
        players,
        {
          ...nightActions,
          silenceTargetId: null,
          protectTargetId: null,
        },
        true
      );
    }
  };

  const handleConfirmSilencerAction = async () => {
    if (!canActAsSilencer) return;
    if (canSilenceTonight && !nightActions.silenceTargetId) {
      setErrorMsg("التسكيت إجباري — يرجى اختيار لاعب لتسكيته.");
      return;
    }
    setErrorMsg("");
    if (hasAliveHospital) {
      await patchRoom({ phase: "night_hospital" });
    } else {
      await resolveNightWithActions(
        players,
        {
          ...nightActions,
          protectTargetId: null,
        },
        true
      );
    }
  };

  const handleConfirmHospitalAndResolveNight = async () => {
    if (!canActAsHospital) return;
    if (!nightActions.protectTargetId) {
      setErrorMsg("حماية المستشفى إجبارية — يرجى اختيار لاعب لحمايته.");
      return;
    }
    setErrorMsg("");
    await resolveNightWithActions(players, nightActions, true);
  };

  const handleStartDayDiscussion = async () => {
    if (!isHost) return;
    setErrorMsg("");
    await patchRoom({
      voteTargetId: null,
      voteOutcome: null,
      righteousBoyChoice: null,
      phase: "day_discussion",
    });
  };

  const handleConfirmVote = async () => {
    if (!isHost) return;
    setErrorMsg("");

    if (!voteTargetId) {
      await patchRoom({
        voteOutcome: {
          eliminatedPlayerId: null,
          eliminatedPlayerName: null,
          eliminatedPlayerRole: null,
          companionEliminatedPlayerId: null,
          companionEliminatedPlayerName: null,
          companionEliminatedPlayerRole: null,
          message: "لم يتم إقصاء أي لاعب اليوم (امتناع أو تعادل في التصويت).",
        },
        righteousBoyChoice: null,
        phase: "vote_result",
      });
      return;
    }

    const target = players.find((p) => p.id === voteTargetId);
    const updatedPlayers = players.map((p) =>
      p.id === voteTargetId ? { ...p, status: "eliminated" as const } : p
    );

    const playersMap: Record<string, Player> = {};
    for (const p of updatedPlayers) {
      playersMap[p.id] = p;
    }

    const isVotedRighteousBoy =
      Boolean(target) &&
      target?.role === "righteous_boy" &&
      settings.enableRighteousBoy;

    const remainingAliveAfterBoy = updatedPlayers.filter(
      (p) => p.status === "alive" && p.id !== target?.id
    );

    if (isVotedRighteousBoy && target && remainingAliveAfterBoy.length > 0) {
      await patchRoom({
        players: playersMap,
        voteOutcome: {
          eliminatedPlayerId: target.id,
          eliminatedPlayerName: target.name,
          eliminatedPlayerRole: target.role,
          companionEliminatedPlayerId: null,
          companionEliminatedPlayerName: null,
          companionEliminatedPlayerRole: null,
          message: `تم إقصاء ${target.name} (الولد الصالح) بتصويت المدينة في اليوم ${dayNumber}.`,
        },
        righteousBoyChoice: {
          boyPlayerId: target.id,
          boyPlayerName: target.name,
          selectedTargetId: null,
        },
        phase: "righteous_boy_choice",
      });
      return;
    }

    await patchRoom({
      players: playersMap,
      voteOutcome: {
        eliminatedPlayerId: target ? target.id : null,
        eliminatedPlayerName: target ? target.name : null,
        eliminatedPlayerRole: target ? target.role : null,
        companionEliminatedPlayerId: null,
        companionEliminatedPlayerName: null,
        companionEliminatedPlayerRole: null,
        message: target
          ? `تم إقصاء ${target.name} بتصويت المدينة في اليوم ${dayNumber}.`
          : "تم إنهاء التصويت.",
      },
      righteousBoyChoice: null,
      phase: "vote_result",
    });
  };

  const handleSelectRighteousBoyTarget = async (targetId: string) => {
    if (!righteousBoyChoice || myPlayerId !== righteousBoyChoice.boyPlayerId) {
      return;
    }
    setErrorMsg("");
    await patchRoom({
      righteousBoyChoice: {
        ...righteousBoyChoice,
        selectedTargetId: targetId,
      },
    });
  };

  const handleConfirmRighteousBoyChoice = async () => {
    if (!righteousBoyChoice || myPlayerId !== righteousBoyChoice.boyPlayerId) {
      return;
    }
    if (!righteousBoyChoice.selectedTargetId) {
      setErrorMsg("يرجى اختيار لاعب واحد ليخرج معك.");
      return;
    }

    const companion = players.find(
      (p) => p.id === righteousBoyChoice.selectedTargetId
    );
    if (!companion || companion.status !== "alive") {
      setErrorMsg("اللاعب المختار غير متاح.");
      return;
    }

    setErrorMsg("");

    const updatedPlayers = players.map((p) =>
      p.id === companion.id ? { ...p, status: "eliminated" as const } : p
    );
    const playersMap: Record<string, Player> = {};
    for (const p of updatedPlayers) {
      playersMap[p.id] = p;
    }

    const updatedVoteOutcome: VoteOutcome = {
      eliminatedPlayerId:
        voteOutcome?.eliminatedPlayerId ?? righteousBoyChoice.boyPlayerId,
      eliminatedPlayerName:
        voteOutcome?.eliminatedPlayerName ?? righteousBoyChoice.boyPlayerName,
      eliminatedPlayerRole: voteOutcome?.eliminatedPlayerRole ?? "righteous_boy",
      companionEliminatedPlayerId: companion.id,
      companionEliminatedPlayerName: companion.name,
      companionEliminatedPlayerRole: companion.role,
      message: `تم إقصاء ${righteousBoyChoice.boyPlayerName} (الولد الصالح) واختار أن يخرج معه ${companion.name} في اليوم ${dayNumber}.`,
    };

    await patchRoom({
      players: playersMap,
      voteOutcome: updatedVoteOutcome,
      righteousBoyChoice: null,
      phase: "vote_result",
    });
  };

  const handleProceedAfterVoteResult = async () => {
    if (!isHost) return;
    const winAfterVote = evaluateVictory(players);
    if (winAfterVote) {
      await patchRoom({
        victoryState: winAfterVote,
        pendingVictoryState: null,
        phase: "victory",
      });
      return;
    }

    const playersMap: Record<string, Player> = {};
    for (const p of players) {
      playersMap[p.id] = {
        ...p,
        isSilencedToday: false,
      };
    }

    await patchRoom({
      players: playersMap,
      dayNumber: dayNumber + 1,
      nightActions: EMPTY_NIGHT_ACTIONS,
      nightOutcome: null,
      voteOutcome: null,
      righteousBoyChoice: null,
      pendingVictoryState: null,
      phase: "night_boss",
    });
  };

  const isRighteousBoyChoosingMe =
    phase === "righteous_boy_choice" &&
    Boolean(righteousBoyChoice) &&
    myPlayerId === righteousBoyChoice?.boyPlayerId;

  const showAdminEndGameButton =
    screen === "game" && phase !== "lobby" && isHost;

  const roleOf = (
    id: string | null | undefined,
    stored: CharacterRole | null | undefined
  ): CharacterRole | null => {
    if (stored) return stored;
    if (!id) return null;
    return players.find((p) => p.id === id)?.role ?? null;
  };

  const voteElimRole = roleOf(
    voteOutcome?.eliminatedPlayerId,
    voteOutcome?.eliminatedPlayerRole
  );
  const voteCompanionRole = roleOf(
    voteOutcome?.companionEliminatedPlayerId,
    voteOutcome?.companionEliminatedPlayerRole
  );
  const nightElimRole = roleOf(
    nightOutcome?.eliminatedPlayerId,
    nightOutcome?.eliminatedPlayerRole
  );

  const sceneClass =
    screen !== "game"
      ? "scene-lobby"
      : NIGHT_PHASES.includes(phase)
        ? "scene-night"
        : DAY_PHASES.includes(phase)
          ? "scene-day"
          : "scene-lobby";

  const gameReady = !isRestoringSession && screen === "game";

  const renderChips = () => (
    <StatusChips
      alivePlayers={alivePlayers}
      eliminatedPlayers={eliminatedPlayers}
      myPlayerId={myPlayerId}
    />
  );

  const renderStateBox = () => (
    <div className="inset-box p-3.5 text-right space-y-2 text-xs">
      <div className="flex justify-between text-white/65">
        <span>حالتك الحالية:</span>
        <span className="font-semibold text-[#F5EFE6]">
          {isAliveMe ? "على قيد الحياة" : "مستبعد (منتهي الدور)"}
        </span>
      </div>
      <div className="flex justify-between text-white/65">
        <span>الأحياء في المدينة:</span>
        <span className="font-semibold text-[#C8A45D]">
          {alivePlayers.length} لاعبين
        </span>
      </div>
    </div>
  );

  const renderNightWait = (opts: {
    badge: string;
    aliveTitle: string;
    aliveBody: string;
    extra: ReactNode;
  }) => (
    <div className="space-y-4 text-center py-2">
      <Pill>{opts.badge}</Pill>
      <h2 className="font-display text-xl font-bold text-[#F5EFE6]">
        {isAliveMe ? opts.aliveTitle : "انتهى دورك في اللعبة"}
      </h2>
      <p className="text-xs text-white/70 leading-relaxed">
        {isAliveMe
          ? opts.aliveBody
          : "تم إقصاؤك من اللعبة ولا توجد لك أي قوائم أو أدوار بعد الإقصاء."}
      </p>
      {opts.extra}
    </div>
  );

  return (
    <div
      className={`scene min-h-screen text-[#F5EFE6] flex flex-col items-center justify-center p-4 pb-24 relative ${sceneClass}`}
    >
      {screen !== "home" && !isRestoringSession && (
        <aside className="w-full max-w-md md:w-auto md:max-w-none md:fixed md:top-6 md:start-6 z-20 mb-3 md:mb-0">
          <button
            type="button"
            onClick={handleGoHome}
            className="chip-btn w-full md:w-auto py-2.5"
          >
            العودة للصفحة الرئيسية
          </button>
        </aside>
      )}

      {showAdminEndGameButton && (
        <div className="fixed bottom-4 end-4 z-30">
          <button
            type="button"
            onClick={() => setIsEndGameConfirmOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-[#141318]/95 hover:bg-[#7A1220]/40 border border-[#7A1220]/70 text-[11px] font-bold text-[#F5EFE6]/85 hover:text-[#F5EFE6] shadow-2xl transition cursor-pointer"
          >
            إنهاء اللعبة والعودة للغرفة
          </button>
        </div>
      )}

      {isEndGameConfirmOpen && isHost && (
        <div className="modal-backdrop">
          <Panel accent={CRIMSON} className="w-full max-w-sm text-center">
            <h3 className="font-display text-lg font-extrabold">
              تأكيد إنهاء اللعبة
            </h3>
            <p className="text-xs text-white/75 leading-relaxed">
              هل أنت متأكد من إنهاء اللعبة الحالية وإرجاع جميع اللاعبين إلى
              غرفة الانتظار؟
            </p>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleConfirmEndGameToLobby}
                className="btn btn-crimson"
              >
                إنهاء والعودة
              </button>
              <button
                type="button"
                onClick={() => setIsEndGameConfirmOpen(false)}
                className="btn btn-quiet"
              >
                إلغاء
              </button>
            </div>
          </Panel>
        </div>
      )}

      {isSettingsOpen && isHost && (
        <div className="modal-backdrop">
          <Panel accent={GOLD} className="w-full max-w-sm">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-lg font-extrabold text-[#C8A45D]">
                إعدادات الغرفة
              </h3>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(false)}
                className="text-xs text-white/60 hover:text-white cursor-pointer"
              >
                إغلاق ✕
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold text-[#F5EFE6]/90">
                عدد المافيا في اللعبة
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                {([1, 2] as const).map((count) => (
                  <PlayerTile
                    key={count}
                    name={count === 1 ? "1 مافيا" : "2 مافيا"}
                    accent={CRIMSON}
                    selected={draftMafiaCount === count}
                    idleLabel={count === 1 ? "شيخ المافيا" : "شيخ + تسكيت"}
                    selectedLabel="مختار"
                    onClick={() => setDraftMafiaCount(count)}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold text-[#F5EFE6]/90">
                بطاقة "الولد الصالح"
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <PlayerTile
                  name="مفعّلة"
                  accent={SKY}
                  selected={draftEnableRighteousBoy}
                  idleLabel="تفعيل"
                  selectedLabel="مختار"
                  onClick={() => setDraftEnableRighteousBoy(true)}
                />
                <PlayerTile
                  name="معطّلة"
                  accent={CRIMSON}
                  selected={!draftEnableRighteousBoy}
                  idleLabel="تعطيل"
                  selectedLabel="مختار"
                  onClick={() => setDraftEnableRighteousBoy(false)}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleSaveSettings}
              className="btn btn-gold"
            >
              حفظ الإعدادات
            </button>
          </Panel>
        </div>
      )}

      <div className="w-full max-w-md min-w-0 space-y-5">
        <header className="text-center space-y-1.5">
          <h1 className="logo text-5xl">MAFIA</h1>
          <p className="text-xs text-[#F5EFE6]/65">
            لعبة الاستنتاج الاجتماعي • أونلاين
          </p>
        </header>

        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[#7A1220]/30 border border-[#7A1220] text-sm text-[#F5EFE6] text-center"
          >
            {errorMsg}
          </div>
        )}

        {isRestoringSession && (
          <Panel className="text-center">
            <p className="text-sm font-bold text-[#C8A45D]">
              جاري استعادة جلستك في الغرفة...
            </p>
            <p className="text-xs text-white/60">
              يتم الآن إعادتك إلى مكانك في اللعبة تلقائياً.
            </p>
          </Panel>
        )}

        {/* ───────── الصفحة الرئيسية ───────── */}
        {!isRestoringSession && screen === "home" && (
          <Panel className="min-w-0">
            <div className="flex justify-center gap-2.5" aria-hidden="true">
              {ALL_ROLES.map((role) => (
                <div
                  key={role}
                  className="role-emblem w-11 h-11"
                  style={accentStyle(ROLE_META[role].accent)}
                >
                  <RoleEmblem role={role} />
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <label
                htmlFor="player-name"
                className="block text-sm font-medium text-[#F5EFE6]/85"
              >
                اسمك في اللعبة
              </label>
              <input
                id="player-name"
                type="text"
                maxLength={20}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="اكتب اسمك هنا..."
                className="field"
              />
            </div>

            <button
              type="button"
              onClick={handleCreateRoom}
              className="btn btn-crimson"
            >
              إنشاء غرفة جديدة (مضيف)
            </button>

            <div className="relative flex items-center py-1">
              <div className="grow border-t border-white/10" />
              <span className="px-3 text-xs text-white/40">
                أو انضم / ارجع لغرفة
              </span>
              <div className="grow border-t border-white/10" />
            </div>

            <div className="flex flex-col sm:flex-row items-stretch gap-2 w-full min-w-0">
              <input
                type="text"
                maxLength={6}
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="رمز الغرفة"
                aria-label="رمز الغرفة"
                className="field sm:flex-1 text-center font-bold uppercase tracking-widest text-[#C8A45D]"
              />
              <button
                type="button"
                onClick={handleJoinRoom}
                className="btn btn-ghost sm:w-auto sm:px-6 whitespace-nowrap"
              >
                انضمام
              </button>
            </div>

            <button
              type="button"
              onClick={() => setScreen("rules")}
              className="btn btn-quiet"
            >
              قواعد اللعبة والشخصيات
            </button>
          </Panel>
        )}

        {/* ───────── القواعد ───────── */}
        {!isRestoringSession && screen === "rules" && (
          <Panel>
            <h2 className="font-display text-xl font-bold text-[#C8A45D]">
              الشخصيات وقواعد اللعب
            </h2>
            <div className="space-y-3">
              {ALL_ROLES.map((role) => (
                <RoleCard key={role} role={role} layout="row" />
              ))}
            </div>
            <div className="inset-box text-xs text-white/70 p-3.5 space-y-1.5 leading-relaxed">
              <p>
                - يحدد الأدمن من إعدادات الغرفة عدد المافيا (1 أو 2) وتفعيل أو
                تعطيل بطاقة الولد الصالح.
              </p>
              <p>
                - إذا خرج الولد الصالح بالتصويت (وكانت البطاقة مفعّلة) يختار
                لاعباً واحداً من الأحياء (غير نفسه وغير المقصيين سابقاً) ليخرج
                معه.
              </p>
              <p>
                - أي لاعب يتم إقصاؤه ينتهي دوره بالكامل ولا تظهر له أي قائمة
                أبداً.
              </p>
            </div>
            <button type="button" onClick={handleGoHome} className="btn btn-ghost">
              العودة للصفحة الرئيسية
            </button>
          </Panel>
        )}

        {/* ───────── غرفة الانتظار ───────── */}
        {gameReady && phase === "lobby" && (
          <Panel>
            <div className="inset-box p-4 space-y-3 border-[#C8A45D]/30">
              <div className="flex items-center justify-between">
                <p className="text-xs text-white/50">رمز الغرفة</p>
                <div className="flex items-center gap-2">
                  {isHost && (
                    <button
                      type="button"
                      onClick={openSettingsModal}
                      className="chip-btn"
                    >
                      الإعدادات
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="chip-btn"
                  >
                    {copied ? "تم النسخ ✓" : "نسخ الرمز"}
                  </button>
                </div>
              </div>
              <div
                dir="ltr"
                className="flex justify-center gap-1.5"
                aria-label={`رمز الغرفة ${activeRoomCode}`}
              >
                {activeRoomCode.split("").map((ch, i) => (
                  <span key={`${ch}-${i}`} className="code-char">
                    {ch}
                  </span>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between inset-box px-3.5 py-2.5 text-xs text-white/75">
              <span>المافيا: {settings.mafiaCount}</span>
              <span>
                الولد الصالح: {settings.enableRighteousBoy ? "مفعّل" : "معطّل"}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-xs text-white/60">
                <span>اللاعبون المنضمون ({players.length})</span>
                <span>الحد الأدنى: {MIN_PLAYERS}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                {players.map((p) => (
                  <div
                    key={p.id}
                    className="player-tile cursor-default"
                    style={accentStyle(p.permission === "host" ? GOLD : "#E6DCC8")}
                  >
                    <span className="tile-avatar shrink-0">
                      {Array.from(p.name.trim())[0] ?? "؟"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold break-words leading-snug">
                        {p.name}
                      </span>
                      <span className="block text-[11px] tile-label">
                        {p.permission === "host"
                          ? "مضيف"
                          : p.id === myPlayerId
                            ? "أنت"
                            : "لاعب"}
                      </span>
                    </span>
                    {isHost && p.id !== myPlayerId && (
                      <button
                        type="button"
                        onClick={() => handleKickPlayer(p.id)}
                        className="shrink-0 px-2 py-1 rounded-lg bg-[#7A1220]/25 hover:bg-[#7A1220]/50 border border-[#7A1220] text-[10px] font-bold text-[#F5EFE6] transition cursor-pointer"
                      >
                        طرد
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              {isHost ? (
                <button
                  type="button"
                  onClick={handleStartGame}
                  disabled={players.length < MIN_PLAYERS}
                  className="btn btn-crimson"
                >
                  {players.length < MIN_PLAYERS
                    ? `بانتظار ${MIN_PLAYERS - players.length} لاعبين إضافيين`
                    : "بدء اللعبة"}
                </button>
              ) : (
                <WaitNote>بانتظار المضيف لبدء اللعبة</WaitNote>
              )}

              <button type="button" onClick={handleGoHome} className="btn btn-quiet">
                مغادرة الغرفة
              </button>
            </div>
          </Panel>
        )}

        {/* ───────── كشف الدور ───────── */}
        {gameReady && phase === "role_reveal" && me && (
          <Panel accent={isRoleVisible ? ROLE_META[me.role].accent : GOLD}>
            <div className="space-y-1 text-center">
              <p className="text-xs text-[#C8A45D] font-semibold">
                دورك السرّي • {me.name}
              </p>
              <h2 className="font-display text-xl font-bold">
                اعرف دورك قبل بدء الليل
              </h2>
              <p className="text-xs text-white/65">
                هذا الدور خاص بك على هاتفك فقط.
              </p>
            </div>

            <FlipRoleCard role={me.role} flipped={isRoleVisible} />

            {isRoleVisible ? (
              <div className="space-y-3">
                <p className="text-xs text-white/80 leading-relaxed text-center">
                  {ROLE_META[me.role].shortAbility}
                </p>
                <button
                  type="button"
                  onClick={handleConfirmMyRole}
                  className="btn btn-ghost"
                >
                  إخفاء وتأكيد استلام الدور ✓
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsRoleVisible(true)}
                className="btn btn-crimson"
              >
                كشف دوري السرّي
              </button>
            )}

            <div className="text-xs text-white/60 flex justify-between">
              <span>تأكيد اللاعبين:</span>
              <span>
                {players.filter((p) => p.hasConfirmedRole).length}/
                {players.length}
              </span>
            </div>

            {isHost ? (
              <button
                type="button"
                onClick={() => patchRoom({ phase: "first_day_intro" })}
                disabled={!allConfirmedRoles}
                className="btn btn-gold"
              >
                {allConfirmedRoles
                  ? "الانتقال إلى اليوم الأول للتعارف"
                  : "بانتظار تأكيد جميع اللاعبين"}
              </button>
            ) : (
              <WaitNote>
                {me.hasConfirmedRole
                  ? "تم تأكيد دورك — بانتظار المضيف"
                  : "اكشف دورك وأكّد استلامه"}
              </WaitNote>
            )}
          </Panel>
        )}

        {/* ───────── اليوم الأول ───────── */}
        {gameReady && phase === "first_day_intro" && (
          <Panel>
            <div className="space-y-1.5">
              <Pill>اليوم الأول • تعارف فقط</Pill>
              <h2 className="font-display text-2xl font-bold">
                بداية التعارف في المدينة
              </h2>
              <p className="text-xs text-white/75 leading-relaxed">
                اليوم الأول مخصص للتعارف والنقاش العام فقط — لا يوجد تصويت أو
                إقصاء اليوم.
              </p>
            </div>

            {renderChips()}

            {isHost ? (
              <button
                type="button"
                onClick={handleEnterNight}
                className="btn btn-crimson"
              >
                حلول الليل — بدء الليلة {dayNumber}
              </button>
            ) : (
              <WaitNote>بانتظار المضيف لبدء الليل</WaitNote>
            )}
          </Panel>
        )}

        {/* ───────── الليل: شيخ المافيا ───────── */}
        {gameReady && phase === "night_boss" && (
          <Panel accent={CRIMSON}>
            {canActAsKillBoss ? (
              <>
                <PanelHeader
                  role="mafia_boss"
                  accent={CRIMSON}
                  badge={`الليلة ${dayNumber} • خطوة الاغتيال`}
                  title={
                    combinedSingleMafiaId === me?.id
                      ? "قائمة المافيا المتبقي (الاغتيال والتسكيت)"
                      : "قائمة شيخ المافيا"
                  }
                  hint={
                    combinedSingleMafiaId === me?.id
                      ? "أنت الفرد المتبقي من المافيا — اختر هدف الاغتيال أولاً ثم ستنتقل لقائمة التسكيت."
                      : "اختر هدف الاغتيال (خارج المافيا)."
                  }
                />

                <div className="grid grid-cols-2 gap-2">
                  {killableTargets.map((p) => (
                    <PlayerTile
                      key={p.id}
                      name={p.name}
                      accent={CRIMSON}
                      selected={nightActions.killTargetId === p.id}
                      idleLabel="اختيار"
                      selectedLabel="هدف الاغتيال"
                      onClick={() =>
                        patchRoom({
                          nightActions: {
                            ...nightActions,
                            killTargetId: p.id,
                          },
                        })
                      }
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmBossAction}
                  className="btn btn-crimson"
                >
                  {canSilenceTonight
                    ? "تأكيد الاغتيال والانتقال للتسكيت"
                    : "تأكيد قرار الاغتيال وحفظ قرار الليل"}
                </button>
              </>
            ) : (
              renderNightWait({
                badge: `الليلة ${dayNumber} • حلول الظلام`,
                aliveTitle: "المدينة تغط في نوم عميق",
                aliveBody:
                  "المافيا تتخذ قرار الاغتيال الآن في الخفاء. التزم الهدوء ولا تكشف شيئاً عن دورك.",
                extra: (
                  <>
                    {renderStateBox()}
                    <p className="text-[11px] text-white/45 dots">
                      بانتظار انتهاء خطوة الاغتيال للانتقال للخطوة التالية
                    </p>
                  </>
                ),
              })
            )}
          </Panel>
        )}

        {/* ───────── الليل: مافيا التسكيت ───────── */}
        {gameReady && phase === "night_silencer" && (
          <Panel accent={GOLD}>
            {canActAsSilencer ? (
              <>
                <PanelHeader
                  role="mafia_silencer"
                  accent={GOLD}
                  badge={`الليلة ${dayNumber} • خطوة التسكيت`}
                  title={
                    combinedSingleMafiaId === me?.id
                      ? "قائمة المافيا المتبقي (التسكيت)"
                      : "قائمة مافيا التسكيت"
                  }
                  hint="التسكيت إجباري — اختر اللاعب الذي سيُمنع من الكلام في نقاش النهار اليوم."
                />

                <div className="grid grid-cols-2 gap-2">
                  {alivePlayers.map((p) => (
                    <PlayerTile
                      key={p.id}
                      name={p.name}
                      accent={GOLD}
                      selected={nightActions.silenceTargetId === p.id}
                      idleLabel="اختيار"
                      selectedLabel="هدف التسكيت"
                      onClick={() =>
                        patchRoom({
                          nightActions: {
                            ...nightActions,
                            silenceTargetId: p.id,
                          },
                        })
                      }
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmSilencerAction}
                  className="btn btn-gold"
                >
                  تأكيد قرار التسكيت وحفظ قرار الليل
                </button>
              </>
            ) : (
              renderNightWait({
                badge: `الليلة ${dayNumber} • همسات الظلام`,
                aliveTitle: "الليل مستمر في المدينة",
                aliveBody:
                  "يتم الآن تحديد من سيُمنع من الكلام في نقاش النهار. التزم الهدوء ولا تكشف شيئاً.",
                extra: (
                  <>
                    {renderStateBox()}
                    <p className="text-[11px] text-white/45 dots">
                      بانتظار انتهاء خطوة التسكيت
                    </p>
                  </>
                ),
              })
            )}
          </Panel>
        )}

        {/* ───────── الليل: المستشفى ───────── */}
        {gameReady && phase === "night_hospital" && (
          <Panel accent={EMERALD}>
            {canActAsHospital ? (
              <>
                <PanelHeader
                  role="hospital"
                  accent={EMERALD}
                  badge={`الليلة ${dayNumber} • خطوة المستشفى`}
                  title="قائمة المستشفى"
                  hint="الحماية إجبارية — اختر لاعباً لحمايته من الاغتيال الليلة (يمكنك اختيار نفسك)."
                />

                <div className="grid grid-cols-2 gap-2">
                  {alivePlayers.map((p) => (
                    <PlayerTile
                      key={p.id}
                      name={p.name}
                      accent={EMERALD}
                      selected={nightActions.protectTargetId === p.id}
                      idleLabel="حماية"
                      selectedLabel="محمي"
                      isYou={p.id === myPlayerId}
                      onClick={() =>
                        patchRoom({
                          nightActions: {
                            ...nightActions,
                            protectTargetId: p.id,
                          },
                        })
                      }
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmHospitalAndResolveNight}
                  className="btn btn-green"
                >
                  تأكيد الحماية وإنهاء قرارات الليل
                </button>
              </>
            ) : (
              renderNightWait({
                badge: `الليلة ${dayNumber} • رعاية الليل`,
                aliveTitle: "الليل مستمر في المدينة",
                aliveBody:
                  "يتم الآن إتمام قرار الحماية الليلي قبل إعلان نتائج الليل.",
                extra: renderStateBox(),
              })
            )}
          </Panel>
        )}

        {/* ───────── الليل: بانتظار إعلان المضيف ───────── */}
        {gameReady && phase === "night_pending_reveal" && (
          <Panel className="text-center">
            <div className="space-y-1.5">
              <Pill>الليلة {dayNumber} • اكتملت القرارات</Pill>
              <h2 className="font-display text-2xl font-bold">
                نتائج الليل جاهزة
              </h2>
              <p className="text-xs text-white/70">
                {isHost
                  ? "اضغط على الزر لإعلان أحداث الليل لجميع اللاعبين."
                  : "بانتظار المضيف لكشف نتائج الليل..."}
              </p>
            </div>

            {isHost ? (
              <button
                type="button"
                onClick={handleRevealNightResultsByAdmin}
                className="btn btn-gold"
              >
                إعلان نتائج الليل
              </button>
            ) : (
              renderStateBox()
            )}
          </Panel>
        )}

        {/* ───────── صباح: نتائج الليل ───────── */}
        {gameReady && phase === "night_results" && (
          <Panel>
            <div className="space-y-1.5">
              <Pill>صباح اليوم {dayNumber} • أحداث الليل</Pill>
              <h2 className="font-display text-2xl font-bold">
                ملخص ما جرى في الليل
              </h2>
            </div>

            {nightOutcome?.eliminatedPlayerName && nightElimRole && (
              <div className="flex justify-center">
                <EliminationCard
                  name={nightOutcome.eliminatedPlayerName}
                  role={nightElimRole}
                  label="سقط في الليل"
                />
              </div>
            )}

            <div className="inset-box p-4 space-y-2 text-xs leading-relaxed">
              {nightOutcome && nightOutcome.summaryLines.length > 0 ? (
                nightOutcome.summaryLines.map((line, i) => (
                  <p key={i} className="text-[#F5EFE6]/90">
                    - {line}
                  </p>
                ))
              ) : (
                <p className="text-white/70">مرّ الليل بهدوء دون أحداث.</p>
              )}
            </div>

            {renderChips()}

            {isHost ? (
              <button
                type="button"
                onClick={handleStartDayDiscussion}
                className="btn btn-gold"
              >
                بدء نقاش النهار
              </button>
            ) : (
              <WaitNote>بانتظار المضيف لبدء نقاش النهار</WaitNote>
            )}
          </Panel>
        )}

        {/* ───────── النهار: النقاش ───────── */}
        {gameReady && phase === "day_discussion" && (
          <Panel>
            <div className="space-y-1.5">
              <Pill>اليوم {dayNumber} • نقاش النهار</Pill>
              <h2 className="font-display text-2xl font-bold">
                نقاش وتحليل المدينة
              </h2>
              <p className="text-xs text-white/70 leading-relaxed">
                تناقشوا حول أحداث الليلة وقرروا من المشتبه به قبل فتح التصويت.
              </p>
            </div>

            {renderChips()}

            {isHost ? (
              <button
                type="button"
                onClick={() => patchRoom({ voteTargetId: null, phase: "voting" })}
                className="btn btn-crimson"
              >
                بدء التصويت
              </button>
            ) : (
              <WaitNote>بانتظار المضيف لفتح التصويت</WaitNote>
            )}
          </Panel>
        )}

        {/* ───────── التصويت ───────── */}
        {gameReady && phase === "voting" && (
          <Panel>
            <div className="space-y-1.5">
              <Pill>اليوم {dayNumber} • التصويت</Pill>
              <h2 className="font-display text-2xl font-bold">
                تصويت إقصاء لاعب
              </h2>
              <p className="text-xs text-white/65">
                {isHost
                  ? "حدد اللاعب المراد إقصاؤه أو اتركه بدون اختيار ثم أكد التصويت."
                  : "يتم الآن حسم قرار التصويت في المدينة..."}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {alivePlayers.map((p) => (
                <PlayerTile
                  key={p.id}
                  name={p.name}
                  accent={CRIMSON}
                  disabled={!isHost}
                  selected={voteTargetId === p.id}
                  idleLabel={isHost ? "اختيار" : "حي"}
                  selectedLabel="مختار للإقصاء"
                  isYou={p.id === myPlayerId}
                  onClick={() => patchRoom({ voteTargetId: p.id })}
                />
              ))}
            </div>

            {isHost ? (
              <button
                type="button"
                onClick={handleConfirmVote}
                className="btn btn-crimson"
              >
                تأكيد نتيجة التصويت
              </button>
            ) : (
              <WaitNote>بانتظار المضيف لتأكيد التصويت</WaitNote>
            )}
          </Panel>
        )}

        {/* ───────── قرار الولد الصالح ───────── */}
        {gameReady && phase === "righteous_boy_choice" && righteousBoyChoice && (
          <Panel accent={SKY}>
            {isRighteousBoyChoosingMe ? (
              <>
                <PanelHeader
                  role="righteous_boy"
                  accent={SKY}
                  badge="قرار الولد الصالح"
                  title="اختر لاعباً ليخرج معك"
                  hint="تم إقصاؤك بالتصويت — اختر لاعباً واحداً من الأحياء (غير نفسك وغير المستبعدين سابقاً) ليخرج معك."
                />

                <div className="grid grid-cols-2 gap-2">
                  {righteousBoyEligibleTargets.map((p) => (
                    <PlayerTile
                      key={p.id}
                      name={p.name}
                      accent={SKY}
                      selected={righteousBoyChoice.selectedTargetId === p.id}
                      idleLabel="اختيار"
                      selectedLabel="سيخرج معك"
                      onClick={() => handleSelectRighteousBoyTarget(p.id)}
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmRighteousBoyChoice}
                  className="btn btn-sky"
                >
                  تأكيد اختيار المرافق
                </button>
              </>
            ) : (
              <div className="space-y-4 text-center py-2">
                <Pill accent={SKY}>بطاقة الولد الصالح</Pill>
                <h2 className="font-display text-xl font-bold">
                  {righteousBoyChoice.boyPlayerName} يختار مرافقه
                </h2>
                <p className="text-xs text-white/70 leading-relaxed">
                  بانتظار {righteousBoyChoice.boyPlayerName} لتحديد اللاعب الذي
                  سيخرج معه.
                </p>
                {renderChips()}
              </div>
            )}
          </Panel>
        )}

        {/* ───────── نتيجة التصويت (مع كشف نوع الكرت) ───────── */}
        {gameReady && phase === "vote_result" && voteOutcome && (
          <Panel accent={CRIMSON}>
            <div className="space-y-2">
              <Pill>نتيجة التصويت • اليوم {dayNumber}</Pill>
              <h2 className="font-display text-2xl font-bold">قرار المدينة</h2>
              <p className="text-xs text-white/85 leading-relaxed inset-box p-3.5">
                {voteOutcome.message}
              </p>
            </div>

            {voteOutcome.eliminatedPlayerName && voteElimRole && (
              <div className="flex flex-wrap justify-center gap-5">
                <EliminationCard
                  name={voteOutcome.eliminatedPlayerName}
                  role={voteElimRole}
                  label="أُقصي بالتصويت"
                />
                {voteOutcome.companionEliminatedPlayerName &&
                  voteCompanionRole && (
                    <EliminationCard
                      name={voteOutcome.companionEliminatedPlayerName}
                      role={voteCompanionRole}
                      label="خرج مع الولد الصالح"
                      delayMs={450}
                    />
                  )}
              </div>
            )}

            {renderChips()}

            {isHost ? (
              <button
                type="button"
                onClick={handleProceedAfterVoteResult}
                className="btn btn-crimson"
              >
                الانتقال إلى الليلة التالية
              </button>
            ) : (
              <WaitNote>بانتظار المضيف للانتقال للمرحلة التالية</WaitNote>
            )}
          </Panel>
        )}

        {/* ───────── النهاية ───────── */}
        {gameReady && phase === "victory" && victoryState && (
          <Panel
            accent={victoryState.winner === "mafia" ? CRIMSON : GOLD}
            className="text-center"
          >
            <div className="space-y-2">
              <Pill accent={victoryState.winner === "mafia" ? CRIMSON : GOLD}>
                نهاية اللعبة
              </Pill>
              <h2
                className="font-display text-4xl font-extrabold"
                style={{
                  color: victoryState.winner === "mafia" ? CRIMSON : GOLD,
                }}
              >
                {victoryState.winner === "mafia" ? "فوز المافيا" : "فوز المواطنين"}
              </h2>
              <p className="text-sm text-white/80 leading-relaxed">
                {victoryState.reason}
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-white/55">كشف الأوراق</p>
              <div className="flex flex-wrap justify-center gap-2.5">
                {players.map((p) => (
                  <RoleCard
                    key={p.id}
                    role={p.role}
                    size="sm"
                    caption={p.name}
                    className={p.status === "alive" ? "" : "opacity-60 saturate-50"}
                  />
                ))}
              </div>
            </div>

            {isHost ? (
              <button
                type="button"
                onClick={handleConfirmEndGameToLobby}
                className="btn btn-gold"
              >
                العودة إلى غرفة الانتظار
              </button>
            ) : (
              <WaitNote>بانتظار المضيف لإعادة الجميع إلى غرفة الانتظار</WaitNote>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}