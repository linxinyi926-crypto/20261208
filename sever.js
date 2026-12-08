// 引入 Node.js 內建的 http 模組，用來建立 HTTP 伺服器
const http = require('http');
// 引入 Node.js 內建的 path 模組，用來安全組合資料夾路徑
const path = require('path');
// 引入 express 框架，用來提供靜態網頁檔案
const express = require('express');
// 引入 socket.io 的 Server 類別，用來處理即時雙向多人連線
const { Server } = require('socket.io');

// 建立 express 應用程式實例
const app = express();
// 使用 express 建立底層 HTTP 伺服器
const server = http.createServer(app);

// 讀取環境變數 PORT，若未設定則預設為 3000
const PORT = Number(process.env.PORT) || 3000;
// 讀取環境變數 TEACHER_KEY 作為老師重置密碼，若未設定則預設為 'teacher123'
const TEACHER_KEY = process.env.TEACHER_KEY || 'teacher123';
// 讀取環境變數 ALLOW_ORIGIN，允許指定網址（例如 GitHub Pages）跨網域連線，未設定則允許所有來源
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN
  ? process.env.ALLOW_ORIGIN.split(',').map((url) => url.trim())
  : '*';

// 設定 express 提供 public 資料夾裡的靜態網頁檔案（HTML、JS、CSS 等）
app.use(express.static(path.join(__dirname, 'public')));

// 初始化 Socket.IO 伺服器並設定跨網域（CORS）權限
const io = new Server(server, {
  // 設定 CORS 允許的來源與請求方法
  cors: {
    // 允許來自環境變數 ALLOW_ORIGIN 的網域連線
    origin: ALLOW_ORIGIN,
    // 允許 GET 與 POST 連線方法
    methods: ['GET', 'POST']
  }
});

// 建立記憶體物件儲存目前線上的所有玩家狀態（以 socket.id 為鍵值）
const players = {};
// 建立記憶體陣列儲存完成全部 6 題的排行榜紀錄
let leaderboard = [];
// 記錄目前這一局開始的伺服器時間戳記（毫秒）
let roundStartTime = Date.now();

// 輔助函式：檢查數值是否為合法有限數字，並限制在指定範圍內
function clampNumber(val, min, max, fallback = 0) {
  // 將傳入值轉換為數字型態
  const num = Number(val);
  // 若不是有限數字（例如 NaN 或 Infinity），回傳預設值
  if (!Number.isFinite(num)) return fallback;
  // 回傳被限制在 [min, max] 區間內的數值
  return Math.min(max, Math.max(min, num));
}

// 輔助函式：檢查並清理玩家暱稱，確保為字串且最多 12 個字
function sanitizeNickname(rawName) {
  // 若傳入不是字串，給予預設暱稱
  if (typeof rawName !== 'string') return '冒險玩家';
  // 去除前後空白字元
  const trimmed = rawName.trim();
  // 若去除空白後為空字串，給予預設暱稱
  if (trimmed.length === 0) return '冒險玩家';
  // 使用 Array.from 確保中文字與表情符號皆能正確計算字數並截取最多 12 個字
  return Array.from(trimmed).slice(0, 12).join('');
}

// 輔助函式：重新排序記憶體中的排行榜並廣播給所有連線玩家
function broadcastLeaderboard() {
  // 依照完成順序（finishedOrder 由小到大）進行排序
  leaderboard.sort((a, b) => a.finishedOrder - b.finishedOrder);
  // 透過 Socket.IO 向全體玩家廣播最新的 rank 事件
  io.emit('rank', leaderboard);
}

// 監聽新的玩家 WebSocket 連線事件
io.on('connection', (socket) => {
  // 在伺服器終端機印出新連線的玩家 ID
  console.log(`玩家已連線：${socket.id}`);

  // 監聽玩家發送的 join 事件（包含暱稱與角色編號）
  socket.on('join', (data = {}) => {
    // 檢查並過濾暱稱，限制最多 12 個字
    const nickname = sanitizeNickname(data.nickname);
    // 檢查角色編號範圍，限制為 0 到 10 之間的整數
    const roleId = Math.floor(clampNumber(data.roleId, 0, 10, 0));

    // 在記憶體中建立該玩家的初始資料
    players[socket.id] = {
      // 記錄玩家的 Socket 唯一識別碼
      id: socket.id,
      // 記錄過濾後的玩家暱稱
      nickname: nickname,
      // 記錄角色編號
      roleId: roleId,
      // 記錄初始 X 座標（預設在左上平台起點 -7.5）
      x: -7.5,
      // 記錄初始 Z 座標（預設在左上平台起點 -4.5）
      z: -4.5,
      // 記錄初始面向角度（弧度）
      facing: 0,
      // 記錄目前答對（或集章）題數，初始為 0
      correctCount: 0,
      // 記錄第一次就答對的題數，初始為 0
      firstTryCount: 0,
      // 記錄加入本局的伺服器時間戳記
      joinedAt: Date.now(),
      // 標記是否已完成全部 6 題
      finished: false
    };

    // 單獨將目前最新的排行榜傳送給剛加入的玩家
    socket.emit('rank', leaderboard);
    // 在伺服器終端機印出玩家加入訊息
    console.log(`玩家加入遊戲：${nickname} (角色編號: ${roleId})`);
  });

  // 監聽玩家發送的 move 事件（更新 x、z 座標與面向角度）
  socket.on('move', (data = {}) => {
    // 取得該連線對應的玩家資料
    const player = players[socket.id];
    // 若玩家尚未執行 join 則忽略此封包
    if (!player) return;

    // 檢查並更新 X 座標範圍（限制在 -50 到 50 之間）
    player.x = clampNumber(data.x, -50, 50, player.x);
    // 檢查並更新 Z 座標範圍（限制在 -50 到 50 之間）
    player.z = clampNumber(data.z, -50, 50, player.z);
    // 檢查並更新面向角度範圍（限制在 -2π 到 2π 之間）
    player.facing = clampNumber(data.facing, -Math.PI * 2, Math.PI * 2, player.facing);
  });

  // 監聽玩家發送的 progress 事件（答對題數、第一次就答對題數）
  socket.on('progress', (data = {}) => {
    // 取得該連線對應的玩家資料
    const player = players[socket.id];
    // 若玩家尚未加入則忽略
    if (!player) return;

    // 檢查答對題數範圍（限制在 0 到 6 之間的整數）
    const correctCount = Math.floor(clampNumber(data.correctCount, 0, 6, 0));
    // 檢查第一次就答對題數範圍（不可超過答對題數，限制在 0 到 correctCount 之間）
    const firstTryCount = Math.floor(clampNumber(data.firstTryCount, 0, correctCount, 0));

    // 更新玩家記憶體中的答題進度
    player.correctCount = correctCount;
    // 更新玩家記憶體中的首次答對題數
    player.firstTryCount = firstTryCount;

    // 檢查是否達成「六題全對」且尚未登記進排行榜
    if (correctCount === 6 && !player.finished) {
      // 標記該玩家已完成，避免重複計算名次
      player.finished = true;
      // 取得伺服器的當前時間戳記（毫秒）
      const serverNow = Date.now();
      // 計算完成順序（目前排行榜人數 + 1）
      const finishedOrder = leaderboard.length + 1;
      // 使用伺服器時間計算從玩家加入（或開局）到完成的總用時（秒，取小數點後兩位）
      const baseTime = Math.max(player.joinedAt, roundStartTime);
      // 計算經過秒數並確保不小於 0
      const elapsedSeconds = Number(((serverNow - baseTime) / 1000).toFixed(2));

      // 將該玩家的通關成績推入記憶體排行榜陣列
      leaderboard.push({
        // 玩家 Socket ID
        id: socket.id,
        // 玩家暱稱
        nickname: player.nickname,
        // 玩家角色編號
        roleId: player.roleId,
        // 完成順序（第幾名完成）
        finishedOrder: finishedOrder,
        // 總答對題數（6 題）
        correctCount: correctCount,
        // 第一次就答對題數
        firstTryCount: firstTryCount,
        // 花費時間（秒）
        elapsedSeconds: elapsedSeconds,
        // 伺服器記錄的完成時間戳記
        finishedAt: serverNow
      });

      // 排行榜發生變化，立即廣播 rank 事件給所有玩家
      broadcastLeaderboard();
    }
  });

  // 監聽老師發送的 reset 事件（必須附上正確密碼才能清空開新一局）
  socket.on('reset', (data = {}) => {
    // 取得傳入的密碼字串
    const key = typeof data.key === 'string' ? data.key : '';
    // 驗證密碼是否與環境變數 TEACHER_KEY 相符
    if (key !== TEACHER_KEY) {
      // 若密碼錯誤，回傳錯誤提示給發送者
      socket.emit('resetResult', { ok: false, message: '老師密碼錯誤，無法重置遊戲！' });
      // 結束處理函式
      return;
    }

    // 清空記憶體中的排行榜陣列
    leaderboard = [];
    // 重新記錄新一局的伺服器開始時間
    roundStartTime = Date.now();

    // 重置目前所有線上玩家的答題進度與完成狀態
    Object.values(players).forEach((p) => {
      // 答對題數歸零
      p.correctCount = 0;
      // 首次答對題數歸零
      p.firstTryCount = 0;
      // 完成標記重設為 false
      p.finished = false;
      // 將計時起點更新為新一局開始時間
      p.joinedAt = roundStartTime;
    });

    // 廣播清空後的空排行榜給所有玩家
    broadcastLeaderboard();
    // 廣播通知全體玩家老師已開啟新一局
    io.emit('gameReset', { roundStartTime: roundStartTime });
    // 回傳成功訊息給老師端
    socket.emit('resetResult', { ok: true, message: '已成功清空排行榜並開啟新一局！' });
    // 在伺服器終端機印出重置紀錄
    console.log('老師已驗證密碼並重置遊戲進入新一局');
  });

  // 監聽玩家斷線事件
  socket.on('disconnect', () => {
    // 若該玩家存在於線上名單中，將其從記憶體移除
    if (players[socket.id]) {
      // 印出玩家離開紀錄
      console.log(`玩家已離線：${players[socket.id].nickname}`);
      // 刪除該玩家的線上位置資料
      delete players[socket.id];
    }
  });
});

// 設定計時器：每 0.1 秒（100 毫秒）將所有線上玩家的位置與狀態廣播給大家
setInterval(() => {
  // 透過 Socket.IO 向全體連線客戶端發送 players 事件
  io.emit('players', players);
}, 100);

// 啟動 HTTP 與 Socket.IO 伺服器並監聽指定埠號
server.listen(PORT, () => {
  // 在終端機顯示伺服器啟動成功訊息與網址
  console.log(`多人遊戲伺服器已啟動：http://localhost:${PORT}`);
});