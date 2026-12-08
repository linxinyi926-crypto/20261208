// 宣告 Three.js 核心變數：場景、透視攝影機、渲染器
let scene, camera, renderer;
// 宣告控制攝影機距離縮放的變數 viewSize（代表攝影機到中心點的距離）
let viewSize = 35;
// 宣告攝影機水平旋轉角度（方位角，預設 45 度從右前方觀看）
let camAzimuth = Math.PI / 4;
// 宣告攝影機俯視角度（預設 35 度，範圍限制在 15 度到 50 度之間）
let camPitchDeg = 35;
// 宣告目標俯視角度，用於讓滑鼠上下移動時的視角轉換更滑順
let targetPitchDeg = 35;

// 宣告場景實體變數：NPC 陣列、玩家角色物件、可行走地面網格陣列、5 個集章點陣列
let travelers = [];
let player = null;
let walkableMeshes = [];
let stampSpots = [];

// 宣告目前玩家正踩在裡面的集章點（用於在畫面下方顯示地點說明）
let activeSpot = null;

// 宣告射線偵測器與標準化滑鼠座標向量
let raycaster = new THREE.Raycaster();
let pointerNDC = new THREE.Vector2();

// 宣告滑鼠按下時的起始座標與拖曳狀態（用來區分「點擊移動」與「按住左鍵旋轉鏡頭」）
let pressStartX = 0;
let pressStartY = 0;
let isDraggingCamera = false;

// 宣告用於計算幀間隔時間的變數
let lastTime = 0;

// === 多人連線相關變數 ===
let socket = null;
let remotePlayers = {};
let serverLeaderboard = [];
let lastSentMoveTime = 0;
let lastSentCollectedCount = -1;

// 宣告玩家初始外觀與暱稱設定物件
let playerConfig = {
  nickname: '快樂小玩家',
  roleId: Math.floor(Math.random() * 5),
  shirtColor: '#ff5252',
  hairColor: '#3e2723',
  hasHat: true,
  hatColor: '#ffd700',
  hasBackpack: true,
  backpackColor: '#29b6f6',
  hasPet: true,
  petColor: '#e6b87d'
};

// p5.js 初始化函式
function setup() {
  // 建立與視窗同寬高的 2D 畫布並套用 style.css 的 #p5-overlay 樣式
  let cnv = createCanvas(windowWidth, windowHeight);
  cnv.id('p5-overlay');
  textFont('Microsoft JhengHei, sans-serif');

  // 1. 初始化 Three.js 場景
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdbf0ff);
  scene.fog = new THREE.Fog(0xdbf0ff, 50, 120);

  // 2. 設定透視攝影機
  camera = new THREE.PerspectiveCamera(45, windowWidth / windowHeight, 0.1, 1000);
  updateCameraPosition();

  // 3. 初始化 WebGL 渲染器並開啟柔和陰影
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(windowWidth, windowHeight);
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  // 4. 設定場景燈光
  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x89cff0, 0.65);
  hemiLight.position.set(0, 50, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfff8e7, 0.85);
  dirLight.position.set(22, 35, 18);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  const d = 28;
  dirLight.shadow.camera.left = -d;
  dirLight.shadow.camera.right = d;
  dirLight.shadow.camera.top = d;
  dirLight.shadow.camera.bottom = -d;
  dirLight.shadow.camera.near = 1;
  dirLight.shadow.camera.far = 90;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);

  // 5. 呼叫原本 scene.js 的 initWorld() 畫出整個 3D 場景、NPC、玩家角色與 5 個集章點
  const worldData = initWorld(scene, playerConfig);
  travelers = worldData.travelers;
  player = worldData.player;
  walkableMeshes = worldData.walkableMeshes;
  stampSpots = worldData.stampSpots;

  // 6. 建立左上角的玩家外觀與暱稱設定控制面板
  createPlayerCustomizeUI();

  // 7. 初始化 Socket.IO 多人連線
  initMultiplayer();

  lastTime = millis();
}

// 輔助函式：在 3D 場景中建立或更新遠端玩家模型（使用 scene.js 既有函式）
function upsertRemotePlayer(pData) {
  if (!remotePlayers[pData.id]) {
    const group = new THREE.Group();
    group.position.set(pData.x || -7.5, 0, pData.z || -4.5);
    group.rotation.y = pData.facing || 0;

    const charGroup = new THREE.Group();
    assembleCharacterModel(charGroup, {
      shirtColor: 0x3498db,
      hairColor: 0x2c1e16,
      hasHat: true,
      hatColor: 0xe74c3c,
      hasBackpack: true,
      backpackColor: 0xf39c12
    }, false);
    group.add(charGroup);

    const sprite = createNicknameSprite(pData.nickname || '冒險玩家');
    sprite.position.set(0, 1.55, 0);
    group.add(sprite);

    scene.add(group);
    remotePlayers[pData.id] = {
      group,
      nickname: pData.nickname,
      targetX: pData.x || -7.5,
      targetZ: pData.z || -4.5,
      targetFacing: pData.facing || 0
    };
  } else {
    const rp = remotePlayers[pData.id];
    rp.targetX = pData.x;
    rp.targetZ = pData.z;
    rp.targetFacing = pData.facing || 0;

    if (pData.nickname && pData.nickname !== rp.nickname) {
      rp.nickname = pData.nickname;
      const oldSprite = rp.group.children.find(obj => obj instanceof THREE.Sprite);
      if (oldSprite) rp.group.remove(oldSprite);
      const newSprite = createNicknameSprite(pData.nickname);
      newSprite.position.set(0, 1.55, 0);
      rp.group.add(newSprite);
    }
  }
}

// 初始化 Socket.IO 客戶端連線與事件監聽
function initMultiplayer() {
  if (typeof io === 'undefined') return;

  socket = io();

  socket.on('connect', () => {
    socket.emit('join', {
      nickname: playerConfig.nickname,
      roleId: playerConfig.roleId
    });
  });

  socket.on('players', (serverPlayers) => {
    Object.keys(remotePlayers).forEach((id) => {
      if (!serverPlayers[id]) {
        scene.remove(remotePlayers[id].group);
        delete remotePlayers[id];
      }
    });

    Object.values(serverPlayers).forEach((pData) => {
      if (pData.id === socket.id) return;
      upsertRemotePlayer(pData);
    });
  });

  socket.on('rank', (rankList) => {
    serverLeaderboard = Array.isArray(rankList) ? rankList : [];
  });

  socket.on('gameReset', () => {
    stampSpots.forEach((spot) => {
      spot.collected = false;
      spot.outerMat.color.setHex(0xff7b00);
      spot.innerMat.color.setHex(0xff9f43);
      spot.innerMat.opacity = 0.35;
    });
    lastSentCollectedCount = -1;
  });
}

// 建立玩家客製化外觀與暱稱 UI 面板（外觀樣式皆定義於 style.css）
function createPlayerCustomizeUI() {
  const panel = createDiv('');
  panel.addClass('customize-panel');

  panel.elt.addEventListener('mousedown', e => e.stopPropagation());
  panel.elt.addEventListener('mouseup', e => e.stopPropagation());
  panel.elt.addEventListener('wheel', e => e.stopPropagation());

  const title = createDiv('🎮 玩家角色設定');
  title.parent(panel);
  title.addClass('customize-title');

  const nameLabel = createDiv('玩家暱稱（最多12字）：');
  nameLabel.parent(panel);
  nameLabel.addClass('customize-label');

  const nameInput = createInput(playerConfig.nickname);
  nameInput.attribute('maxlength', '12');
  nameInput.parent(panel);
  nameInput.addClass('customize-input');
  nameInput.input(() => {
    playerConfig.nickname = nameInput.value();
    if (player) player.rebuildAppearance(playerConfig);
    if (socket && socket.connected) {
      socket.emit('join', {
        nickname: playerConfig.nickname,
        roleId: playerConfig.roleId
      });
    }
  });

  const shirtRow = createDiv('');
  shirtRow.parent(panel);
  shirtRow.addClass('customize-row');
  createSpan('上衣顏色：').parent(shirtRow);

  const shirtPicker = createColorPicker(playerConfig.shirtColor);
  shirtPicker.parent(shirtRow);
  shirtPicker.addClass('customize-color');
  shirtPicker.input(() => {
    playerConfig.shirtColor = shirtPicker.value();
    if (player) player.rebuildAppearance(playerConfig);
  });

  const hairRow = createDiv('');
  hairRow.parent(panel);
  hairRow.addClass('customize-row');
  createSpan('頭髮顏色：').parent(hairRow);

  const hairPicker = createColorPicker(playerConfig.hairColor);
  hairPicker.parent(hairRow);
  hairPicker.addClass('customize-color');
  hairPicker.input(() => {
    playerConfig.hairColor = hairPicker.value();
    if (player) player.rebuildAppearance(playerConfig);
  });

  const hatCheck = createCheckbox(' 戴帽子', playerConfig.hasHat);
  hatCheck.parent(panel);
  hatCheck.addClass('customize-check');
  hatCheck.changed(() => {
    playerConfig.hasHat = hatCheck.checked();
    if (player) player.rebuildAppearance(playerConfig);
  });

  const packCheck = createCheckbox(' 背背包', playerConfig.hasBackpack);
  packCheck.parent(panel);
  packCheck.addClass('customize-check');
  packCheck.changed(() => {
    playerConfig.hasBackpack = packCheck.checked();
    if (player) player.rebuildAppearance(playerConfig);
  });

  const petCheck = createCheckbox(' 帶著寵物', playerConfig.hasPet);
  petCheck.parent(panel);
  petCheck.addClass('customize-check');
  petCheck.changed(() => {
    playerConfig.hasPet = petCheck.checked();
    if (player) player.rebuildAppearance(playerConfig);
  });

  const tip = createDiv('💡 點擊標籤或平台移動｜拖曳旋轉視角');
  tip.parent(panel);
  tip.addClass('customize-tip');
}

// 根據 viewSize、俯視角度（50°~15°）與水平旋轉角度更新透視攝影機位置
function updateCameraPosition() {
  const centerX = 1.5;
  const centerY = 0;
  const centerZ = 2.0;

  const clampedPitch = constrain(camPitchDeg, 15, 50);
  const pitchRad = radians(clampedPitch);

  const horizontalDist = viewSize * Math.cos(pitchRad);
  const verticalHeight = viewSize * Math.sin(pitchRad);

  const camX = centerX + horizontalDist * Math.sin(camAzimuth);
  const camY = centerY + verticalHeight;
  const camZ = centerZ + horizontalDist * Math.cos(camAzimuth);

  camera.position.set(camX, camY, camZ);
  camera.lookAt(centerX, centerY, centerZ);
}

// 將 3D 世界座標投影轉換為 2D 螢幕像素座標的輔助函式
function projectToScreen(x, y, z) {
  const vec = new THREE.Vector3(x, y, z);
  vec.project(camera);
  if (vec.z > 1) return null;
  const sx = (vec.x * 0.5 + 0.5) * width;
  const sy = (-vec.y * 0.5 + 0.5) * height;
  return { x: sx, y: sy };
}

// 檢查玩家是否走進任何一個集章圓圈內，並更新蓋章與目前踩踏的地點
function checkStampSpots(timeSec) {
  activeSpot = null;
  if (!player) return;

  const px = player.mesh.position.x;
  const pz = player.mesh.position.z;

  for (let spot of stampSpots) {
    spot.update(timeSec);
    const d = Math.hypot(px - spot.x, pz - spot.z);
    if (d <= spot.radius) {
      spot.collect();
      activeSpot = spot;
    }
  }

  const collectedCount = stampSpots.filter(s => s.collected).length;
  if (collectedCount !== lastSentCollectedCount) {
    lastSentCollectedCount = collectedCount;
    if (socket && socket.connected) {
      socket.emit('progress', {
        correctCount: collectedCount,
        firstTryCount: collectedCount
      });
    }
  }
}

// 使用 p5.js 繪製 5 個集章點上方的「白色膠囊標籤」（編號＋名稱）
function drawStampCapsuleLabels() {
  let hoveringAnyLabel = false;

  for (let spot of stampSpots) {
    const screenPos = projectToScreen(spot.x, 1.15, spot.z);
    if (!screenPos) {
      spot.screenBounds.visible = false;
      continue;
    }

    const labelText = spot.collected
      ? `✓ ${spot.id}. ${spot.name}`
      : `${spot.id}. ${spot.name}`;

    textSize(14);
    textStyle(BOLD);
    const txtW = textWidth(labelText);
    const pillW = txtW + 28;
    const pillH = 32;
    const pillX = screenPos.x - pillW / 2;
    const pillY = screenPos.y - pillH / 2;

    spot.screenBounds = {
      x: pillX,
      y: pillY,
      w: pillW,
      h: pillH,
      visible: true
    };

    const isHover =
      mouseX >= pillX &&
      mouseX <= pillX + pillW &&
      mouseY >= pillY &&
      mouseY <= pillY + pillH;

    if (isHover) hoveringAnyLabel = true;

    push();
    const groundPos = projectToScreen(spot.x, 0.05, spot.z);
    if (groundPos) {
      stroke(spot.collected ? '#2ecc71' : '#ff7b00');
      strokeWeight(2);
      line(screenPos.x, pillY + pillH, groundPos.x, groundPos.y);
    }

    drawingContext.shadowColor = 'rgba(0, 0, 0, 0.22)';
    drawingContext.shadowBlur = 8;
    drawingContext.shadowOffsetY = 3;

    fill(isHover ? '#fffdf5' : '#ffffff');
    stroke(spot.collected ? '#2ecc71' : '#ff7b00');
    strokeWeight(isHover ? 3 : 2);
    rect(pillX, pillY, pillW, pillH, pillH / 2);

    drawingContext.shadowBlur = 0;
    drawingContext.shadowOffsetY = 0;

    noStroke();
    fill(spot.collected ? '#1e8449' : '#2c3e50');
    textAlign(CENTER, CENTER);
    text(labelText, screenPos.x, screenPos.y + 1);
    pop();
  }

  cursor(hoveringAnyLabel ? HAND : ARROW);
}

// 使用 p5.js 在左上角繪製集章進度與線上人數，以及右上角排行榜
function drawStampProgressAndCompletion() {
  const collectedCount = stampSpots.filter(s => s.collected).length;
  const totalCount = stampSpots.length;
  const isAllCompleted = collectedCount === totalCount && totalCount > 0;
  const onlineCount = Object.keys(remotePlayers).length + 1;

  push();
  const boxX = 16;
  const boxY = 16;
  const boxW = 242;
  const boxH = 58;

  drawingContext.shadowColor = 'rgba(0, 0, 0, 0.15)';
  drawingContext.shadowBlur = 12;
  drawingContext.shadowOffsetY = 4;

  fill(255, 255, 255, 240);
  stroke(isAllCompleted ? '#2ecc71' : '#ff7b00');
  strokeWeight(2);
  rect(boxX, boxY, boxW, boxH, 12);

  drawingContext.shadowBlur = 0;
  drawingContext.shadowOffsetY = 0;

  noStroke();
  fill('#2c3e50');
  textSize(14);
  textStyle(BOLD);
  textAlign(LEFT, CENTER);
  text(`🏅 集章：${collectedCount}/${totalCount} ｜ 👥 線上：${onlineCount}人`, boxX + 12, boxY + 20);

  for (let i = 0; i < totalCount; i++) {
    const dotX = boxX + 24 + i * 24;
    const dotY = boxY + 42;
    if (stampSpots[i].collected) {
      fill('#2ecc71');
      noStroke();
      circle(dotX, dotY, 14);
      fill('#ffffff');
      textSize(10);
      textAlign(CENTER, CENTER);
      text('✓', dotX, dotY + 0.5);
    } else {
      fill('#ffeaa7');
      stroke('#ff7b00');
      strokeWeight(1.5);
      circle(dotX, dotY, 14);
    }
  }

  if (serverLeaderboard.length > 0) {
    const rankW = 240;
    const displayRows = Math.min(5, serverLeaderboard.length);
    const rankH = 44 + displayRows * 24;
    const rankX = width - rankW - 16;
    const rankY = 16;

    fill(255, 255, 255, 235);
    stroke('#f1c40f');
    strokeWeight(2);
    rect(rankX, rankY, rankW, rankH, 12);

    noStroke();
    fill('#d35400');
    textSize(14);
    textStyle(BOLD);
    textAlign(LEFT, CENTER);
    text('🏆 通關排行榜', rankX + 14, rankY + 20);

    textSize(12);
    textStyle(NORMAL);
    fill('#2c3e50');
    for (let i = 0; i < displayRows; i++) {
      const item = serverLeaderboard[i];
      const rowY = rankY + 42 + i * 24;
      text(`#${item.finishedOrder} ${item.nickname} (${item.elapsedSeconds}秒)`, rankX + 14, rowY);
    }
  }

  if (isAllCompleted) {
    const bannerW = 460;
    const bannerH = 56;
    const bannerX = width / 2 - bannerW / 2;
    const bannerY = 18;

    drawingContext.shadowColor = 'rgba(0, 0, 0, 0.25)';
    drawingContext.shadowBlur = 16;
    drawingContext.shadowOffsetY = 5;

    fill('#fff9db');
    stroke('#f1c40f');
    strokeWeight(3);
    rect(bannerX, bannerY, bannerW, bannerH, 28);

    drawingContext.shadowBlur = 0;
    drawingContext.shadowOffsetY = 0;

    noStroke();
    fill('#d35400');
    textSize(18);
    textStyle(BOLD);
    textAlign(CENTER, CENTER);
    text('🎉 恭喜完成！已集滿全部 5 個景點印章！', width / 2, bannerY + bannerH / 2 + 1);
  }
  pop();
}

// 使用 p5.js 在畫面正下方繪製目前踩踏集章點的詳細說明卡片
function drawBottomSpotDescription() {
  if (!activeSpot) return;

  push();
  const cardW = min(560, width - 40);
  const cardH = 104;
  const cardX = width / 2 - cardW / 2;
  const cardY = height - cardH - 24;

  drawingContext.shadowColor = 'rgba(0, 0, 0, 0.22)';
  drawingContext.shadowBlur = 16;
  drawingContext.shadowOffsetY = 6;

  fill(25, 35, 50, 235);
  stroke('#2ecc71');
  strokeWeight(2.5);
  rect(cardX, cardY, cardW, cardH, 16);

  drawingContext.shadowBlur = 0;
  drawingContext.shadowOffsetY = 0;

  noStroke();
  fill('#2ecc71');
  textSize(17);
  textStyle(BOLD);
  textAlign(LEFT, TOP);
  text(`📍 集章點 #${activeSpot.id}：${activeSpot.name}（已蓋章 ✓）`, cardX + 20, cardY + 16);

  fill('#ecf0f1');
  textSize(14);
  textStyle(NORMAL);
  text(activeSpot.description, cardX + 20, cardY + 46, cardW - 40, cardH - 54);
  pop();
}

// p5.js 持續執行的主繪圖迴圈
function draw() {
  const now = millis();
  const dt = (now - lastTime) / 1000;
  lastTime = now;

  camPitchDeg = lerp(camPitchDeg, targetPitchDeg, 0.12);
  updateCameraPosition();

  for (let person of travelers) {
    person.update(dt);
  }

  if (player) {
    player.update(dt);

    if (socket && socket.connected && now - lastSentMoveTime >= 100) {
      lastSentMoveTime = now;
      socket.emit('move', {
        x: player.mesh.position.x,
        z: player.mesh.position.z,
        facing: player.mesh.rotation.y
      });
    }
  }

  // 平滑更新其他連線玩家位置與面向
  Object.values(remotePlayers).forEach((rp) => {
    rp.group.position.x += (rp.targetX - rp.group.position.x) * Math.min(1, dt * 12);
    rp.group.position.z += (rp.targetZ - rp.group.position.z) * Math.min(1, dt * 12);
    rp.group.rotation.y = rp.targetFacing;
  });

  checkStampSpots(now / 1000);

  renderer.render(scene, camera);

  clear();
  drawStampCapsuleLabels();
  drawStampProgressAndCompletion();
  drawBottomSpotDescription();
}

// p5.js 滑鼠移動事件：控制俯視角度 50 度到 15 度
function mouseMoved() {
  targetPitchDeg = map(mouseY, 0, height, 50, 15, true);
}

// p5.js 滑鼠按下事件：記錄起始點擊位置
function mousePressed() {
  if (mouseButton === LEFT) {
    pressStartX = mouseX;
    pressStartY = mouseY;
    isDraggingCamera = false;
  }
}

// p5.js 滑鼠拖曳事件：按住左鍵拖曳超過微小距離時旋轉攝影機水平視角
function mouseDragged() {
  if (mouseButton === LEFT) {
    if (dist(pressStartX, pressStartY, mouseX, mouseY) > 4) {
      isDraggingCamera = true;
    }
    const deltaX = mouseX - pmouseX;
    camAzimuth -= deltaX * 0.008;
  }
}

// p5.js 滑鼠放開事件：優先檢查是否點擊「白色膠囊標籤」，其次檢查點擊平台地面移動
function mouseReleased() {
  if (mouseButton === LEFT && !isDraggingCamera && player) {
    for (let spot of stampSpots) {
      const b = spot.screenBounds;
      if (
        b.visible &&
        mouseX >= b.x &&
        mouseX <= b.x + b.w &&
        mouseY >= b.y &&
        mouseY <= b.y + b.h
      ) {
        player.setDestination(spot.x, spot.z);
        isDraggingCamera = false;
        return;
      }
    }

    pointerNDC.x = (mouseX / windowWidth) * 2 - 1;
    pointerNDC.y = -(mouseY / windowHeight) * 2 + 1;

    raycaster.setFromCamera(pointerNDC, camera);
    const hits = raycaster.intersectObjects(walkableMeshes, false);

    if (hits.length > 0) {
      const hitPoint = hits[0].point;
      player.setDestination(hitPoint.x, hitPoint.z);
    }
  }
  isDraggingCamera = false;
}

// p5.js 滑鼠滾輪事件：改變 viewSize 縮放距離
function mouseWheel(event) {
  viewSize += event.delta * 0.025;
  viewSize = constrain(viewSize, 12, 75);
  return false;
}

// p5.js 視窗大小改變事件
function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  clear();
  camera.aspect = windowWidth / windowHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(windowWidth, windowHeight);
}