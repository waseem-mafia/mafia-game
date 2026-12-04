import { useEffect, useMemo, useState } from "react";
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

const STORAGE_ROOM_KEY = "mafia_active_room_code";
const STORAGE_PLAYER_KEY = "mafia_my_player_id";

function getSavedSession(): { roomCode: string; playerId: string } {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get("room")?.trim().toUpperCase() ?? "";
    const urlPid = params.get("pid")?.trim() ?? "";

    if (urlRoom && urlPid) {
      return { roomCode: urlRoom, playerId: urlPid };
    }

    return {
      roomCode: localStorage.getItem(STORAGE_ROOM_KEY) ?? "",
      playerId: localStorage.getItem(STORAGE_PLAYER_KEY) ?? "",
    };
  } catch {
    return { roomCode: "", playerId: "" };
  }
}

function syncSessionToStorageAndUrl(roomCode: string, playerId: string) {
  try {
    const url = new URL(window.location.href);
    if (roomCode && playerId) {
      localStorage.setItem(STORAGE_ROOM_KEY, roomCode);
      localStorage.setItem(STORAGE_PLAYER_KEY, playerId);
      url.searchParams.set("room", roomCode);
      url.searchParams.set("pid", playerId);
    } else {
      localStorage.removeItem(STORAGE_ROOM_KEY);
      localStorage.removeItem(STORAGE_PLAYER_KEY);
      url.searchParams.delete("room");
      url.searchParams.delete("pid");
    }
    window.history.replaceState({}, "", url.toString());
  } catch {
    // تجاهل في حال تقييد المتصفح
  }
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

export default function App() {
  const savedSession = useMemo(() => getSavedSession(), []);
  const [screen, setScreen] = useState<"home" | "game" | "rules">(
    savedSession.roomCode && savedSession.playerId ? "game" : "home"
  );
  const [playerName, setPlayerName] = useState("");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [activeRoomCode, setActiveRoomCode] = useState(savedSession.roomCode);
  const [myPlayerId, setMyPlayerId] = useState(savedSession.playerId);
  const [isRestoringSession, setIsRestoringSession] = useState(
    Boolean(savedSession.roomCode && savedSession.playerId)
  );
  const [roomData, setRoomData] = useState<RoomState | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [copied, setCopied] = useState(false);
  const [isRoleVisible, setIsRoleVisible] = useState<boolean>(false);

  // نافذة إعدادات الغرفة للأدمن
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [draftMafiaCount, setDraftMafiaCount] = useState<1 | 2>(1);
  const [draftEnableRighteousBoy, setDraftEnableRighteousBoy] =
    useState<boolean>(true);

  // نافذة تأكيد إنهاء القيم والعودة للغرفة للأدمن
  const [isEndGameConfirmOpen, setIsEndGameConfirmOpen] = useState(false);

  // حفظ الجلسة تلقائياً في localStorage والرابط عند دخول غرفة، ومسحها عند الخروج
  useEffect(() => {
    syncSessionToStorageAndUrl(activeRoomCode, myPlayerId);
  }, [activeRoomCode, myPlayerId]);

  // استماع لحظي لحالة الغرفة واستعادة الجلسة عند الرجوع للموقع
  useEffect(() => {
    if (!activeRoomCode) {
      setIsRestoringSession(false);
      return;
    }

    const roomRef = ref(db, `rooms/${activeRoomCode}`);
    const unsubscribe = onValue(roomRef, (snapshot) => {
      setIsRestoringSession(false);

      if (!snapshot.exists()) {
        setScreen("home");
        setActiveRoomCode("");
        setMyPlayerId("");
        setRoomData(null);
        setIsRoleVisible(false);
        setIsSettingsOpen(false);
        setIsEndGameConfirmOpen(false);
        return;
      }

      const val = snapshot.val() as RoomState;
      const stillInRoom = Boolean(myPlayerId && val.players?.[myPlayerId]);

      if (!stillInRoom) {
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

    const initialState: RoomState = {
      roomCode: code,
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

      const existing = snap.val() as RoomState;
      const existingPlayers = Object.values(existing.players ?? {});
      const matchedPlayer = existingPlayers.find(
        (p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );

      // في حال بدأت اللعبة: السماح بالرجوع فقط إذا كان الاسم مسجلاً مسبقاً في نفس الغرفة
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

      // في حال الغرفة لا تزال في اللوبي: منع تكرار الاسم وإضافة لاعب جديد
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

  const handleCopyCode = () => {
    navigator.clipboard.writeText(activeRoomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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

  const silencedAliveNames = alivePlayers
    .filter((p) => p.isSilencedToday)
    .map((p) => p.name);

  const isRighteousBoyChoosingMe =
    phase === "righteous_boy_choice" &&
    Boolean(righteousBoyChoice) &&
    myPlayerId === righteousBoyChoice?.boyPlayerId;

  const showAdminEndGameButton =
    screen === "game" && phase !== "lobby" && isHost;

  const renderStatusChips = () => (
    <div className="bg-[#0B0B0E] border border-white/10 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between text-xs text-white/60">
        <span>اللاعبون الأحياء ({alivePlayers.length})</span>
        {silencedAliveNames.length > 0 && (
          <span className="text-amber-300">
            مسكّت: {silencedAliveNames.join("، ")}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {alivePlayers.map((p) => {
          const isYou = p.id === myPlayerId;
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
              {isYou && (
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
          <div className="flex flex-wrap gap-1.5 opacity-65">
            {eliminatedPlayers.map((p) => (
              <span
                key={p.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#141318]/80 border border-white/10 text-[11px] text-white/50 line-through"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500/70" />
                <span>{p.name}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0B0E] text-[#F5EFE6] flex flex-col items-center justify-center p-4 pb-20 relative">
      {screen !== "home" && !isRestoringSession && (
        <aside className="w-full max-w-md md:w-auto md:max-w-none md:fixed md:top-6 md:start-6 z-20 mb-3 md:mb-0">
          <button
            type="button"
            onClick={handleGoHome}
            className="w-full md:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#141318]/95 hover:bg-[#1F1D26] border border-[#C8A45D]/40 text-xs font-bold text-[#C8A45D] shadow-xl transition cursor-pointer"
          >
            <span>العودة للصفحة الرئيسية</span>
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
            إنهاء القيم والعودة للغرفة
          </button>
        </div>
      )}

      {isEndGameConfirmOpen && isHost && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#141318] border border-[#7A1220] rounded-2xl p-5 shadow-2xl space-y-4 text-center">
            <h3 className="text-lg font-extrabold text-[#F5EFE6]">
              تأكيد إنهاء القيم
            </h3>
            <p className="text-xs text-white/75 leading-relaxed">
              هل أنت متأكد من إنهاء الجيم الحالي وإرجاع جميع اللاعبين إلى
              غرفة الانتظار؟
            </p>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleConfirmEndGameToLobby}
                className="flex-1 py-2.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] text-xs font-bold text-[#F5EFE6] transition cursor-pointer"
              >
                تأكيد الإلغاء والعودة
              </button>
              <button
                type="button"
                onClick={() => setIsEndGameConfirmOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-[#1F1D26] hover:bg-white/10 border border-white/10 text-xs font-semibold text-white/80 transition cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {isSettingsOpen && isHost && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#141318] border border-[#C8A45D]/50 rounded-2xl p-5 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-lg font-extrabold text-[#C8A45D]">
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
              <label className="block text-xs font-bold text-[#F5EFE6]/90">
                عدد المافيا في القيم
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {([1, 2] as const).map((count) => {
                  const active = draftMafiaCount === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setDraftMafiaCount(count)}
                      className={`py-3 rounded-xl border text-sm font-extrabold transition cursor-pointer ${
                        active
                          ? "bg-[#7A1220]/45 border-[#C8A45D] text-[#F5EFE6]"
                          : "bg-[#0B0B0E] border-white/10 text-white/70 hover:bg-white/5"
                      }`}
                    >
                      {count === 1 ? "1 مافيا" : "2 مافيا"}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#F5EFE6]/90">
                بطاقة "الولد الصالح"
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDraftEnableRighteousBoy(true)}
                  className={`py-3 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                    draftEnableRighteousBoy
                      ? "bg-emerald-950/70 border-emerald-400 text-emerald-200"
                      : "bg-[#0B0B0E] border-white/10 text-white/70 hover:bg-white/5"
                  }`}
                >
                  مفعّلة
                </button>
                <button
                  type="button"
                  onClick={() => setDraftEnableRighteousBoy(false)}
                  className={`py-3 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                    !draftEnableRighteousBoy
                      ? "bg-[#7A1220]/40 border-[#7A1220] text-[#F5EFE6]"
                      : "bg-[#0B0B0E] border-white/10 text-white/70 hover:bg-white/5"
                  }`}
                >
                  معطّلة
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSaveSettings}
              className="w-full py-3 rounded-xl bg-[#C8A45D] text-[#0B0B0E] font-extrabold text-sm hover:opacity-95 transition cursor-pointer"
            >
              حفظ الإعدادات
            </button>
          </div>
        </div>
      )}

      <div className="w-full max-w-md min-w-0 space-y-5">
        <header className="text-center space-y-1.5">
          <div className="inline-block px-3 py-1 rounded-full border border-[#C8A45D]/40 bg-[#141318] text-xs text-[#C8A45D] tracking-wider">
            لعبة الاستنتاج الاجتماعي • أونلاين
          </div>
          <h1 className="text-4xl font-extrabold tracking-widest text-[#F5EFE6]">
            MAFIA
          </h1>
          <p className="text-xs text-[#F5EFE6]/70">
            غموض الليل، ذكاء التحالف، وقرارات تحسم المصير
          </p>
        </header>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-[#7A1220]/30 border border-[#7A1220] text-sm text-[#F5EFE6] text-center">
            {errorMsg}
          </div>
        )}

        {isRestoringSession && (
          <div className="bg-[#141318] border border-white/10 rounded-2xl p-6 text-center space-y-2 shadow-2xl">
            <p className="text-sm font-bold text-[#C8A45D]">
              جاري استعادة جلستك في الغرفة...
            </p>
            <p className="text-xs text-white/60">
              يتم الآن إعادتك إلى مكانك في اللعبة تلقائياً.
            </p>
          </div>
        )}

        {!isRestoringSession && screen === "home" && (
          <main className="w-full min-w-0 overflow-hidden bg-[#141318] border border-white/10 rounded-2xl p-4 sm:p-6 shadow-2xl space-y-5">
            <div className="space-y-2">
              <label className="block text-sm font-medium text-[#F5EFE6]/85">
                اسمك في اللعبة
              </label>
              <input
                type="text"
                maxLength={20}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="اكتب اسمك هنا..."
                className="w-full min-w-0 px-4 py-3 rounded-xl bg-[#0B0B0E] border border-white/15 text-[#F5EFE6] placeholder:text-white/30 focus:outline-none focus:border-[#C8A45D]"
              />
            </div>

            <button
              type="button"
              onClick={handleCreateRoom}
              className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] active:scale-[0.99] transition font-bold text-[#F5EFE6] shadow-lg shadow-[#7A1220]/30 cursor-pointer"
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
                className="w-full sm:flex-1 min-w-0 px-3 sm:px-4 py-2.5 sm:py-3 rounded-xl bg-[#0B0B0E] border border-white/15 text-center text-sm sm:text-base font-bold uppercase text-[#C8A45D] placeholder:text-xs sm:placeholder:text-sm placeholder:text-white/30 placeholder:font-normal focus:outline-none focus:border-[#C8A45D]"
              />
              <button
                type="button"
                onClick={handleJoinRoom}
                className="w-full sm:w-auto shrink-0 px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl bg-[#1F1D26] hover:bg-[#2A2733] border border-[#C8A45D]/40 text-sm sm:text-base font-semibold text-[#C8A45D] transition cursor-pointer whitespace-nowrap"
              >
                انضمام
              </button>
            </div>

            <button
              type="button"
              onClick={() => setScreen("rules")}
              className="w-full py-2.5 rounded-xl border border-white/10 text-sm text-white/75 hover:bg-white/5 transition cursor-pointer"
            >
              قواعد اللعبة والشخصيات
            </button>
          </main>
        )}

        {!isRestoringSession && screen === "rules" && (
          <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-4">
            <h2 className="text-xl font-bold text-[#C8A45D]">
              الشخصيات وقواعد اللعب
            </h2>
            <div className="space-y-3">
              {Object.entries(ROLE_META).map(([key, info]) => (
                <div
                  key={key}
                  className={`p-3.5 rounded-xl border ${info.badgeBg}`}
                >
                  <h3 className="font-bold text-base mb-1">{info.arabicName}</h3>
                  <p className="text-xs text-white/80 leading-relaxed">
                    {info.shortAbility}
                  </p>
                </div>
              ))}
            </div>
            <div className="text-xs text-white/70 bg-[#0B0B0E] p-3.5 rounded-xl border border-white/10 space-y-1.5 leading-relaxed">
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
            <button
              type="button"
              onClick={handleGoHome}
              className="w-full py-3 rounded-xl bg-[#1F1D26] border border-white/15 font-semibold hover:bg-white/10 transition cursor-pointer"
            >
              العودة للصفحة الرئيسية
            </button>
          </section>
        )}

        {!isRestoringSession && screen === "game" && phase === "lobby" && (
          <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between bg-[#0B0B0E] p-4 rounded-xl border border-[#C8A45D]/30">
              <div>
                <p className="text-xs text-white/50">رمز الغرفة</p>
                <p className="text-2xl font-extrabold tracking-widest text-[#C8A45D]">
                  {activeRoomCode}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isHost && (
                  <button
                    type="button"
                    onClick={openSettingsModal}
                    className="px-3 py-2 rounded-lg bg-[#1F1D26] border border-[#C8A45D]/40 text-xs font-bold text-[#C8A45D] hover:bg-white/10 transition cursor-pointer"
                  >
                    الإعدادات
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="px-3.5 py-2 rounded-lg bg-[#C8A45D]/15 border border-[#C8A45D]/40 text-xs font-semibold text-[#C8A45D] hover:bg-[#C8A45D]/25 transition cursor-pointer"
                >
                  {copied ? "تم النسخ ✓" : "نسخ الرمز"}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between bg-[#0B0B0E] px-3.5 py-2.5 rounded-xl border border-white/10 text-xs text-white/75">
              <span>المافيا: {settings.mafiaCount}</span>
              <span>
                الولد الصالح:{" "}
                {settings.enableRighteousBoy ? "مفعّلة" : "معطّلة"}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-xs text-white/60">
                <span>اللاعبون المنضمون ({players.length})</span>
                <span>الحد الأدنى: {MIN_PLAYERS}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto">
                {players.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#0B0B0E] border border-white/10 min-w-0"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-xs sm:text-sm truncate">
                        {p.name}
                      </span>
                      {p.id === myPlayerId && (
                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-white/80">
                          أنت
                        </span>
                      )}
                      {p.permission === "host" && (
                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-[#C8A45D]/20 text-[#C8A45D] border border-[#C8A45D]/40">
                          مضيف
                        </span>
                      )}
                    </div>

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

            <div className="space-y-2 pt-2">
              {isHost ? (
                <button
                  type="button"
                  onClick={handleStartGame}
                  disabled={players.length < MIN_PLAYERS}
                  className="w-full py-3.5 rounded-xl bg-[#7A1220] disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#8E1626] transition font-bold text-[#F5EFE6] cursor-pointer"
                >
                  {players.length < MIN_PLAYERS
                    ? `بانتظار ${MIN_PLAYERS - players.length} لاعبين إضافيين`
                    : "بدء اللعبة"}
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  بانتظار المضيف لبدء اللعبة...
                </div>
              )}

              <button
                type="button"
                onClick={handleGoHome}
                className="w-full py-2.5 rounded-xl border border-white/10 text-xs text-white/60 hover:bg-white/5 transition cursor-pointer"
              >
                مغادرة الغرفة
              </button>
            </div>
          </section>
        )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "role_reveal" &&
          me && (
            <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5">
              <div className="space-y-1">
                <p className="text-xs text-[#C8A45D] font-semibold">
                  دورك السرّي • {me.name}
                </p>
                <h2 className="text-xl font-bold">اعرف دورك قبل بدء الليل</h2>
                <p className="text-xs text-white/65">
                  هذا الدور خاص بك على هاتفك فقط.
                </p>
              </div>

              <div className="bg-[#0B0B0E] border border-white/15 rounded-2xl p-5 text-center space-y-4">
                {!isRoleVisible ? (
                  <button
                    type="button"
                    onClick={() => setIsRoleVisible(true)}
                    className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] font-bold transition cursor-pointer"
                  >
                    كشف دوري السرّي
                  </button>
                ) : (
                  <div className="space-y-3">
                    <div
                      className={`p-4 rounded-xl border ${
                        ROLE_META[me.role].badgeBg
                      }`}
                    >
                      <p className="text-xs text-white/60 mb-1">شخصيتك هي</p>
                      <p className="text-2xl font-extrabold text-[#F5EFE6]">
                        {ROLE_META[me.role].arabicName}
                      </p>
                      <p className="text-xs text-white/80 mt-2 leading-relaxed">
                        {ROLE_META[me.role].shortAbility}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleConfirmMyRole}
                      className="w-full py-3 rounded-xl bg-[#1F1D26] hover:bg-white/10 border border-[#C8A45D]/40 text-sm font-bold text-[#C8A45D] transition cursor-pointer"
                    >
                      إخفاء وتأكيد استلام الدور ✓
                    </button>
                  </div>
                )}
              </div>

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
                  className="w-full py-3.5 rounded-xl bg-[#C8A45D] text-[#0B0B0E] disabled:opacity-40 disabled:cursor-not-allowed font-extrabold transition cursor-pointer"
                >
                  {allConfirmedRoles
                    ? "الانتقال إلى اليوم الأول للتعارف"
                    : "بانتظار تأكيد جميع اللاعبين"}
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  {me.hasConfirmedRole
                    ? "تم تأكيد دورك — بانتظار المضيف..."
                    : "اكشف دورك وأكّد استلامه."}
                </div>
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "first_day_intro" && (
            <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5">
              <div className="space-y-1.5">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                  اليوم الأول • تعارف فقط
                </span>
                <h2 className="text-2xl font-bold">بداية التعارف في المدينة</h2>
                <p className="text-xs text-white/75 leading-relaxed">
                  اليوم الأول مخصص للتعارف والنقاش العام فقط — لا يوجد تصويت أو
                  إقصاء اليوم.
                </p>
              </div>

              {renderStatusChips()}

              {isHost ? (
                <button
                  type="button"
                  onClick={handleEnterNight}
                  className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] font-bold transition cursor-pointer"
                >
                  حلول الليل — بدء الليلة {dayNumber}
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  بانتظار المضيف لبدء الليل...
                </div>
              )}
            </section>
          )}

        {!isRestoringSession && screen === "game" && phase === "night_boss" && (
          <section className="bg-[#141318] border border-[#7A1220]/60 rounded-2xl p-6 shadow-2xl space-y-5">
            {canActAsKillBoss ? (
              <>
                <div className="space-y-1">
                  <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#7A1220]/30 text-[#F5EFE6] border border-[#7A1220]">
                    الليلة {dayNumber} • خطوة الاغتيال
                  </span>
                  <h2 className="text-2xl font-bold text-[#F5EFE6]">
                    {combinedSingleMafiaId === me?.id
                      ? "قائمة المافيا المتبقي (الاغتيال والتسكيت)"
                      : "قائمة شيخ المافيا"}
                  </h2>
                  <p className="text-xs text-white/65">
                    {combinedSingleMafiaId === me?.id
                      ? "أنت الفرد المتبقي من المافيا — اختر هدف الاغتيال أولاً ثم ستنتقل لقائمة التسكيت."
                      : "اختر هدف الاغتيال (خارج المافيا)."}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {killableTargets.map((p) => {
                    const selected = nightActions.killTargetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          patchRoom({
                            nightActions: {
                              ...nightActions,
                              killTargetId: p.id,
                            },
                          })
                        }
                        className={`flex flex-col items-start justify-between gap-1 px-3.5 py-3 rounded-xl border text-right transition cursor-pointer ${
                          selected
                            ? "bg-[#7A1220]/40 border-[#C8A45D] text-[#F5EFE6]"
                            : "bg-[#0B0B0E] border-white/10 text-white/80 hover:bg-white/5"
                        }`}
                      >
                        <span className="text-sm font-bold truncate w-full">
                          {p.name}
                        </span>
                        <span className="text-[11px] text-[#C8A45D]">
                          {selected ? "هدف الاغتيال ✓" : "اختيار"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmBossAction}
                  className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] font-bold transition cursor-pointer"
                >
                  {canSilenceTonight
                    ? "تأكيد الاغتيال والانتقال للتسكيت"
                    : "تأكيد قرار الاغتيال وحفظ قرار الليل"}
                </button>
              </>
            ) : (
              <div className="space-y-4 text-center py-2">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#1F1D26] text-[#C8A45D] border border-[#C8A45D]/30">
                  الليلة {dayNumber} • حلول الظلام
                </span>
                <h2 className="text-xl font-bold text-[#F5EFE6]">
                  {isAliveMe ? "المدينة تغط في نوم عميق" : "انتهى دورك في اللعبة"}
                </h2>
                <p className="text-xs text-white/70 leading-relaxed">
                  {isAliveMe
                    ? "المافيا تتخذ قرار الاغتيال الآن في الخفاء. التزم الهدوء ولا تكشف شيئاً عن دورك."
                    : "تم إقصاؤك من اللعبة ولا توجد لك أي قوائم أو أدوار بعد الإقصاء."}
                </p>

                <div className="bg-[#0B0B0E] border border-white/10 rounded-xl p-3.5 text-right space-y-2 text-xs">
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

                <p className="text-[11px] text-white/45">
                  بانتظار انتهاء خطوة الاغتيال للانتقال للخطوة التالية...
                </p>
              </div>
            )}
          </section>
        )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "night_silencer" && (
            <section className="bg-[#141318] border border-[#C8A45D]/50 rounded-2xl p-6 shadow-2xl space-y-5">
              {canActAsSilencer ? (
                <>
                  <div className="space-y-1">
                    <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                      الليلة {dayNumber} • خطوة التسكيت
                    </span>
                    <h2 className="text-2xl font-bold text-[#C8A45D]">
                      {combinedSingleMafiaId === me?.id
                        ? "قائمة المافيا المتبقي (التسكيت)"
                        : "قائمة مافيا التسكيت"}
                    </h2>
                    <p className="text-xs text-white/65">
                      التسكيت إجباري — اختر اللاعب الذي سيُمنع من الكلام في نقاش
                      النهار اليوم.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {alivePlayers.map((p) => {
                      const selected = nightActions.silenceTargetId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            patchRoom({
                              nightActions: {
                                ...nightActions,
                                silenceTargetId: p.id,
                              },
                            })
                          }
                          className={`flex flex-col items-start justify-between gap-1 px-3.5 py-3 rounded-xl border text-right transition cursor-pointer ${
                            selected
                              ? "bg-[#C8A45D]/20 border-[#C8A45D] text-[#F5EFE6]"
                              : "bg-[#0B0B0E] border-white/10 text-white/80 hover:bg-white/5"
                          }`}
                        >
                          <span className="text-sm font-bold truncate w-full">
                            {p.name}
                          </span>
                          <span className="text-[11px] text-[#C8A45D]">
                            {selected ? "هدف التسكيت ✓" : "اختيار"}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmSilencerAction}
                    className="w-full py-3.5 rounded-xl bg-[#C8A45D] text-[#0B0B0E] font-extrabold transition cursor-pointer"
                  >
                    تأكيد قرار التسكيت وحفظ قرار الليل
                  </button>
                </>
              ) : (
                <div className="space-y-4 text-center py-2">
                  <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#1F1D26] text-[#C8A45D] border border-[#C8A45D]/30">
                    الليلة {dayNumber} • همسات الظلام
                  </span>
                  <h2 className="text-xl font-bold text-[#F5EFE6]">
                    {isAliveMe ? "الليل مستمر في المدينة" : "انتهى دورك في اللعبة"}
                  </h2>
                  <p className="text-xs text-white/70 leading-relaxed">
                    {isAliveMe
                      ? "يتم الآن تحديد من سيُمنع من الكلام في نقاش النهار. التزم الهدوء ولا تكشف شيئاً."
                      : "تم إقصاؤك من اللعبة ولا توجد لك أي قوائم أو أدوار بعد الإقصاء."}
                  </p>

                  <div className="bg-[#0B0B0E] border border-white/10 rounded-xl p-3.5 text-right space-y-2 text-xs">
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

                  <p className="text-[11px] text-white/45">
                    بانتظار انتهاء خطوة التسكيت...
                  </p>
                </div>
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "night_hospital" && (
            <section className="bg-[#141318] border border-emerald-500/40 rounded-2xl p-6 shadow-2xl space-y-5">
              {canActAsHospital ? (
                <>
                  <div className="space-y-1">
                    <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-emerald-950/70 text-emerald-200 border border-emerald-500/50">
                      الليلة {dayNumber} • خطوة المستشفى
                    </span>
                    <h2 className="text-2xl font-bold text-emerald-200">
                      قائمة المستشفى
                    </h2>
                    <p className="text-xs text-white/65">
                      الحماية إجبارية — اختر لاعباً لحمايته من الاغتيال الليلة
                      (يمكنك اختيار نفسك).
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {alivePlayers.map((p) => {
                      const selected = nightActions.protectTargetId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() =>
                            patchRoom({
                              nightActions: {
                                ...nightActions,
                                protectTargetId: p.id,
                              },
                            })
                          }
                          className={`flex flex-col items-start justify-between gap-1 px-3.5 py-3 rounded-xl border text-right transition cursor-pointer ${
                            selected
                              ? "bg-emerald-950/75 border-emerald-400 text-emerald-100"
                              : "bg-[#0B0B0E] border-white/10 text-white/80 hover:bg-white/5"
                          }`}
                        >
                          <span className="text-sm font-bold truncate w-full">
                            {p.name}
                          </span>
                          <span className="text-[11px] text-emerald-300">
                            {selected ? "محمي ✓" : "حماية"}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmHospitalAndResolveNight}
                    className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-[#0B0B0E] font-extrabold transition cursor-pointer"
                  >
                    تأكيد الحماية وإنهاء قرارات الليل
                  </button>
                </>
              ) : (
                <div className="space-y-4 text-center py-2">
                  <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#1F1D26] text-[#C8A45D] border border-[#C8A45D]/30">
                    الليلة {dayNumber} • رعاية الليل
                  </span>
                  <h2 className="text-xl font-bold text-[#F5EFE6]">
                    {isAliveMe ? "الليل مستمر في المدينة" : "انتهى دورك في اللعبة"}
                  </h2>
                  <p className="text-xs text-white/70 leading-relaxed">
                    {isAliveMe
                      ? "يتم الآن إتمام قرار الحماية الليلي قبل إعلان نتائج الليل."
                      : "تم إقصاؤك من اللعبة ولا توجد لك أي قوائم أو أدوار بعد الإقصاء."}
                  </p>
                  {renderStatusChips()}
                </div>
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "night_pending_reveal" && (
            <section className="bg-[#141318] border border-[#C8A45D]/40 rounded-2xl p-6 shadow-2xl text-center space-y-5">
              <div className="space-y-1.5">
                <span className="inline-block px-3 py-1 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                  الليلة {dayNumber} • اكتملت القرارات
                </span>
                <h2 className="text-2xl font-bold">نتائج الليل جاهزة</h2>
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
                  className="w-full py-3.5 rounded-xl bg-[#C8A45D] text-[#0B0B0E] font-extrabold transition cursor-pointer"
                >
                  إعلان نتائج الليل
                </button>
              ) : (
                renderStatusChips()
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "night_results" && (
            <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5">
              <div className="space-y-1.5">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                  صباح اليوم {dayNumber} • أحداث الليل
                </span>
                <h2 className="text-2xl font-bold">ملخص ما جرى في الليل</h2>
              </div>

              <div className="bg-[#0B0B0E] border border-white/10 rounded-xl p-4 space-y-2 text-xs leading-relaxed">
                {nightOutcome && nightOutcome.summaryLines.length > 0 ? (
                  nightOutcome.summaryLines.map((line, i) => (
                    <p key={i} className="text-[#F5EFE6]/90">
                      • {line}
                    </p>
                  ))
                ) : (
                  <p className="text-white/70">مرّ الليل بهدوء دون أحداث.</p>
                )}
              </div>

              {renderStatusChips()}

              {isHost ? (
                <button
                  type="button"
                  onClick={handleStartDayDiscussion}
                  className="w-full py-3.5 rounded-xl bg-[#C8A45D] text-[#0B0B0E] font-extrabold transition cursor-pointer"
                >
                  بدء نقاش النهار
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  بانتظار المضيف لبدء نقاش النهار...
                </div>
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "day_discussion" && (
            <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5">
              <div className="space-y-1.5">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                  اليوم {dayNumber} • نقاش النهار
                </span>
                <h2 className="text-2xl font-bold">نقاش وتحليل المدينة</h2>
                <p className="text-xs text-white/70 leading-relaxed">
                  تناقشوا حول أحداث الليلة وقرروا من المشتبه به قبل فتح التصويت.
                </p>
              </div>

              {renderStatusChips()}

              {isHost ? (
                <button
                  type="button"
                  onClick={() => patchRoom({ voteTargetId: null, phase: "voting" })}
                  className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] font-bold transition cursor-pointer"
                >
                  بدء التصويت
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  بانتظار المضيف لفتح التصويت...
                </div>
              )}
            </section>
          )}

        {!isRestoringSession && screen === "game" && phase === "voting" && (
          <section className="bg-[#141318] border border-[#C8A45D]/40 rounded-2xl p-6 shadow-2xl space-y-5">
            <div className="space-y-1">
              <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                اليوم {dayNumber} • التصويت
              </span>
              <h2 className="text-2xl font-bold">تصويت إقصاء لاعب</h2>
              <p className="text-xs text-white/65">
                {isHost
                  ? "حدد اللاعب المراد إقصاؤه أو اتركه بدون اختيار ثم أكد التصويت."
                  : "يتم الآن حسم قرار التصويت في المدينة..."}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {alivePlayers.map((p) => {
                const selected = voteTargetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => patchRoom({ voteTargetId: p.id })}
                    className={`flex flex-col items-start justify-between gap-1 px-3.5 py-3 rounded-xl border text-right transition ${
                      !isHost ? "opacity-80 cursor-default" : "cursor-pointer"
                    } ${
                      selected
                        ? "bg-[#7A1220]/45 border-[#C8A45D] text-[#F5EFE6]"
                        : "bg-[#0B0B0E] border-white/10 text-white/80 hover:bg-white/5"
                    }`}
                  >
                    <span className="text-sm font-bold truncate w-full">
                      {p.name}
                    </span>
                    <span className="text-[11px] text-[#C8A45D]">
                      {selected ? "مختار للإقصاء ✓" : isHost ? "اختيار" : "حي"}
                    </span>
                  </button>
                );
              })}
            </div>

            {isHost ? (
              <button
                type="button"
                onClick={handleConfirmVote}
                className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] font-bold transition cursor-pointer"
              >
                تأكيد نتيجة التصويت
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                بانتظار المضيف لتأكيد التصويت...
              </div>
            )}
          </section>
        )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "righteous_boy_choice" &&
          righteousBoyChoice && (
            <section className="bg-[#141318] border border-sky-500/50 rounded-2xl p-6 shadow-2xl space-y-5">
              {isRighteousBoyChoosingMe ? (
                <>
                  <div className="space-y-1">
                    <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-sky-950/70 text-sky-200 border border-sky-500/50">
                      قرار الولد الصالح
                    </span>
                    <h2 className="text-2xl font-bold text-sky-200">
                      اختر لاعباً ليخرج معك
                    </h2>
                    <p className="text-xs text-white/70">
                      تم إقصاؤك بالتصويت — اختر لاعباً واحداً من الأحياء (غير
                      نفسك وغير المستبعدين سابقاً) ليخرج معك.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {righteousBoyEligibleTargets.map((p) => {
                      const selected =
                        righteousBoyChoice.selectedTargetId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectRighteousBoyTarget(p.id)}
                          className={`flex flex-col items-start justify-between gap-1 px-3.5 py-3 rounded-xl border text-right transition cursor-pointer ${
                            selected
                              ? "bg-sky-950/80 border-sky-400 text-sky-100"
                              : "bg-[#0B0B0E] border-white/10 text-white/80 hover:bg-white/5"
                          }`}
                        >
                          <span className="text-sm font-bold truncate w-full">
                            {p.name}
                          </span>
                          <span className="text-[11px] text-sky-300">
                            {selected ? "سيخرج معك ✓" : "اختيار"}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmRighteousBoyChoice}
                    className="w-full py-3.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#0B0B0E] font-extrabold transition cursor-pointer"
                  >
                    تأكيد اختيار المرافق
                  </button>
                </>
              ) : (
                <div className="space-y-4 text-center py-2">
                  <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-sky-950/60 text-sky-200 border border-sky-500/40">
                    بطاقة الولد الصالح
                  </span>
                  <h2 className="text-xl font-bold">
                    {righteousBoyChoice.boyPlayerName} يختار مرافقه
                  </h2>
                  <p className="text-xs text-white/70 leading-relaxed">
                    بانتظار {righteousBoyChoice.boyPlayerName} لتحديد اللاعب الذي
                    سيخرج معه.
                  </p>
                  {renderStatusChips()}
                </div>
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "vote_result" &&
          voteOutcome && (
            <section className="bg-[#141318] border border-white/10 rounded-2xl p-6 shadow-2xl space-y-5">
              <div className="space-y-1.5">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs bg-[#C8A45D]/15 text-[#C8A45D] border border-[#C8A45D]/40">
                  نتيجة التصويت • اليوم {dayNumber}
                </span>
                <h2 className="text-2xl font-bold">قرار المدينة</h2>
                <p className="text-xs text-white/85 leading-relaxed bg-[#0B0B0E] p-3.5 rounded-xl border border-white/10">
                  {voteOutcome.message}
                </p>
              </div>

              {renderStatusChips()}

              {isHost ? (
                <button
                  type="button"
                  onClick={handleProceedAfterVoteResult}
                  className="w-full py-3.5 rounded-xl bg-[#7A1220] hover:bg-[#8E1626] font-bold transition cursor-pointer"
                >
                  الانتقال إلى الليلة التالية
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  بانتظار المضيف للانتقال للمرحلة التالية...
                </div>
              )}
            </section>
          )}

        {!isRestoringSession &&
          screen === "game" &&
          phase === "victory" &&
          victoryState && (
            <section className="bg-[#141318] border border-[#C8A45D]/50 rounded-2xl p-6 shadow-2xl text-center space-y-5">
              <div className="space-y-2">
                <span className="inline-block px-3 py-1 rounded-full text-xs bg-[#C8A45D]/20 text-[#C8A45D] border border-[#C8A45D]/40 font-bold">
                  نهاية اللعبة
                </span>
                <h2 className="text-3xl font-extrabold text-[#C8A45D]">
                  {victoryState.winner === "mafia"
                    ? "فوز المافيا"
                    : "فوز المواطنين"}
                </h2>
                <p className="text-sm text-white/80 leading-relaxed">
                  {victoryState.reason}
                </p>
              </div>

              {isHost ? (
                <button
                  type="button"
                  onClick={handleConfirmEndGameToLobby}
                  className="w-full py-3.5 rounded-xl bg-[#C8A45D] text-[#0B0B0E] font-extrabold transition cursor-pointer"
                >
                  العودة إلى غرفة الانتظار
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-[#0B0B0E] border border-white/10 text-center text-xs text-white/70">
                  بانتظار المضيف لإعادة الجميع إلى غرفة الانتظار...
                </div>
              )}
            </section>
          )}
      </div>
    </div>
  );
}