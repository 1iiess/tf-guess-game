const MEMBERS = window.MEMBERS || [];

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
  currentUser: null,
  single: {
    target: null,
    score: 0,
    correct: 0,
    total: 0,
    attempts: 0,
    hinted: false,
    answered: false,
    recent: []
  }
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function toast(message) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2400);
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
  return ["🎤", "🌟", "💙", "💜", "🩷", "💚", "🧡", "💛"][index % 8];
}

function formatTime(timestamp) {
  if (!timestamp) return "";
  const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function showPage(pageId) {
  $$(".page").forEach(page => page.classList.remove("active"));
  const page = document.getElementById(pageId);
  if (page) page.classList.add("active");
}

function setButtonLoading(button, loading, text) {
  if (!button) return;
  button.disabled = loading;
  if (text) button.dataset.originalText = button.textContent;
  button.textContent = loading ? "处理中..." : button.dataset.originalText || text;
}

async function ensureAuth() {
  if (state.currentUser) return state.currentUser;
  const result = await firebase.auth().signInAnonymously();
  state.currentUser = result.user;
  return state.currentUser;
}

/* ===================== 单人模式 ===================== */

function normalizeName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "")
    .toLowerCase();
}

function pickSingleMember() {
  if (!MEMBERS.length) {
    toast("没有读取到成员题库，请检查 data/members.js");
    return null;
  }

  const recentSet = new Set(state.single.recent.slice(-Math.min(12, MEMBERS.length - 1)));
  const available = MEMBERS.filter(member => !recentSet.has(member.name));
  const pool = available.length ? available : MEMBERS;

  return pool[Math.floor(Math.random() * pool.length)];
}

function updateSingleStats() {
  const s = state.single;
  $("#singleScore").textContent = s.score;
  $("#singleCorrect").textContent = s.correct;
  $("#singleTotal").textContent = s.total;
  $("#singleAccuracy").textContent = s.total ? `${Math.round((s.correct / s.total) * 100)}%` : "0%";
}

function renderSingleClue() {
  const s = state.single;
  const target = s.target;
  if (!target) return;

  const group = target.group || "未知团体";
  const length = target.name.length;
  const first = target.name[0] || "";

  let clue = `所属团体：${group}。名字共 ${length} 个字。`;

  if (s.hinted) {
    clue += ` 首字是「${first}」。`;
  }

  $("#singleClue").textContent = clue;
}

function startSingleRound() {
  const target = pickSingleMember();
  if (!target) return;

  state.single.target = target;
  state.single.attempts = 0;
  state.single.hinted = false;
  state.single.answered = false;

  $("#singleGuessInput").value = "";
  $("#singleGuessInput").disabled = false;
  $("#submitSingleBtn").disabled = false;
  $("#singleHintBtn").disabled = false;
  $("#singleSkipBtn").disabled = false;
  $("#singleNextBtn").classList.add("hidden");
  $("#singleFeedback").className = "feedback";
  $("#singleFeedback").textContent = "根据线索猜一猜是谁吧。";

  renderSingleClue();
  updateSingleStats();
  $("#singleGuessInput").focus();
}

function checkSingleAnswer() {
  const s = state.single;
  if (!s.target || s.answered) return;

  const input = $("#singleGuessInput");
  const answer = normalizeName(input.value);

  if (!answer) {
    $("#singleFeedback").className = "feedback error";
    $("#singleFeedback").textContent = "请先输入成员名字。";
    return;
  }

  s.attempts += 1;
  const correct = answer === normalizeName(s.target.name);

  if (correct) {
    s.answered = true;
    s.total += 1;
    s.correct += 1;

    const gained = Math.max(40, 100 - (s.attempts - 1) * 20);
    s.score += gained;
    s.recent.push(s.target.name);

    $("#singleFeedback").className = "feedback success";
    $("#singleFeedback").innerHTML = `猜对了！答案是 <strong>${escapeHtml(s.target.name)}</strong>，本轮获得 ${gained} 分。`;

    input.disabled = true;
    $("#submitSingleBtn").disabled = true;
    $("#singleHintBtn").disabled = true;
    $("#singleSkipBtn").disabled = true;
    $("#singleNextBtn").classList.remove("hidden");
    updateSingleStats();
  } else {
    const close = MEMBERS.find(member => {
      const name = normalizeName(member.name);
      return name && (name.includes(answer) || answer.includes(name));
    });

    $("#singleFeedback").className = "feedback error";
    $("#singleFeedback").innerHTML = `还不对，已经猜了 ${s.attempts} 次。${close ? `你输入的名字可能是「${escapeHtml(close.name)}」，再想想。` : "换一个名字试试。"}`;

    input.value = "";
    input.focus();
  }
}

function showSingleHint() {
  const s = state.single;
  if (!s.target || s.answered) return;

  s.hinted = true;
  renderSingleClue();
  $("#singleFeedback").className = "feedback";
  $("#singleFeedback").textContent = "已显示首字提示。";
}

function skipSingleRound() {
  const s = state.single;
  if (!s.target || s.answered) return;

  s.answered = true;
  s.total += 1;
  s.recent.push(s.target.name);

  $("#singleFeedback").className = "feedback warning";
  $("#singleFeedback").innerHTML = `本轮答案是 <strong>${escapeHtml(s.target.name)}</strong>，所属团体：${escapeHtml(s.target.group || "未知")}。`;

  $("#singleGuessInput").disabled = true;
  $("#submitSingleBtn").disabled = true;
  $("#singleHintBtn").disabled = true;
  $("#singleSkipBtn").disabled = true;
  $("#singleNextBtn").classList.remove("hidden");
  updateSingleStats();
}

/* ===================== 多人房间 ===================== */

async function createRoom() {
  const name = $("#nicknameInput").value.trim();
  if (!name) {
    toast("请先输入昵称");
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

    await db.runTransaction(async transaction => {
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
    await enterRoom(roomId);
  } catch (error) {
    console.error(error);
    toast(error.message || "创建房间失败");
  } finally {
    setButtonLoading(button, false, "创建房间");
  }
}

async function joinRoom() {
  const name = $("#nicknameInput").value.trim();
  const code = $("#joinRoomInput").value.trim().toUpperCase();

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
    const codeSnap = await db.collection("codeToRoom").doc(code).get();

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

    if (roomSnap.data().status === "finished") {
      toast("这场游戏已经结束");
      return;
    }

    await db.runTransaction(async transaction => {
      const roomSnap = await transaction.get(roomRef);
      if (!roomSnap.exists) throw new Error("房间不存在");

      const playerRef = roomRef.collection("players").doc(user.uid);
      const playerSnap = await transaction.get(playerRef);
      const playersSnap = await transaction.get(roomRef.collection("players"));
      const players = playersSnap.docs.map(doc => doc.data());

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
  showPage("roomPage");
  await subscribeRoom();
}

function unsubscribeAll() {
  [
    state.unsubscribeRoom,
    state.unsubscribeRound,
    state.unsubscribeMessages
  ].forEach(unsubscribe => {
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

  state.unsubscribeRoom = roomRef.onSnapshot(async roomSnap => {
    if (!roomSnap.exists) {
      toast("房间已被删除");
      leaveRoom(true);
      return;
    }

    state.room = roomSnap.data();
    $("#roomCode").textContent = state.room.code || "------";
    $("#roomStatus").textContent = statusText(state.room.status);

    const playersSnap = await roomRef.collection("players").get();
    state.players = playersSnap.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => (a.joinedAt?.toMillis?.() || 0) - (b.joinedAt?.toMillis?.() || 0));

    const scoresSnap = await roomRef.collection("scores").get();
    state.scores = {};
    scoresSnap.forEach(doc => {
      state.scores[doc.id] = doc.data();
    });

    $("#playerCount").textContent = `${state.players.length}/4`;
    renderPlayers();
    renderRoomActions();
    subscribeRound();
    subscribeMessages();
  }, error => {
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

  state.unsubscribeRound = roundRef.onSnapshot(async snapshot => {
    if (snapshot.empty) {
      state.currentRound = null;
      state.answers = {};
      renderGamePage();
      return;
    }

    const doc = snapshot.docs[0];
    state.currentRound = { id: doc.id, ...doc.data() };

    const answersSnap = await doc.ref.collection("answers").get();
    state.answers = {};
    answersSnap.forEach(answerDoc => {
      state.answers[answerDoc.id] = answerDoc.data();
    });

    renderGamePage();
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

  state.unsubscribeMessages = messagesRef.onSnapshot(snapshot => {
    state.messages = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    renderChat("chatList");
    renderChat("gameChatList");
  });
}

function statusText(status) {
  const map = {
    waiting: "等待准备",
    choosing: "房主选择人物",
    answering: "答题中",
    judging: "房主判定",
    revealing: "公布答案",
    finished: "游戏结束"
  };
  return map[status] || status || "未知状态";
}

function isHost() {
  return state.room?.hostId === state.currentUser?.uid;
}

function currentPlayer() {
  return state.players.find(player => player.id === state.currentUser?.uid);
}

function renderPlayers() {
  const list = $("#playerList");
  list.innerHTML = state.players.map(player => {
    const score = state.scores[player.id]?.score || 0;
    const ready = player.ready
      ? '<span class="badge success">已准备</span>'
      : '<span class="badge">未准备</span>';
    const host = player.id === state.room?.hostId
      ? '<span class="badge">房主</span>'
      : "";

    return `
      <div class="player-item">
        <div class="player-main">
          <div class="player-name">${escapeHtml(player.avatar || "🙂")} ${escapeHtml(player.name)}</div>
          <div class="player-sub">${host} ${ready} · ${score} 分</div>
        </div>
      </div>
    `;
  }).join("");
}

function renderRoomActions() {
  const me = currentPlayer();
  const readyBtn = $("#readyBtn");
  const startBtn = $("#startRoomBtn");

  if (me) {
    readyBtn.textContent = me.ready ? "取消准备" : "准备";
    readyBtn.classList.toggle("secondary-btn", !me.ready);
    readyBtn.classList.toggle("primary-btn", me.ready);
  }

  const allReady = state.players.length >= 2 && state.players.every(player => player.ready);
  startBtn.disabled = !isHost() || !allReady || state.room?.status !== "waiting";
  startBtn.textContent = allReady ? "开始游戏" : "等待全员准备";
}

function renderGamePage() {
  const status = state.room?.status;
  const round = state.currentRound;

  if (status === "waiting" || !round) {
    showPage("roomPage");
    return;
  }

  showPage("gamePage");

  $("#roundStatus").textContent = statusText(status);

  if (status === "choosing" && isHost()) {
    renderMemberPicker();
    return;
  }

  if (status === "choosing") {
    $("#gameClue").innerHTML = `<p>房主正在选择本轮人物，请稍等...</p>`;
    $("#answerSubmitArea").classList.add("hidden");
    $("#judgeArea").classList.add("hidden");
    return;
  }

  if (status === "answering") {
    renderAnswerArea();
    return;
  }

  if (status === "judging" || status === "revealing") {
    renderJudgeArea();
    return;
  }

  if (status === "finished") {
    renderRanking();
    showPage("resultPage");
  }
}

function renderMemberPicker() {
  $("#gameClue").innerHTML = `
    <p>请选择本轮要猜的成员：</p>
    <div class="member-grid">
      ${MEMBERS.map(member => `
        <button class="member-chip" data-member="${escapeHtml(member.name)}">
          ${escapeHtml(member.name)}
          <small>${escapeHtml(member.group || "")}</small>
        </button>
      `).join("")}
    </div>
  `;

  $("#answerSubmitArea").classList.add("hidden");
  $("#judgeArea").classList.add("hidden");

  $$("#gameClue [data-member]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedMember = button.dataset.member;
      $$("#gameClue [data-member]").forEach(item => item.classList.remove("selected"));
      button.classList.add("selected");
      startRound();
    });
  });
}

function renderAnswerArea() {
  const round = state.currentRound;
  const myAnswer = state.answers[state.currentUser.uid];
  const answeredCount = Object.keys(state.answers).length;

  $("#gameClue").innerHTML = `
    <p>本轮线索：所属团体为 <strong>${escapeHtml(round?.groupHint || "等待房主公布")}</strong>。</p>
    <p>已作答：${answeredCount}/${state.players.length}</p>
    <p>剩余时间：<strong id="timerText">--</strong></p>
  `;

  $("#answerSubmitArea").classList.remove("hidden");
  $("#judgeArea").classList.add("hidden");

  const input = $("#gameGuessInput");
  input.value = myAnswer?.answer || "";
  input.disabled = Boolean(myAnswer);
  $("#submitAnswerBtn").disabled = Boolean(myAnswer);
  $("#submitAnswerBtn").textContent = myAnswer ? "已提交" : "提交答案";
}

function renderJudgeArea() {
  const round = state.currentRound;
  const target = round?.targetName || "";

  $("#gameClue").innerHTML = `
    <p>本轮答案：<strong>${escapeHtml(target)}</strong></p>
  `;

  $("#answerSubmitArea").classList.add("hidden");
  $("#judgeArea").classList.remove("hidden");

  const judgeList = $("#judgeList");
  judgeList.innerHTML = state.players.map(player => {
    const answer = state.answers[player.id]?.answer || "未作答";
    const correct = answer === target;

    return `
      <div class="judge-item">
        <div>
          <strong>${escapeHtml(player.name)}</strong>
          <span>猜测：${escapeHtml(answer)}</span>
        </div>
        <span class="badge ${correct ? "success" : "error"}">${correct ? "正确" : "错误"}</span>
      </div>
    `;
  }).join("");

  const enterBtn = $("#enterJudgingBtn");
  const nextBtn = $("#nextRoundBtn");

  if (isHost() && state.room.status === "answering") {
    enterBtn.classList.remove("hidden");
    nextBtn.classList.add("hidden");
  } else if (isHost() && state.room.status === "judging") {
    enterBtn.classList.add("hidden");
    nextBtn.classList.remove("hidden");
  } else {
    enterBtn.classList.add("hidden");
    nextBtn.classList.add("hidden");
  }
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
    await firebase.firestore()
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

async function startRoom() {
  if (!isHost()) return;

  try {
    await firebase.firestore()
      .collection("rooms")
      .doc(state.roomId)
      .update({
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

  const member = MEMBERS.find(item => item.name === state.selectedMember);
  if (!member) return;

  try {
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(state.roomId);
    const roundNumber = (state.room.roundNumber || 0) + 1;
    const deadline = new Date(Date.now() + 45 * 1000);

    await db.runTransaction(async transaction => {
      const roomSnap = await transaction.get(roomRef);
      if (!roomSnap.exists) throw new Error("房间不存在");
      if (roomSnap.data().status !== "choosing") throw new Error("当前状态不能开始本轮");

      const roundRef = roomRef.collection("rounds").doc();
      transaction.set(roundRef, {
        roundNumber,
        targetName: member.name,
        groupHint: member.group || "未知团体",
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
  const input = $("#gameGuessInput");
  const answer = input.value.trim();
  const round = state.currentRound;

  if (!answer) {
    toast("请输入你猜的成员名字");
    return;
  }

  if (!round) return;

  try {
    await firebase.firestore()
      .collection("rooms")
      .doc(state.roomId)
      .collection("rounds")
      .doc(round.id)
      .collection("answers")
      .doc(state.currentUser.uid)
      .set({
        answer,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
      });

    toast("答案已提交");
  } catch (error) {
    console.error(error);
    toast(error.message || "提交失败");
  }
}

async function enterJudging() {
  if (!isHost()) return;

  try {
    await firebase.firestore()
      .collection("rooms")
      .doc(state.roomId)
      .update({
        status: "judging",
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
  } catch (error) {
    console.error(error);
    toast(error.message || "进入判定失败");
  }
}

async function nextRound() {
  if (!isHost()) return;

  try {
    const db = firebase.firestore();
    const roomRef = db.collection("rooms").doc(state.roomId);
    const round = state.currentRound;
    if (!round) return;

    await db.runTransaction(async transaction => {
      const roomSnap = await transaction.get(roomRef);
      if (!roomSnap.exists) throw new Error("房间不存在");

      const answersSnap = await transaction.get(
        roomRef.collection("rounds").doc(round.id).collection("answers")
      );

      const playersSnap = await transaction.get(roomRef.collection("players"));
      const players = playersSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

      players.forEach(player => {
        const answer = answersSnap.docs.find(doc => doc.id === player.id)?.data()?.answer;
        const correct = normalizeName(answer) === normalizeName(round.targetName);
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

function renderRanking() {
  const sorted = [...state.players].sort((a, b) => {
    const sa = state.scores[a.id]?.score || 0;
    const sb = state.scores[b.id]?.score || 0;
    return sb - sa;
  });

  $("#rankingList").innerHTML = sorted.map((player, index) => {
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

async function sendMessage(inputId) {
  const input = $(inputId);
  const text = input.value.trim();
  if (!text) return;

  try {
    const me = currentPlayer();
    await firebase.firestore()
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

function renderChat(containerId) {
  const box = document.getElementById(containerId);
  if (!box) return;

  box.innerHTML = state.messages.map(message => {
    const mine = message.playerId === state.currentUser?.uid;

    return `
      <div class="message-item ${mine ? "mine" : ""}">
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
  showPage("homePage");
}

function bindEvents() {
  $$("[data-page]").forEach(button => {
    button.addEventListener("click", () => {
      showPage(button.dataset.page);
    });
  });

  const bindClick = (selector, handler) => {
    const el = $(selector);
    if (el) el.addEventListener("click", handler);
  };

  const bindEnter = (selector, handler) => {
    const el = $(selector);
    if (el) {
      el.addEventListener("keydown", event => {
        if (event.key === "Enter") handler();
      });
    }
  };

  bindClick("#singleStartBtn", startSingleRound);
  bindClick("#singleHintBtn", showSingleHint);
  bindClick("#singleSkipBtn", skipSingleRound);
  bindClick("#singleNextBtn", startSingleRound);
  bindClick("#submitSingleBtn", checkSingleAnswer);
  bindEnter("#singleGuessInput", checkSingleAnswer);

  bindClick("#createRoomBtn", createRoom);
  bindClick("#joinRoomBtn", joinRoom);
  bindClick("#readyBtn", toggleReady);
  bindClick("#startRoomBtn", startRoom);
  bindClick("#submitAnswerBtn", submitAnswer);
  bindClick("#enterJudgingBtn", enterJudging);
  bindClick("#nextRoundBtn", nextRound);
  bindClick("#copyCodeBtn", copyInviteCode);
  bindClick("#leaveRoomBtn", () => leaveRoom(false));
  bindClick("#leaveGameBtn", () => leaveRoom(false));
  bindClick("#backHomeBtn", () => showPage("homePage"));

  bindClick("#sendChatBtn", () => sendMessage("#chatInput"));
  bindClick("#sendGameChatBtn", () => sendMessage("#gameChatInput"));
  bindEnter("#chatInput", () => sendMessage("#chatInput"));
  bindEnter("#gameChatInput", () => sendMessage("#gameChatInput"));

  const joinInput = $("#joinRoomInput");
  if (joinInput) {
    joinInput.addEventListener("input", event => {
      event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  updateSingleStats();
  showPage("homePage");
});

document.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    document.querySelectorAll("[data-page]").forEach(btn => {
      btn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();

        const pageId = btn.getAttribute("data-page");
        document.querySelectorAll(".page").forEach(page => {
          page.classList.remove("active");
        });

        const target = document.getElementById(pageId);
        if (target) {
          target.classList.add("active");
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      }, true);
    });
  }, 300);
});
