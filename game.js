// 坦克大战 Tank Battle
(function () {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  const TILE = 40;            // 每个格子像素
  const COLS = W / TILE;      // 15
  const ROWS = H / TILE;      // 15
  const TANK = 32;            // 坦克尺寸（略小于格子）
  const BULLET = 6;

  // UI
  const elLevel = document.getElementById('level');
  const elLives = document.getElementById('lives');
  const elScore = document.getElementById('score');
  const elEnemies = document.getElementById('enemies');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlay-title');
  const overlayText = document.getElementById('overlay-text');
  const startBtn = document.getElementById('start-btn');

  // 方向
  const DIR = { UP: 0, RIGHT: 1, DOWN: 2, LEFT: 3 };
  const DV = {
    0: { x: 0, y: -1 },
    1: { x: 1, y: 0 },
    2: { x: 0, y: 1 },
    3: { x: -1, y: 0 },
  };

  // 砖块类型
  const T = { EMPTY: 0, BRICK: 1, STEEL: 2, WATER: 3, GRASS: 4 };

  let state = 'menu'; // menu | playing | over | win
  let level = 1;
  let lives = 3;
  let score = 0;

  let map = [];           // 地图网格
  let player = null;
  let enemies = [];
  let bullets = [];
  let explosions = [];
  let baseAlive = true;
  let spawnQueue = 0;     // 剩余待生成敌人
  let spawnTimer = 0;
  const MAX_ENEMIES_ON_FIELD = 4;

  const keys = {};

  // 基地位置（底部中间）
  const BASE_COL = 7;
  const BASE_ROW = 14;

  // ---- 地图生成 ----
  function buildMap(lvl) {
    const m = [];
    for (let r = 0; r < ROWS; r++) {
      m.push(new Array(COLS).fill(T.EMPTY));
    }

    // 随机散布砖块（根据关卡增加密度）
    const density = 0.18 + Math.min(lvl * 0.02, 0.12);
    for (let r = 1; r < ROWS - 1; r++) {
      for (let c = 0; c < COLS; c++) {
        // 给出生点留空
        if (r <= 1) continue;
        if (Math.random() < density) {
          m[r][c] = Math.random() < 0.85 ? T.BRICK : T.STEEL;
        }
      }
    }

    // 少量水域和草丛
    for (let i = 0; i < lvl + 2; i++) {
      const rr = 2 + Math.floor(Math.random() * (ROWS - 5));
      const cc = Math.floor(Math.random() * COLS);
      m[rr][cc] = Math.random() < 0.5 ? T.WATER : T.GRASS;
    }

    // 清空玩家出生区域
    clearArea(m, BASE_COL - 1, BASE_ROW, 3, 1);
    clearArea(m, 0, ROWS - 1, 2, 1);
    clearArea(m, COLS - 2, ROWS - 1, 2, 1);

    // 基地周围用砖块保护
    m[BASE_ROW][BASE_COL] = T.EMPTY; // 基地本体格子
    const wall = [
      [BASE_ROW - 1, BASE_COL - 1], [BASE_ROW - 1, BASE_COL], [BASE_ROW - 1, BASE_COL + 1],
      [BASE_ROW, BASE_COL - 1], [BASE_ROW, BASE_COL + 1],
    ];
    wall.forEach(([r, c]) => {
      if (m[r] && c >= 0 && c < COLS) m[r][c] = T.BRICK;
    });

    return m;
  }

  function clearArea(m, col, row, w, h) {
    for (let r = row; r < row + h; r++) {
      for (let c = col; c < col + w; c++) {
        if (m[r] && c >= 0 && c < COLS) m[r][c] = T.EMPTY;
      }
    }
  }

  // ---- 实体 ----
  function makeTank(x, y, dir, isPlayer) {
    return {
      x, y, dir,
      isPlayer,
      speed: isPlayer ? 2.2 : 1.3,
      cooldown: 0,
      moveTimer: 0,        // 敌人 AI 用
      color: isPlayer ? '#4ecca3' : '#e94560',
    };
  }

  function resetLevel() {
    map = buildMap(level);
    bullets = [];
    explosions = [];
    enemies = [];
    baseAlive = true;
    spawnQueue = 4 + level * 2;          // 本关敌人总数
    spawnTimer = 0;
    player = makeTank((BASE_COL - 1) * TILE + (TILE - TANK) / 2,
                      (ROWS - 1) * TILE + (TILE - TANK) / 2,
                      DIR.UP, true);
    updateHUD();
  }

  function updateHUD() {
    elLevel.textContent = level;
    elLives.textContent = lives;
    elScore.textContent = score;
    elEnemies.textContent = spawnQueue + enemies.length;
  }

  // ---- 碰撞 ----
  function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  // 检测坦克在 (nx, ny) 是否能放置（不撞墙、不出界、不撞其他坦克）
  function canMoveTo(tank, nx, ny) {
    if (nx < 0 || ny < 0 || nx + TANK > W || ny + TANK > H) return false;

    // 与地图砖块碰撞
    const c0 = Math.floor(nx / TILE);
    const c1 = Math.floor((nx + TANK - 1) / TILE);
    const r0 = Math.floor(ny / TILE);
    const r1 = Math.floor((ny + TANK - 1) / TILE);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const t = map[r] && map[r][c];
        if (t === T.BRICK || t === T.STEEL || t === T.WATER) return false;
      }
    }

    // 基地阻挡
    const bx = BASE_COL * TILE, by = BASE_ROW * TILE;
    if (baseAlive && rectsOverlap(nx, ny, TANK, TANK, bx + 4, by + 4, TILE - 8, TILE - 8)) {
      return false;
    }

    // 与其他坦克碰撞
    const others = tank.isPlayer ? enemies : enemies.filter(e => e !== tank).concat(player ? [player] : []);
    for (const o of others) {
      if (!o) continue;
      if (rectsOverlap(nx, ny, TANK, TANK, o.x, o.y, TANK, TANK)) return false;
    }
    return true;
  }

  function moveTank(tank, dir) {
    tank.dir = dir;
    const v = DV[dir];
    const nx = tank.x + v.x * tank.speed;
    const ny = tank.y + v.y * tank.speed;
    if (canMoveTo(tank, nx, ny)) {
      tank.x = nx;
      tank.y = ny;
    }
  }

  function fire(tank) {
    if (tank.cooldown > 0) return;
    tank.cooldown = tank.isPlayer ? 22 : 55;
    const cx = tank.x + TANK / 2;
    const cy = tank.y + TANK / 2;
    const v = DV[tank.dir];
    bullets.push({
      x: cx - BULLET / 2 + v.x * (TANK / 2),
      y: cy - BULLET / 2 + v.y * (TANK / 2),
      dir: tank.dir,
      speed: 5,
      fromPlayer: tank.isPlayer,
    });
  }

  // ---- 子弹更新 ----
  function updateBullets() {
    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i];
      const v = DV[b.dir];
      b.x += v.x * b.speed;
      b.y += v.y * b.speed;

      let hit = false;

      // 出界
      if (b.x < 0 || b.y < 0 || b.x > W || b.y > H) hit = true;

      // 撞地图
      if (!hit) {
        const c = Math.floor((b.x + BULLET / 2) / TILE);
        const r = Math.floor((b.y + BULLET / 2) / TILE);
        const t = map[r] && map[r][c];
        if (t === T.BRICK) {
          map[r][c] = T.EMPTY;
          hit = true;
        } else if (t === T.STEEL) {
          hit = true; // 钢墙挡子弹但不破
        }
      }

      // 撞基地
      if (!hit && baseAlive) {
        const bx = BASE_COL * TILE, by = BASE_ROW * TILE;
        if (rectsOverlap(b.x, b.y, BULLET, BULLET, bx, by, TILE, TILE)) {
          baseAlive = false;
          spawnExplosion(bx + TILE / 2, by + TILE / 2, true);
          hit = true;
          gameOver(false);
        }
      }

      // 撞坦克
      if (!hit) {
        if (b.fromPlayer) {
          for (let j = enemies.length - 1; j >= 0; j--) {
            const e = enemies[j];
            if (rectsOverlap(b.x, b.y, BULLET, BULLET, e.x, e.y, TANK, TANK)) {
              enemies.splice(j, 1);
              spawnExplosion(e.x + TANK / 2, e.y + TANK / 2, false);
              score += 100;
              hit = true;
              break;
            }
          }
        } else if (player) {
          if (rectsOverlap(b.x, b.y, BULLET, BULLET, player.x, player.y, TANK, TANK)) {
            spawnExplosion(player.x + TANK / 2, player.y + TANK / 2, true);
            hit = true;
            loseLife();
          }
        }
      }

      // 子弹互撞
      if (!hit) {
        for (let k = bullets.length - 1; k >= 0; k--) {
          const ob = bullets[k];
          if (ob === b) continue;
          if (ob.fromPlayer !== b.fromPlayer &&
              rectsOverlap(b.x, b.y, BULLET, BULLET, ob.x, ob.y, BULLET, BULLET)) {
            bullets.splice(k, 1);
            if (k < i) i--;
            hit = true;
            break;
          }
        }
      }

      if (hit) bullets.splice(i, 1);
    }
  }

  function spawnExplosion(x, y, big) {
    explosions.push({ x, y, t: 0, max: big ? 24 : 16, r: big ? 30 : 18 });
  }

  // ---- 敌人 AI ----
  function updateEnemies() {
    // 生成新敌人
    if (spawnQueue > 0 && enemies.length < MAX_ENEMIES_ON_FIELD) {
      spawnTimer--;
      if (spawnTimer <= 0) {
        trySpawnEnemy();
        spawnTimer = 90;
      }
    }

    for (const e of enemies) {
      if (e.cooldown > 0) e.cooldown--;
      e.moveTimer--;

      // 周期性改变方向
      if (e.moveTimer <= 0) {
        // 倾向于朝基地方向移动
        const towardBaseX = (BASE_COL * TILE) - e.x;
        const towardBaseY = (BASE_ROW * TILE) - e.y;
        let dir;
        const rnd = Math.random();
        if (rnd < 0.5) {
          dir = Math.abs(towardBaseX) > Math.abs(towardBaseY)
            ? (towardBaseX > 0 ? DIR.RIGHT : DIR.LEFT)
            : (towardBaseY > 0 ? DIR.DOWN : DIR.UP);
        } else {
          dir = Math.floor(Math.random() * 4);
        }
        e.dir = dir;
        e.moveTimer = 30 + Math.floor(Math.random() * 60);
      }

      moveTank(e, e.dir);

      // 随机开火
      if (Math.random() < 0.025) fire(e);
    }

    // 关卡通关判断
    if (spawnQueue === 0 && enemies.length === 0 && state === 'playing') {
      levelClear();
    }
  }

  function trySpawnEnemy() {
    const spawnCols = [0, Math.floor(COLS / 2), COLS - 1];
    const col = spawnCols[Math.floor(Math.random() * spawnCols.length)];
    const x = col * TILE + (TILE - TANK) / 2;
    const y = (TILE - TANK) / 2;
    const tmp = makeTank(x, y, DIR.DOWN, false);
    // 出生点被占则跳过本次
    for (const e of enemies) {
      if (rectsOverlap(x, y, TANK, TANK, e.x, e.y, TANK, TANK)) return;
    }
    enemies.push(tmp);
    spawnQueue--;
    tmp.moveTimer = 20;
    updateHUD();
  }

  function loseLife() {
    lives--;
    updateHUD();
    if (lives <= 0) {
      gameOver(false);
    } else {
      // 复活
      player = makeTank((BASE_COL - 1) * TILE + (TILE - TANK) / 2,
                        (ROWS - 1) * TILE + (TILE - TANK) / 2,
                        DIR.UP, true);
    }
  }

  function levelClear() {
    level++;
    score += 500;
    state = 'win';
    showOverlay('🏆 第 ' + (level - 1) + ' 关完成！',
      '得分 ' + score + '<br>准备进入第 ' + level + ' 关', '下一关');
  }

  function gameOver(won) {
    if (state === 'over') return;
    state = 'over';
    showOverlay('💥 游戏结束', '最终得分 ' + score + '<br>到达关卡 ' + level, '重新开始');
  }

  function showOverlay(title, text, btn) {
    overlayTitle.innerHTML = title;
    overlayText.innerHTML = text;
    startBtn.textContent = btn;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  // ---- 绘制 ----
  function draw() {
    ctx.clearRect(0, 0, W, H);

    // 背景
    ctx.fillStyle = '#0f3460';
    ctx.fillRect(0, 0, W, H);

    // 地图（先画非草丛）
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const t = map[r][c];
        if (t === T.EMPTY || t === T.GRASS) continue;
        const x = c * TILE, y = r * TILE;
        if (t === T.BRICK) drawBrick(x, y);
        else if (t === T.STEEL) drawSteel(x, y);
        else if (t === T.WATER) drawWater(x, y);
      }
    }

    // 基地
    drawBase();

    // 子弹
    ctx.fillStyle = '#ffe066';
    for (const b of bullets) {
      ctx.fillRect(b.x, b.y, BULLET, BULLET);
    }

    // 坦克
    if (player) drawTank(player);
    for (const e of enemies) drawTank(e);

    // 草丛画在坦克上方（遮蔽效果）
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (map[r][c] === T.GRASS) drawGrass(c * TILE, r * TILE);
      }
    }

    // 爆炸
    drawExplosions();
  }

  function drawBrick(x, y) {
    ctx.fillStyle = '#b5552d';
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = '#8a3f20';
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 2; j++) {
        ctx.fillRect(x + j * (TILE / 2) + (i % 2) * 4, y + i * (TILE / 4), TILE / 2 - 4, TILE / 4 - 3);
      }
    }
  }

  function drawSteel(x, y) {
    ctx.fillStyle = '#9aa0a6';
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = '#c5cbd1';
    ctx.fillRect(x + 4, y + 4, TILE / 2 - 6, TILE / 2 - 6);
    ctx.fillRect(x + TILE / 2 + 2, y + TILE / 2 + 2, TILE / 2 - 6, TILE / 2 - 6);
    ctx.strokeStyle = '#5f6368';
    ctx.strokeRect(x + 1, y + 1, TILE - 2, TILE - 2);
  }

  function drawWater(x, y) {
    ctx.fillStyle = '#1a6fc4';
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = '#3a8fd4';
    ctx.fillRect(x, y + 8, TILE, 4);
    ctx.fillRect(x, y + 24, TILE, 4);
  }

  function drawGrass(x, y) {
    ctx.fillStyle = 'rgba(45, 160, 70, 0.85)';
    ctx.fillRect(x, y, TILE, TILE);
    ctx.fillStyle = 'rgba(30, 120, 50, 0.9)';
    for (let i = 0; i < 6; i++) {
      const gx = x + (i * 7) % TILE;
      const gy = y + ((i * 11) % TILE);
      ctx.fillRect(gx, gy, 5, 5);
    }
  }

  function drawBase() {
    const x = BASE_COL * TILE, y = BASE_ROW * TILE;
    if (baseAlive) {
      // 老鹰
      ctx.fillStyle = '#f5d442';
      ctx.fillRect(x + 6, y + 6, TILE - 12, TILE - 12);
      ctx.fillStyle = '#1a1a2e';
      ctx.font = '24px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🦅', x + TILE / 2, y + TILE / 2 + 2);
    } else {
      ctx.fillStyle = '#444';
      ctx.fillRect(x + 6, y + 6, TILE - 12, TILE - 12);
      ctx.fillStyle = '#222';
      ctx.font = '20px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('💀', x + TILE / 2, y + TILE / 2 + 2);
    }
  }

  function drawTank(tank) {
    const cx = tank.x + TANK / 2;
    const cy = tank.y + TANK / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tank.dir * Math.PI / 2);

    const h = TANK / 2;
    // 履带
    ctx.fillStyle = '#2c2c3a';
    ctx.fillRect(-h, -h, 7, TANK);
    ctx.fillRect(h - 7, -h, 7, TANK);
    // 车身
    ctx.fillStyle = tank.color;
    ctx.fillRect(-h + 6, -h + 4, TANK - 12, TANK - 8);
    // 炮塔
    ctx.fillStyle = tank.isPlayer ? '#2f9e7e' : '#b3243f';
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fill();
    // 炮管（朝上）
    ctx.fillStyle = '#1a1a2e';
    ctx.fillRect(-2.5, -h - 2, 5, h);
    ctx.restore();
  }

  function drawExplosions() {
    for (let i = explosions.length - 1; i >= 0; i--) {
      const ex = explosions[i];
      ex.t++;
      const p = ex.t / ex.max;
      const r = ex.r * Math.sin(p * Math.PI);
      ctx.beginPath();
      ctx.fillStyle = 'rgba(255,180,40,' + (1 - p) + ')';
      ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = 'rgba(255,80,20,' + (1 - p) * 0.8 + ')';
      ctx.arc(ex.x, ex.y, r * 0.6, 0, Math.PI * 2);
      ctx.fill();
      if (ex.t >= ex.max) explosions.splice(i, 1);
    }
  }

  // ---- 主循环 ----
  function update() {
    if (state !== 'playing') return;

    if (player) {
      if (player.cooldown > 0) player.cooldown--;
      let moved = false;
      if (keys['ArrowUp'] || keys['w'] || keys['W']) { moveTank(player, DIR.UP); moved = true; }
      else if (keys['ArrowDown'] || keys['s'] || keys['S']) { moveTank(player, DIR.DOWN); moved = true; }
      else if (keys['ArrowLeft'] || keys['a'] || keys['A']) { moveTank(player, DIR.LEFT); moved = true; }
      else if (keys['ArrowRight'] || keys['d'] || keys['D']) { moveTank(player, DIR.RIGHT); moved = true; }
      if (keys[' ']) fire(player);
    }

    updateBullets();
    updateEnemies();
    updateHUD();
  }

  function loop() {
    update();
    draw();
    requestAnimationFrame(loop);
  }

  // ---- 输入 ----
  window.addEventListener('keydown', function (e) {
    keys[e.key] = true;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', function (e) {
    keys[e.key] = false;
  });

  startBtn.addEventListener('click', function () {
    if (state === 'over' || state === 'menu') {
      // 全新游戏
      level = 1;
      lives = 3;
      score = 0;
    }
    // win 状态则保留分数进入下一关
    hideOverlay();
    state = 'playing';
    resetLevel();
  });

  // 启动渲染循环
  loop();
})();
