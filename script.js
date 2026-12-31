const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const state = {
  roomId: null,
  room: null,
  players: [],
  scores: {},
  currentRound: null,
  answers: {},
  messages: [],
  selectedMember: null,
  unsubscribeRoom: null,
  unsubscribeRound: null,
  unsubscribeMessages: null,
  timer: null,
  currentUser: null
};

const DEFAULT_AVATARS = ["🎤", "🌟", "💙", "💜", "🩷", "💚", "🧡", "💛"];

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2400);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function randomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let result = "";
  for (let i = 0; i < 6; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

function randomId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function avatarFor(index) {
  return DEFAULT_AVATARS[index % DEFAULT_AVATARS.length];
}

function formatTime(timestamp) {
  if (!timestamp) return "";
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function showScreen(id) {
  $$(".screen").forEach((screen) => screen.classList.add("hidden"));
  $(`#${id}`).classList.remove("hidden");
}

function setButtonLoading(button, loading, text) {
  if (!button) return;
  button.disabled = loading;
  if (text) button.dataset.originalText = button.textContent;
  button.textContent = loading ? "处理中..." : button.dataset.originalText || text || "确定";
}

async function ensureAuth() {
  if (state.currentUser) return state.currentUser;
  const result = await firebase.auth().signInAnonymously();
  state.currentUser = result.user;
  return state.currentUser;
}

async function createRoom() {
  const name = $("#playerName").value.trim();
  if (!name) {
    toast("请先输入你的昵称");
    return;
  }

  const button = $("#createRoomBtn");
  setButtonLoading(button, true);

  try {
    const user = await ensureAuth();
    const db = firebase.firestore();
    const roomId = randomId();
    const code = randomCode();
    const now = firebase.firestore.FieldValue.serverTimestamp();

    await db.runTransaction(async (transaction) => {
      const codeRef = db.collection("codeToRoom").doc(code);
      const codeSnap = await transaction.get(codeRef);
      if (codeSnap.exists) throw new Error("邀请码冲突，请重试");

      const roomRef = db.collection("rooms").doc(roomId);
      transaction.set(roomRef, {
        code,
        hostId: user.uid,
        status: "waiting",
        roundNumber: 0,
        createdAt: now,
        updatedAt: now
      });

      transaction.set(codeRef, { roomId, createdAt: now });

      transaction.set(roomRef.collection("players").doc(user.uid), {
        name,
        avatar: avatarFor(0),
        ready: false,
        joinedAt: now
      });

      transaction.set(roomRef.collection("scores").doc(user.uid), {
        score: 0,
        correctCount: 0
      });
    });

    state.roomId = roomId;
    state.selectedMember = null;
    await enterRoom(roomId);
  } catch (error) {
    console.error(error);
    toast(error.message || "创建房间失败");
  } finally {
    setButtonLoading(button, false, "创建房间");
  }
}

async function joinRoom() {
  const name = $("#joinName").value.trim();
  const code = $("#joinCode").value.trim().toUpperCase();

  if (!name) {
    toast("请输入昵称");
    return;
  }
  if (!code || code.length !== 6) {
    toast("请输入 6 位邀请码");
    return;
  }

  const button = $("#joinRoomBtn");
  setButtonLoading(button, true);

  try {
    const user = await ensureAuth();
    const db = firebase.firestore();
    const codeRef = db.collection("codeToRoom").doc(code);
    const codeSnap = await codeRef.get();

    if (!codeSnap.exists) {
      toast("邀请码不存在");
      return;
    }

    const roomId = codeSnap.data().roomId;
    const roomRef = db.collection("rooms").doc(roomId);
    const roomSnap = await roomRef.get();

    if (!roomSnap.exists) {
      toast("房间不存在");
      return;
    }

    const room = roomSnap.data();
    if (room.status === "finished") {
      toast("这场游戏已经结束");
      return;
    }

    await db.runTransaction(async (transaction) => {
      const roomSnap = await transaction.get(roomRef);
      if (!roomSnap.exists) throw new Error("房间不存在");

      const playerRef = roomRef.collection("players").doc(user.uid);
      const playerSnap = await transaction.get(playerRef);
      const playersSnap = await transaction.get(roomRef.collection("players"));
      const players = playersSnap.docs.map((doc) => doc.data());

      if (!playerSnap.exists && players.length >= 4) {
        throw new Error("房间最多 4 人");
      }

      if (!playerSnap.exists) {
        transaction.set(playerRef, {
          name,
          avatar: avatarFor(players.length),
          ready: false,
          joinedAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        transaction.set(roomRef.collection("scores").doc(user.uid), {
          score: 0,
          correctCount: 0
        });
      } else {
        transaction.update(playerRef, { name });
      }

      transaction.update(roomRef, {
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    });

    state.roomId = roomId;
    await enterRoom(roomId);
  } catch (error) {
    console.error(error);
    toast(error.message || "加入房间失败");
  } finally {
    setButtonLoading(button, false, "加入房间");
  }
}

async function enterRoom(roomId) {
  state.roomId = roomId;
  state.players = [];
  state.scores = {};
  state.currentRound = null;
  state.answers = {};
  state.messages = [];

  showScreen("roomScreen");
  await subscribeRoom();
}

function unsubscribeAll() {
  [
    state.unsubscribeRoom,
    state.unsubscribeRound,
    state.unsubscribeMessages
  ].forEach((unsubscribe) => {
    if (typeof unsubscribe === "function") unsubscribe();
  });

  state.unsubscribeRoom = null;
  state.unsubscribeRound = null;
  state.unsubscribeMessages = null;

  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
}

async function subscribeRoom() {
  unsubscribeAll();
  const db = firebase.firestore();
  const roomRef = db.collection("rooms").doc(state.roomId);

  state.unsubscribeRoom = roomRef.onSnapshot(async (roomSnap) => {
    if (!roomSnap.exists) {
      toast("房间已被删除");
      leaveRoom(true);
      return;
    }

    state.room = roomSnap.data();
    $("#roomCode").textContent = state.room.code || "";
    $("#roomStatus").textContent = statusText(state.room.status);

    const playersSnap = await roomRef.collection("players").get();
    state.players = playersSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => (a.joinedAt?.toMillis?.() || 0) - (b.joinedAt?.toMillis?.() || 0));

    const scoresSnap = await roomRef.collection("scores").get();
    state.scores = {};
    scoresSnap.forEach((doc) => {
      state.scores[doc.id] = doc.data();
    });

    renderPlayers();
    renderScores();
    renderRoundArea();
    subscribeRound();
    subscribeMessages();
  }, (error) => {
    console.error(error);
    toast("房间连接失败");
  });
}

function subscribeRound() {
  if (state.unsubscribeRound) {
    state.unsubscribeRound();
    state.unsubscribeRound = null;
  }

  const db = firebase.firestore();
  const roundRef = db
    .collection("rooms")
    .doc(state.roomId)
    .collection("rounds")
    .orderBy("roundNumber", "desc")
    .limit(1);

  state.unsubscribeRound = roundRef.onSnapshot(async (snapshot) => {
    if (snapshot.empty) {
      state.currentRound = null;
      state.answers = {};
      renderRoundArea();
      return;
    }

    const doc = snapshot.docs[0];
    state.currentRound = { id: doc.id, ...doc.data() };

    const answersSnap = await doc.ref.collection("answers").get();
    state.answers = {};
    answersSnap.forEach((answerDoc) => {
      state.answers[answerDoc.id] = answerDoc.data();
    });

    renderRoundArea();
    startTimer();
  });
}

function subscribeMessages() {
  if (state.unsubscribeMessages) {
    state.unsubscribeMessages();
    state.unsubscribeMessages = null;
  }

  const db = firebase.firestore();
  const messagesRef = db
    .collection("rooms")
    .doc(state.roomId)
    .collection("messages")
    .orderBy("createdAt", "asc")
    .limit(50);

  state.unsubscribeMessages = messagesRef.onSnapshot((snapshot) => {
    state.messages = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data()
    }));
    renderMessages();
  });
}

function statusText(status) {
  const map = {
    waiting: "等待玩家准备",
    choosing: "房主选择人物",
    answering: "大家作答中",
    revealing: "公布答案",
    finished: "游戏结束"
  };
  return map[status] || status || "未知状态";
}

function isHost() {
  return state.room?.hostId === state.currentUser?.uid;
}

function currentPlayer() {
  return state.players.find((player) => player.id === state.currentUser?.uid);
}

function renderPlayers() {
  const list = $("#playerList");
  list.innerHTML = state.players.map((player) => {
    const score = state.scores[player.id]?.score || 0;
    const readyBadge = player.ready
      ? '<span class="badge green">已准备</span>'
      : '<span class="badge yellow">未准备</span>';
    const hostBadge = player.id === state.room?.hostId
      ? '<span class="badge">房主</span>'
      : "";

    return `
      <div class="player-item">
        <div class="player-main">
          <div class="player-name">${escapeHtml(player.avatar || "🙂")} ${escapeHtml(player.name)}</div>
          <div class="player-sub">${hostBadge} ${readyBadge} · ${score} 分</div>
        </div>
      </div>
    `;
  }).join("");

  const me = currentPlayer();
  const readyBtn = $("#readyBtn");
  if (me) {
    readyBtn.textContent = me.ready ? "取消准备" : "准备";
    readyBtn.classList.toggle("success", !me.ready);
    readyBtn.classList.toggle("secondary", me.ready);
  }

  const allReady = state.players.length >= 2 && state.players.every((p) => p.ready);
  const startBtn = $("#startBtn");
  startBtn.disabled = !isHost() || !allReady || state.room?.status !== "waiting";
  startBtn.textContent = allReady ? "开始游戏" : "等待全员准备";
}

function renderScores() {
  const list = $("#scoreList");
  const sorted = [...state.players].sort((a, b) => {
    const sa = state.scores[a.id]?.score || 0;
    const sb = state.scores[b.id]?.score || 0;
    return sb - sa;
  });

  list.innerHTML = sorted.map((player, index) => {
    const score = state.scores[player.id]?.score || 0;
    const correct = state.scores[player.id]?.correctCount || 0;
    return `
      <div class="rank-item">
        <div class="rank-main">
          <div class="rank-name">${index + 1}. ${escapeHtml(player.name)}</div>
          <div class="rank-sub">答对 ${correct} 次</div>
        </div>
        <div class="score-highlight">${score}</div>
      </div>
    `;
  }).join("");
}

function renderRoundArea() {
  const area = $("#roundArea");
  const status = state.room?.status;

  if (status === "waiting") {
    area.innerHTML = `
      <div class="muted">
        至少 2 人准备后，房主可以开始游戏。
        每轮由房主选择一位成员，其他玩家猜是谁。
      </div>
    `;
    return;
  }

  if (status === "choosing" && isHost()) {
    renderMemberPicker();
    return;
  }

  if (status === "choosing") {
    area.innerHTML = `
      <div class="muted">房主正在选择本轮人物，请稍等...</div>
    `;
    return;
  }

  if (status === "answering") {
    renderAnswerArea();
    return;
  }

  if (status === "revealing") {
    renderRevealArea();
    return;
  }

  if (status === "finished") {
    renderFinishArea();
    return;
  }

  area.innerHTML = `<div class="muted">等待房间状态更新...</div>`;
}

function renderMemberPicker() {
  const selected = state.selectedMember;
  const chips = MEMBERS.map((member) => {
    const active = member.name === selected;
    return `
      <button class="member-chip ${active ? "selected" : ""}" data-member="${escapeHtml(member.name)}">
        ${escapeHtml(member.name)}
        <small>${escapeHtml(member.group || "")}</small>
      </button>
    `;
  }).join("");

  $("#roundArea").innerHTML = `
    <h3>选择本轮要猜的人</h3>
    <div class="member-grid">${chips}</div>
    <div class="divider"></div>
    <button class="btn success" id="confirmMemberBtn" ${selected ? "" : "disabled"}>
      确认选择并开始作答
    </button>
  `;

  $$("#roundArea [data-member]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedMember = button.dataset.member;
      renderMemberPicker();
    });
  });

  $("#confirmMemberBtn").addEventListener("click", startRound);
}

function renderAnswerArea() {
  const round = state.currentRound;
  const myAnswer = state.answers[state.currentUser.uid];
  const answeredCount = Object.keys(state.answers).length;
  const total = state.players.length;

  $("#roundArea").innerHTML = `
    <div class="row">
      <div class="stat">
        <div class="label">当前轮次</div>
        <div class="value">${round?.roundNumber || "-"}</div>
      </div>
      <div class="stat">
        <div class="label">已作答</div>
        <div class="value">${answeredCount}/${total}</div>
      </div>
      <div class="stat">
        <div class="label">剩余时间</div>
        <div class="value" id="timerText">--</div>
      </div>
    </div>
    <div class="progress" style="margin:14px 0">
      <span style="width:${total ? (answeredCount / total) * 100 : 0}%"></span>
    </div>
    <div class="field">
      <label for="answerInput">你猜的是谁？</label>
      <input id="answerInput" list="memberOptions" placeholder="输入或选择成员名字" value="${escapeHtml(myAnswer?.answer || "")}" ${myAnswer ? "disabled" : ""}>
      <datalist id="memberOptions">
        ${MEMBERS.map((m) => `<option value="${escapeHtml(m.name)}"></option>`).join("")}
      </datalist>
    </div>
    <button class="btn success" id="submitAnswerBtn" ${myAnswer ? "disabled" : ""}>
      ${myAnswer ? "已提交答案" : "提交答案"}
    </button>
  `;

  if (!myAnswer) {
    $("#submitAnswerBtn").addEventListener("click", submitAnswer);
  }
}

function renderRevealArea() {
  const round = state.currentRound;
  const target = round?.targetName || "";
  const rows = state.players.map((player) => {
    const answer = state.answers[player.id]?.answer || "未作答";
    const correct = answer === target;
    return `
      <div class="answer-item">
        <div class="player-main">
          <div class="player-name">${escapeHtml(player.name)}</div>
          <div class="player-sub">猜测：${escapeHtml(answer)}</div>
        </div>
        <span class="badge ${correct ? "green" : "red"}">${correct ? "猜对 +120" : "未猜对"}</span>
      </div>
    `;
  }).join("");

  $("#roundArea").innerHTML = `
    <h3>本轮答案</h3>
    <div class="stat" style="margin-bottom:14px">
      <div class="label">被猜的人</div>
      <div class="value">${escapeHtml(target)}</div>
    </div>
    <div class="answer-list">${rows}</div>
    <div class="divider"></div>
    ${isHost() ? `
      <button class="btn success" id="nextRoundBtn">进入下一轮</button>
    ` : `
      <div class="muted">等待房主进入下一轮...</div>
    `}
  `;

  const nextBtn = $("#nextRoundBtn");
  if (nextBtn) nextBtn.addEventListener("click", nextRound);
}

function renderFinishArea() {
  const sorted = [...state.players].sort((a, b) => {
    const sa = state.scores[a.id]?.score || 0;
    const sb = state.scores[b.id]?.score || 0;
    return sb - sa;
  });

  $("#roundArea").innerHTML = `
    <h3>最终排行榜</h3>
    <div class="rank-list">
      ${sorted.map((player, index) => {
        const score = state.scores[player.id]?.score || 0;
        const correct = state.scores[player.id]?.correctCount || 0;
        return `
          <div class="rank-item">
            <div class="rank-main">
              <div class="rank-name">${index + 1}. ${escapeHtml(player.name)}</div>
              <div class="rank-sub">答对 ${correct} 次</div>
            </div>
            <div class="score-highlight">${score}</div>
          </div>
        `;
      }).join("")}
    </div>
    <div class="divider"></div>
    ${isHost() ? `
      <button class="btn success" id="restartBtn">重新开始</button>
    ` : `
      <div class="muted">等待房主重新开始...</div>
    `}
  `;

  const restartBtn = $("#restartBtn");
  if (restartBtn) restartBtn.addEventListener("click", restartGame);
}

function startTimer() {
  if (state.timer) clearInterval(state.timer);
  if (state.room?.status !== "answering" || !state.currentRound?.deadline) return;

  const update = () => {
    const el = $("#timerText");
    if (!el) {
      clearInterval(state.timer);
      return;
    }

    const deadline = state.currentRound.deadline.toDate().getTime();
    const remain = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
    const minutes = Math.floor(remain / 60);
    const seconds = remain % 60;
    el.textContent = `${minutes}:${String(seconds).padStart(2, "0")}`;

    if (remain <= 0) {
      clearInterval(state.timer);
      el.textContent = "时间到";
    }
  };

  update();
  state.timer = setInterval(update, 500);
}

async function toggleReady() {
  const me = currentPlayer();
  if (!me) return;

  try {
    const db = firebase.firestore();
    await db
      .collection("rooms")
      .doc(state.roomId)
      .collection("players")
      .doc(state.currentUser.uid)
      .update({ ready: !me.ready });
  } catch (error) {
    console.error(error);
    toast(error.message || "操作失败");
  }
}

async function startGame() {
  if (!isHost()) return;

  try {
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(state.roomId);
    await roomRef.update({
      status: "choosing",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  } catch (error) {
    console.error(error);
    toast(error.message || "开始失败");
  }
}

async function startRound() {
  if (!isHost() || !state.selectedMember) return;

  try {
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(state.roomId);
    const roundNumber = (state.room.roundNumber || 0) + 1;
    const deadline = new Date(Date.now() + 45 * 1000);

    await db.runTransaction(async (transaction) => {
      const roomSnap = await transaction.get(roomRef);
      if (!roomSnap.exists) throw new Error("房间不存在");
      if (roomSnap.data().status !== "choosing") throw new Error("当前状态不能开始本轮");

      const roundRef = roomRef.collection("rounds").doc();
      transaction.set(roundRef, {
        roundNumber,
        targetName: state.selectedMember,
        status: "answering",
        deadline: firebase.firestore.Timestamp.fromDate(deadline),
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });

      transaction.update(roomRef, {
        status: "answering",
        roundNumber,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    });

    state.selectedMember = null;
  } catch (error) {
    console.error(error);
    toast(error.message || "开始本轮失败");
  }
}

async function submitAnswer() {
  const input = $("#answerInput");
  const answer = input.value.trim();
  if (!answer) {
    toast("请输入你猜的成员名字");
    return;
  }

  const round = state.currentRound;
  if (!round) return;

  try {
    const db = firebase.firestore();
    const answerRef = db
      .collection("rooms")
      .doc(state.roomId)
      .collection("rounds")
      .doc(round.id)
      .collection("answers")
      .doc(state.currentUser.uid);

    await answerRef.set({
      answer,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    toast("答案已提交");
  } catch (error) {
    console.error(error);
    toast(error.message || "提交失败");
  }
}

async function nextRound() {
  if (!isHost()) return;

  try {
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(state.roomId);
    const round = state.currentRound;
    if (!round) return;

    await db.runTransaction(async (transaction) => {
      const roomSnap = await transaction.get(roomRef);
      if (!roomSnap.exists) throw new Error("房间不存在");

      const answersSnap = await transaction.get(
        roomRef.collection("rounds").doc(round.id).collection("answers")
      );

      const playersSnap = await transaction.get(roomRef.collection("players"));
      const players = playersSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

      players.forEach((player) => {
        const answer = answersSnap.docs.find((doc) => doc.id === player.id)?.data()?.answer;
        const correct = answer === round.targetName;
        const scoreRef = roomRef.collection("scores").doc(player.id);

        transaction.update(scoreRef, {
          score: firebase.firestore.FieldValue.increment(correct ? 120 : 0),
          correctCount: firebase.firestore.FieldValue.increment(correct ? 1 : 0)
        });
      });

      const nextStatus = (roomSnap.data().roundNumber || 0) >= 8 ? "finished" : "choosing";
      transaction.update(roomRef, {
        status: nextStatus,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    });

    state.selectedMember = null;
  } catch (error) {
    console.error(error);
    toast(error.message || "进入下一轮失败");
  }
}

async function restartGame() {
  if (!isHost()) return;

  try {
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(state.roomId);
    const playersSnap = await roomRef.collection("players").get();

    const batch = db.batch();
    batch.update(roomRef, {
      status: "waiting",
      roundNumber: 0,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    playersSnap.forEach((doc) => {
      batch.update(doc.ref, { ready: false });
      batch.set(roomRef.collection("scores").doc(doc.id), {
        score: 0,
        correctCount: 0
      });
    });

    await batch.commit();
    state.selectedMember = null;
    toast("已重新开始");
  } catch (error) {
    console.error(error);
    toast(error.message || "重新开始失败");
  }
}

async function sendMessage() {
  const input = $("#chatInput");
  const text = input.value.trim();
  if (!text) return;

  try {
    const db = firebase.firestore();
    const me = currentPlayer();
    await db
      .collection("rooms")
      .doc(state.roomId)
      .collection("messages")
      .add({
        playerId: state.currentUser.uid,
        playerName: me?.name || "玩家",
        text,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    input.value = "";
  } catch (error) {
    console.error(error);
    toast(error.message || "发送失败");
  }
}

function renderMessages() {
  const box = $("#chatBox");
  box.innerHTML = state.messages.map((message) => {
    const mine = message.playerId === state.currentUser?.uid;
    return `
      <div class="message-item" style="${mine ? "border-color:#6366f1" : ""}">
        <div class="message-name">${escapeHtml(message.playerName)}</div>
        <div class="message-text">${escapeHtml(message.text)}</div>
        <div class="message-time">${formatTime(message.createdAt)}</div>
      </div>
    `;
  }).join("");
  box.scrollTop = box.scrollHeight;
}

async function copyInviteCode() {
  const code = state.room?.code || "";
  try {
    await navigator.clipboard.writeText(code);
    toast("邀请码已复制");
  } catch {
    toast("请长按邀请码手动复制");
  }
}

async function leaveRoom(force = false) {
  if (!force && !confirm("确定离开房间吗？")) return;

  unsubscribeAll();
  state.roomId = null;
  state.room = null;
  state.players = [];
  state.scores = {};
  state.currentRound = null;
  state.answers = {};
  state.messages = [];
  state.selectedMember = null;
  showScreen("homeScreen");
}

function bindEvents() {
  $("#createRoomBtn").addEventListener("click", createRoom);
  $("#joinRoomBtn").addEventListener("click", joinRoom);
  $("#readyBtn").addEventListener("click", toggleReady);
  $("#startBtn").addEventListener("click", startGame);
  $("#sendMessageBtn").addEventListener("click", sendMessage);
  $("#chatInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") sendMessage();
  });
  $("#copyCodeBtn").addEventListener("click", copyInviteCode);
  $("#leaveRoomBtn").addEventListener("click", () => leaveRoom(false));

  $("#joinCode").addEventListener("input", (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  });
}

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  showScreen("homeScreen");
});
